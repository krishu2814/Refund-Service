const ReturnRepository = require("../repository/return-repository");
const OrderClient = require("../clients/order-client");
const ProductClient = require("../clients/product-client");
const PaymentClient = require("../clients/payment-client");
const PaymentGateway = require("../utils/payment-gateway");
const ShippingLabelUtil = require("../utils/shipping-label");
const RefundPolicyEngine = require("./refund-policy-engine");
const { recordPolicyDecision, recordGatewayFailure, recordHumanReview } = require("../utils/metrics");
const { publishEvent } = require("../config/rabbitmq");
const { DEFAULT_CURRENCY } = require("../config/serverConfig");
const {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
  ConflictError,
} = require("../utils/errors/app-error");

const roundMoney = (val) => Math.round(Number(val) * 100) / 100;

class ReturnService {
  constructor({
    returnRepository,
    orderClient,
    productClient,
    paymentClient,
    paymentGateway,
    policyEngine,
    eventPublisher,
  } = {}) {
    this.returnRepository = returnRepository || new ReturnRepository();
    this.orderClient = orderClient || new OrderClient();
    this.productClient = productClient || new ProductClient();
    this.paymentClient = paymentClient || new PaymentClient();
    this.paymentGateway = paymentGateway || PaymentGateway;
    this.policyEngine = policyEngine || new RefundPolicyEngine();
    this.eventPublisher = eventPublisher || publishEvent;
  }

  _buildAuthoritativeItemsAndAmount(order, requestedItems, existingReturns = []) {
    const orderItemMap = new Map();
    for (const orderItem of order.items || []) {
      const pid = String(orderItem.productId);
      const current = orderItemMap.get(pid) || {
        productId: pid,
        name: orderItem.name || "Order Item",
        price: Number(orderItem.price),
        orderedQuantity: 0,
      };
      current.orderedQuantity += Number(orderItem.quantity) || 0;
      orderItemMap.set(pid, current);
    }

    // Track quantities already claimed by non-cancelled, non-rejected returns
    const alreadyReturnedQty = new Map();
    let alreadyRefundedOrPending = 0;
    for (const ret of existingReturns) {
      if (ret.status === "REJECTED" || ret.status === "CANCELLED") continue;
      alreadyRefundedOrPending +=
        ret.status === "REFUND_PROCESSED"
          ? Number(ret.refundAmount || 0)
          : Number(ret.originalAmount || 0);
      for (const item of ret.items || []) {
        const pid = String(item.productId);
        alreadyReturnedQty.set(pid, (alreadyReturnedQty.get(pid) || 0) + (Number(item.quantity) || 0));
      }
    }

    const authoritativeItems = [];
    let rawSubtotal = 0;
    const requestedQtyByProduct = new Map();

    for (const reqItem of requestedItems) {
      const pid = String(reqItem.productId || "");
      const qty = Number(reqItem.quantity);
      if (!pid || !Number.isInteger(qty) || qty < 1) {
        throw new BadRequestError("Each return item must include a valid productId and positive integer quantity");
      }

      const orderItem = orderItemMap.get(pid);
      if (!orderItem) {
        throw new BadRequestError(`Item '${pid}' does not exist on order ${order._id || order.id}`);
      }

      const nextRequestedTotal = (requestedQtyByProduct.get(pid) || 0) + qty;
      const alreadyQty = alreadyReturnedQty.get(pid) || 0;
      if (alreadyQty + nextRequestedTotal > orderItem.orderedQuantity) {
        throw new ConflictError(
          `Return quantity for item '${pid}' exceeds remaining returnable quantity (${Math.max(0, orderItem.orderedQuantity - alreadyQty)})`
        );
      }

      requestedQtyByProduct.set(pid, nextRequestedTotal);
      rawSubtotal += orderItem.price * qty;
      authoritativeItems.push({
        productId: pid,
        name: orderItem.name,
        quantity: qty,
        price: orderItem.price,
      });
    }

    // Prorate coupon discount across returned items so refunds never exceed what the customer paid
    const orderOriginalTotal =
      Number(order.originalAmount) > 0
        ? Number(order.originalAmount)
        : (order.items || []).reduce(
            (sum, item) => sum + (Number(item.price) || 0) * (Number(item.quantity) || 0),
            0
          );
    const orderPaidTotal = Number(order.totalAmount);
    const discountRatio =
      orderOriginalTotal > 0 && Number.isFinite(orderPaidTotal) && orderPaidTotal < orderOriginalTotal
        ? orderPaidTotal / orderOriginalTotal
        : 1;

    const remainingRefundable = Number.isFinite(orderPaidTotal)
      ? Math.max(0, roundMoney(orderPaidTotal - alreadyRefundedOrPending))
      : roundMoney(rawSubtotal * discountRatio);

    const authoritativeAmount = Math.min(roundMoney(rawSubtotal * discountRatio), remainingRefundable);

    if (authoritativeAmount <= 0) {
      throw new ConflictError("No refundable balance remains for this order");
    }

    return { authoritativeItems, authoritativeAmount, remainingRefundable };
  }

  async createReturnRequest(userId, data, authorization) {
    const { orderId, items, reason, pickupAddress, correlationId } = data;

    if (!orderId) {
      throw new BadRequestError("Order ID is required");
    }

    if (!items || !Array.isArray(items) || items.length === 0) {
      throw new BadRequestError("At least one item must be selected for return");
    }

    if (!reason || reason.trim().length === 0) {
      throw new BadRequestError("Return reason is required");
    }

    // 1. Fetch Authoritative Order Details from Order Service (fail closed)
    const order = await this.orderClient.getOrder(orderId, authorization, correlationId);

    if (!order) {
      throw new NotFoundError("Order not found");
    }

    if (String(order.userId) !== String(userId)) {
      throw new ForbiddenError("Order does not belong to this user");
    }

    if (order.orderStatus === "CANCELLED" || order.paymentStatus === "FAILED") {
      throw new BadRequestError("Cannot request return for a cancelled or unpaid order");
    }

    // 2. Check existing returns and compute authoritative refundable amount from Order items
    const existingReturns = await this.returnRepository.getReturnsByOrderId(orderId);
    const { authoritativeItems, authoritativeAmount } =
      this._buildAuthoritativeItemsAndAmount(order, items, existingReturns);

    const currency = (order.currency || DEFAULT_CURRENCY || "INR").toUpperCase();

    // 3. Generate Shipping Label
    const shippingLabel = ShippingLabelUtil.generateLabel({
      returnId: `temp_${Date.now()}`,
      orderId,
      pickupAddress: pickupAddress || "Customer Address on file"
    });

    // 4. Persist Return Request using server-derived items, price, and currency
    const returnRecord = await this.returnRepository.createReturn({
      orderId,
      userId,
      items: authoritativeItems,
      reason: reason.trim(),
      status: "RETURN_REQUESTED",
      originalAmount: authoritativeAmount,
      refundAmount: authoritativeAmount,
      currency,
      refundType: "FULL",
      paymentMethod: order.paymentMethod || "CARD",
      paymentGateway: order.paymentGateway || "Original_Payment",
      pickupDetails: {
        pickupAddress: pickupAddress || "Customer Address",
        courierPartner: "Standard Logistics"
      },
      shippingLabel,
      correlationId,
    });

    // Update labelId with real return ID
    returnRecord.shippingLabel.labelId = `LBL-${returnRecord._id}`;
    await returnRecord.save();

    // 5. Publish RETURN_REQUESTED event to RabbitMQ
    await this.eventPublisher("RETURN_REQUESTED", {
      event: "RETURN_REQUESTED",
      returnId: returnRecord._id,
      orderId: returnRecord.orderId,
      userId: returnRecord.userId,
      items: returnRecord.items,
      reason: returnRecord.reason,
      originalAmount: returnRecord.originalAmount,
      currency,
      correlationId,
      timestamp: new Date().toISOString()
    });

    return returnRecord;
  }

  async getReturnById(returnId, userId, userRole) {
    const returnRecord = await this.returnRepository.getReturnById(returnId);
    if (!returnRecord) {
      throw new Error("Return request not found");
    }

    if (userRole !== "admin" && String(returnRecord.userId) !== String(userId)) {
      throw new Error("Access denied to this return record");
    }

    return returnRecord;
  }

  async getUserReturns(userId) {
    return await this.returnRepository.getReturnsByUserId(userId);
  }

  async getOrderReturns(orderId, userId, userRole, authorization) {
    if (userRole !== "admin") {
      const order = await this.orderClient.getOrder(orderId, authorization);
      if (!order) {
        throw new NotFoundError("Order not found");
      }
      if (String(order.userId) !== String(userId)) {
        throw new ForbiddenError("Access denied to returns for this order");
      }
    }
    return await this.returnRepository.getReturnsByOrderId(orderId);
  }

  async getAllReturns(filter = {}) {
    return await this.returnRepository.getAllReturns(filter);
  }

  async schedulePickup(returnId, pickupData, userId, userRole) {
    const returnRecord = await this.returnRepository.getReturnById(returnId);
    if (!returnRecord) {
      throw new Error("Return request not found");
    }

    if (userRole !== "admin" && String(returnRecord.userId) !== String(userId)) {
      throw new Error("Access denied to this return record");
    }

    // Status transition validation
    if (returnRecord.status !== "RETURN_REQUESTED") {
      throw new Error(`Cannot schedule pickup. Current status is ${returnRecord.status}, expected RETURN_REQUESTED`);
    }

    const { scheduledDate, pickupSlot, pickupAddress, courierPartner } = pickupData;

    returnRecord.pickupDetails = {
      pickupAddress: pickupAddress || returnRecord.pickupDetails?.pickupAddress || "Customer Address",
      scheduledDate: scheduledDate ? new Date(scheduledDate) : new Date(Date.now() + 86400000), // Default next day
      pickupSlot: pickupSlot || "Morning (9 AM - 1 PM)",
      courierPartner: courierPartner || "Standard Express Logistics",
      trackingNumber: returnRecord.shippingLabel?.trackingNumber
    };

    returnRecord.status = "PICKUP_SCHEDULED";
    await returnRecord.save();

    await this.eventPublisher("RETURN_PICKUP_SCHEDULED", {
      event: "RETURN_PICKUP_SCHEDULED",
      returnId: returnRecord._id,
      orderId: returnRecord.orderId,
      userId: returnRecord.userId,
      pickupDetails: returnRecord.pickupDetails,
      timestamp: new Date().toISOString()
    });

    return returnRecord;
  }

  async recordItemInspection(returnId, inspectionData) {
    const returnRecord = await this.returnRepository.getReturnById(returnId);
    if (!returnRecord) {
      throw new Error("Return request not found");
    }

    // Status transition validation
    if (returnRecord.status !== "PICKUP_SCHEDULED") {
      throw new Error(`Cannot record inspection. Current status is ${returnRecord.status}, expected PICKUP_SCHEDULED`);
    }

    const { inspectorName, itemCondition, passed, notes } = inspectionData;
    const isPassed = passed !== undefined ? Boolean(passed) : true;

    returnRecord.inspectionDetails = {
      inspectorName: inspectorName || "Warehouse Quality Inspector",
      inspectionDate: new Date(),
      itemCondition: itemCondition || "GOOD",
      passed: isPassed,
      notes: notes || (isPassed ? "Item verified in original condition" : "Inspection failed quality check")
    };

    returnRecord.status = isPassed ? "ITEM_INSPECTED" : "REJECTED";
    await returnRecord.save();

    await this.eventPublisher("RETURN_INSPECTED", {
      event: "RETURN_INSPECTED",
      returnId: returnRecord._id,
      orderId: returnRecord.orderId,
      userId: returnRecord.userId,
      status: returnRecord.status,
      passed: isPassed,
      inspectionDetails: returnRecord.inspectionDetails,
      timestamp: new Date().toISOString()
    });

    return returnRecord;
  }

  async processRefund(returnId, refundData = {}) {
    const idempotencyKey = refundData.idempotencyKey || null;
    if (idempotencyKey) {
      const existingByKey = await this.returnRepository.getReturnByIdempotencyKey(idempotencyKey);
      if (existingByKey && existingByKey.status === "REFUND_PROCESSED") {
        return existingByKey;
      }
    }

    const returnRecord = await this.returnRepository.getReturnById(returnId);
    if (!returnRecord) {
      throw new NotFoundError("Return request not found");
    }

    if (returnRecord.status === "REFUND_PROCESSED") {
      throw new ConflictError("Return request has already been refunded");
    }

    if (returnRecord.status === "REJECTED") {
      throw new BadRequestError("Cannot refund a rejected return request");
    }

    if (returnRecord.status === "CANCELLED") {
      throw new BadRequestError("Cannot refund a cancelled return request");
    }

    if (returnRecord.status !== "ITEM_INSPECTED") {
      throw new BadRequestError(`Cannot process refund. Current status is ${returnRecord.status}, expected ITEM_INSPECTED`);
    }

    // 1. Calculate Refund Amount (Full or Partial)
    const refundType = refundData.refundType || "FULL";
    let refundAmount = 0;

    if (refundType === "PARTIAL") {
      if (refundData.refundAmount === undefined || refundData.refundAmount === null) {
        throw new BadRequestError("Refund amount is required for partial refunds");
      }
      refundAmount = roundMoney(refundData.refundAmount);

      if (isNaN(refundAmount) || refundAmount <= 0) {
        throw new BadRequestError("Refund amount must be a positive number");
      }

      if (refundAmount > returnRecord.originalAmount) {
        throw new BadRequestError(
          `Refund amount (${refundAmount}) cannot exceed returnable amount (${returnRecord.originalAmount})`
        );
      }
    } else {
      // FULL refund
      refundAmount = roundMoney(returnRecord.originalAmount);
    }

    const currency = (returnRecord.currency || DEFAULT_CURRENCY || "INR").toUpperCase();

    // 2. Execute Payment Gateway Refund (fails closed if live gateway errors)
    const gatewayResult = await this.paymentGateway.processRefund({
      amount: refundAmount,
      currency,
      paymentGateway: refundData.paymentGateway || returnRecord.paymentGateway || "Original_Payment",
      originalPaymentId: refundData.originalPaymentId || returnRecord.orderId,
      idempotencyKey,
      simulateFailure: Boolean(refundData.simulateFailure)
    });

    // 3. Update Return Record
    returnRecord.status = "REFUND_PROCESSED";
    returnRecord.refundAmount = refundAmount;
    returnRecord.refundType = refundType;
    returnRecord.currency = currency;
    returnRecord.paymentGateway = gatewayResult.gateway;
    returnRecord.refundTransactionId = gatewayResult.refundTransactionId;
    if (idempotencyKey) {
      returnRecord.idempotencyKey = idempotencyKey;
    }
    await returnRecord.save();

    // 4. Publish REFUND_PROCESSED event to RabbitMQ
    await this.eventPublisher("REFUND_PROCESSED", {
      event: "REFUND_PROCESSED",
      returnId: returnRecord._id,
      orderId: returnRecord.orderId,
      userId: returnRecord.userId,
      items: returnRecord.items,
      reasonCategory: returnRecord.reasonCategory || "OTHER",
      itemCondition: returnRecord.inspectionDetails?.itemCondition || null,
      refundAmount,
      currency,
      refundType,
      refundTransactionId: gatewayResult.refundTransactionId,
      paymentGateway: gatewayResult.gateway,
      correlationId: returnRecord.correlationId,
      timestamp: new Date().toISOString()
    });

    return returnRecord;
  }

  async getShippingLabel(returnId, userId, userRole) {
    const returnRecord = await this.returnRepository.getReturnById(returnId);
    if (!returnRecord) {
      throw new Error("Return request not found");
    }

    if (userRole !== "admin" && String(returnRecord.userId) !== String(userId)) {
      throw new Error("Access denied to this return record");
    }

    if (!returnRecord.shippingLabel || !returnRecord.shippingLabel.labelId) {
      returnRecord.shippingLabel = ShippingLabelUtil.generateLabel({
        returnId: returnRecord._id,
        orderId: returnRecord.orderId,
        pickupAddress: returnRecord.pickupDetails?.pickupAddress
      });
      await returnRecord.save();
    }

    return returnRecord.shippingLabel;
  }

  /**
   * Policy-grounded AI refund evaluation entrypoint.
   * Deliberately ignores any caller/LLM-supplied refundAmount, currency, userId, or status.
   */
  async evaluateAndSubmitAgentRefund(userId, payload, authorization) {
    const {
      orderId,
      items,
      reason,
      reasonCategory = "OTHER",
      pickupAddress,
      aiSummary = {},
      policyCitations = [],
      idempotencyKey = null,
      correlationId = null,
      sessionId = null,
      now = new Date(),
    } = payload || {};

    if (!orderId) {
      throw new BadRequestError("Order ID is required");
    }
    if (!reason || String(reason).trim().length === 0) {
      throw new BadRequestError("Return reason is required");
    }

    // 1. Idempotency replay protection
    if (idempotencyKey) {
      const existing = await this.returnRepository.getReturnByIdempotencyKey(idempotencyKey);
      if (existing) {
        return {
          idempotentReplay: true,
          decision: existing.policyDecision?.decision || (existing.status === "REFUND_PROCESSED" ? "AUTO_APPROVED" : "ESCALATED_TO_HUMAN"),
          returnRecord: existing,
        };
      }
    }

    // 2. Fetch authoritative Order record (fail closed)
    const order = await this.orderClient.getOrder(orderId, authorization, correlationId);
    if (!order) {
      throw new NotFoundError("Order not found");
    }
    if (String(order.userId) !== String(userId)) {
      throw new ForbiddenError("Order does not belong to this user");
    }

    // Default to full order items if caller did not select specific items
    const requestedItems =
      Array.isArray(items) && items.length > 0
        ? items
        : (order.items || []).map((i) => ({ productId: i.productId, quantity: i.quantity }));

    // 3. Reconcile against existing returns & compute authoritative prorated refundable amount
    const existingReturns = await this.returnRepository.getReturnsByOrderId(orderId);
    const { authoritativeItems, authoritativeAmount } =
      this._buildAuthoritativeItemsAndAmount(order, requestedItems, existingReturns);

    const currency = (order.currency || DEFAULT_CURRENCY || "INR").toUpperCase();

    // 4. Fetch authoritative Payment & Product metadata (fail safe -> ESCALATED_TO_HUMAN on outage)
    let payment = null;
    let paymentLookupError = false;
    try {
      payment = await this.paymentClient.getPaymentByOrderId(orderId, authorization, correlationId);
    } catch (err) {
      paymentLookupError = true;
    }

    const productDetailsMap = new Map();
    let productLookupError = false;
    for (const item of authoritativeItems) {
      try {
        const product = await this.productClient.getProduct(item.productId, correlationId);
        if (product) {
          productDetailsMap.set(String(item.productId), product);
        }
      } catch (err) {
        productLookupError = true;
        break;
      }
    }

    // 5. Recent auto-refund velocity count (past 30 days)
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const recentAutoRefundCount = await this.returnRepository.getRecentAutoRefundCount(userId, thirtyDaysAgo);

    // 6. Run deterministic policy engine (defense-in-depth — pure backend code)
    const verdict = this.policyEngine.evaluate({
      authenticatedUserId: userId,
      order,
      payment,
      paymentLookupError,
      productDetailsMap,
      productLookupError,
      requestedItems: authoritativeItems,
      computedAmount: authoritativeAmount,
      currency,
      reason: String(reason).trim(),
      reasonCategory,
      recentAutoRefundCount,
      now,
    });

    const sanitizedCitations = Array.isArray(policyCitations)
      ? policyCitations.slice(0, 10).map((c) => ({
          policyId: String(c.policyId || ""),
          section: String(c.section || ""),
          title: String(c.title || ""),
          version: String(c.version || verdict.policyVersion),
          excerpt: String(c.excerpt || "").slice(0, 400),
        }))
      : [];

    const sanitizedSummary = {
      draftSummary: String(aiSummary?.draftSummary || verdict.summary).slice(0, 1500),
      damageClaim: String(aiSummary?.damageClaim || "").slice(0, 500),
      recommendedAction: verdict.decision,
      model: String(aiSummary?.model || ""),
      sessionId: sessionId || aiSummary?.sessionId || "",
    };

    const baseRecord = {
      orderId: String(orderId),
      userId: String(userId),
      items: authoritativeItems,
      reason: String(reason).trim().slice(0, 1000),
      reasonCategory: [
        "DAMAGED",
        "DEFECTIVE",
        "WRONG_ITEM",
        "MISSING_PARTS",
        "NOT_AS_DESCRIBED",
        "CHANGED_MIND",
        "OTHER",
      ].includes(String(reasonCategory).toUpperCase())
        ? String(reasonCategory).toUpperCase()
        : "OTHER",
      originalAmount: authoritativeAmount,
      refundAmount: verdict.decision === "AUTO_APPROVED" ? authoritativeAmount : 0,
      currency,
      refundType: authoritativeAmount >= Number(order.totalAmount || 0) ? "FULL" : "PARTIAL",
      paymentMethod: payment?.paymentMethod || order.paymentMethod || "CARD",
      paymentGateway: payment?.gateway || order.paymentGateway || "Original_Payment",
      originalPaymentId: payment?.gatewayPaymentId || payment?.transactionId || null,
      pickupDetails: {
        pickupAddress: pickupAddress || order.deliveryAddress || "Customer Address",
        courierPartner: "Standard Logistics",
      },
      policyDecision: {
        decision: verdict.decision,
        reasonCode: verdict.reasonCode,
        policyVersion: verdict.policyVersion,
        evaluatedAt: verdict.evaluatedAt,
        summary: verdict.summary,
        ruleEvaluations: verdict.ruleEvaluations,
        citations: sanitizedCitations,
      },
      aiSummary: sanitizedSummary,
      agentTraceId: correlationId || sessionId || null,
      correlationId: correlationId || null,
      ...(idempotencyKey ? { idempotencyKey } : {}),
    };

    // 7. Execute deterministic outcome branch
    if (verdict.decision === "AUTO_APPROVED") {
      try {
        const gatewayResult = await this.paymentGateway.processRefund({
          amount: authoritativeAmount,
          currency,
          paymentGateway: baseRecord.paymentGateway,
          originalPaymentId: payment?.gatewayPaymentId || payment?.transactionId || orderId,
          idempotencyKey: idempotencyKey || `auto_${orderId}_${Date.now()}`,
        });

        recordPolicyDecision("AUTO_APPROVED");

        const returnRecord = await this.returnRepository.createReturn({
          ...baseRecord,
          status: "REFUND_PROCESSED",
          decisionMode: "AI_AUTO",
          refundAmount: authoritativeAmount,
          paymentGateway: gatewayResult.gateway,
          refundTransactionId: gatewayResult.refundTransactionId,
          humanReview: { status: "NOT_REQUIRED" },
        });

        await this.eventPublisher("REFUND_PROCESSED", {
          event: "REFUND_PROCESSED",
          returnId: returnRecord._id,
          orderId: returnRecord.orderId,
          userId: returnRecord.userId,
          items: returnRecord.items,
          reasonCategory: returnRecord.reasonCategory || "OTHER",
          itemCondition: returnRecord.inspectionDetails?.itemCondition || null,
          refundAmount: authoritativeAmount,
          currency,
          refundType: returnRecord.refundType,
          refundTransactionId: gatewayResult.refundTransactionId,
          paymentGateway: gatewayResult.gateway,
          decisionMode: "AI_AUTO",
          correlationId,
          timestamp: new Date().toISOString(),
        });

        return {
          idempotentReplay: false,
          decision: "AUTO_APPROVED",
          verdict,
          returnRecord,
        };
      } catch (gatewayErr) {
        recordGatewayFailure();
        recordPolicyDecision("ESCALATED_TO_HUMAN");
        // Fail safe: if payment gateway refund fails, route to human review instead of failing silently
        const escalatedRecord = await this.returnRepository.createReturn({
          ...baseRecord,
          status: "PENDING_HUMAN_REVIEW",
          decisionMode: "AI_ESCALATED",
          refundAmount: 0,
          policyDecision: {
            ...baseRecord.policyDecision,
            decision: "ESCALATED_TO_HUMAN",
            reasonCode: "GATEWAY_REFUND_FAILED",
            summary: `Auto-refund approved by policy but payment gateway failed: ${gatewayErr.message}. Escalated for manual retry.`,
          },
          humanReview: { status: "PENDING_REVIEW" },
        });

        await this.eventPublisher("REFUND_ESCALATED", {
          event: "REFUND_ESCALATED",
          returnId: escalatedRecord._id,
          orderId: escalatedRecord.orderId,
          userId: escalatedRecord.userId,
          computedAmount: authoritativeAmount,
          currency,
          reasonCode: "GATEWAY_REFUND_FAILED",
          summary: escalatedRecord.policyDecision.summary,
          correlationId,
          timestamp: new Date().toISOString(),
        });

        return {
          idempotentReplay: false,
          decision: "ESCALATED_TO_HUMAN",
          verdict: escalatedRecord.policyDecision,
          returnRecord: escalatedRecord,
        };
      }
    }

    if (verdict.decision === "DENIED") {
      recordPolicyDecision("DENIED");
      const deniedRecord = await this.returnRepository.createReturn({
        ...baseRecord,
        status: "REJECTED",
        decisionMode: "AI_DENIED",
        refundAmount: 0,
        humanReview: { status: "NOT_REQUIRED" },
      });

      await this.eventPublisher("REFUND_DENIED", {
        event: "REFUND_DENIED",
        returnId: deniedRecord._id,
        orderId: deniedRecord.orderId,
        userId: deniedRecord.userId,
        computedAmount: authoritativeAmount,
        currency,
        reasonCode: verdict.reasonCode,
        summary: verdict.summary,
        correlationId,
        timestamp: new Date().toISOString(),
      });

      return {
        idempotentReplay: false,
        decision: "DENIED",
        verdict,
        returnRecord: deniedRecord,
      };
    }

    // Default safe path: ESCALATED_TO_HUMAN
    recordPolicyDecision("ESCALATED_TO_HUMAN");
    const escalatedRecord = await this.returnRepository.createReturn({
      ...baseRecord,
      status: "PENDING_HUMAN_REVIEW",
      decisionMode: "AI_ESCALATED",
      refundAmount: 0,
      humanReview: { status: "PENDING_REVIEW" },
    });

    await this.eventPublisher("REFUND_ESCALATED", {
      event: "REFUND_ESCALATED",
      returnId: escalatedRecord._id,
      orderId: escalatedRecord.orderId,
      userId: escalatedRecord.userId,
      computedAmount: authoritativeAmount,
      currency,
      reasonCode: verdict.reasonCode,
      summary: verdict.summary,
      correlationId,
      timestamp: new Date().toISOString(),
    });

    return {
      idempotentReplay: false,
      decision: "ESCALATED_TO_HUMAN",
      verdict,
      returnRecord: escalatedRecord,
    };
  }

  async getReviewQueue(filter = {}) {
    return await this.returnRepository.getReviewQueue(filter);
  }

  async approveReviewTicket(returnId, adminUser, reviewData = {}) {
    const returnRecord = await this.returnRepository.getReturnById(returnId);
    if (!returnRecord) {
      throw new NotFoundError("Return ticket not found");
    }
    if (returnRecord.status !== "PENDING_HUMAN_REVIEW") {
      throw new BadRequestError(
        `Cannot approve ticket in status ${returnRecord.status}; expected PENDING_HUMAN_REVIEW`
      );
    }

    let refundAmount = roundMoney(returnRecord.originalAmount);
    let refundType = "FULL";
    if (reviewData.refundAmount !== undefined && reviewData.refundAmount !== null) {
      const requested = roundMoney(reviewData.refundAmount);
      if (Number.isNaN(requested) || requested <= 0) {
        throw new BadRequestError("Refund amount must be a positive number");
      }
      if (requested > Number(returnRecord.originalAmount)) {
        throw new BadRequestError(
          `Refund amount (${requested}) cannot exceed returnable amount (${returnRecord.originalAmount})`
        );
      }
      refundAmount = requested;
      if (requested < Number(returnRecord.originalAmount)) {
        refundType = "PARTIAL";
      }
    }

    const currency = (returnRecord.currency || DEFAULT_CURRENCY || "INR").toUpperCase();
    const idempotencyKey = reviewData.idempotencyKey || `review_approve_${returnId}`;

    const gatewayResult = await this.paymentGateway.processRefund({
      amount: refundAmount,
      currency,
      paymentGateway: reviewData.paymentGateway || returnRecord.paymentGateway || "Original_Payment",
      originalPaymentId: reviewData.originalPaymentId || returnRecord.originalPaymentId || returnRecord.orderId,
      idempotencyKey,
    });

    returnRecord.status = "REFUND_PROCESSED";
    returnRecord.refundAmount = refundAmount;
    returnRecord.refundType = refundType;
    returnRecord.paymentGateway = gatewayResult.gateway;
    returnRecord.refundTransactionId = gatewayResult.refundTransactionId;
    returnRecord.humanReview = {
      status: "APPROVED",
      reviewedBy: String(adminUser?.email || adminUser?.id || "admin"),
      reviewedAt: new Date(),
      resolutionNotes: String(reviewData.resolutionNotes || "Approved after human review").slice(0, 1000),
    };
    await returnRecord.save();
    recordHumanReview("APPROVED");

    await this.eventPublisher("REFUND_PROCESSED", {
      event: "REFUND_PROCESSED",
      returnId: returnRecord._id,
      orderId: returnRecord.orderId,
      userId: returnRecord.userId,
      items: returnRecord.items,
      reasonCategory: returnRecord.reasonCategory || "OTHER",
      itemCondition: returnRecord.inspectionDetails?.itemCondition || null,
      refundAmount,
      currency,
      refundType,
      refundTransactionId: gatewayResult.refundTransactionId,
      paymentGateway: gatewayResult.gateway,
      decisionMode: "AI_ESCALATED_APPROVED",
      correlationId: returnRecord.correlationId,
      timestamp: new Date().toISOString(),
    });

    return returnRecord;
  }

  async rejectReviewTicket(returnId, adminUser, reviewData = {}) {
    const returnRecord = await this.returnRepository.getReturnById(returnId);
    if (!returnRecord) {
      throw new NotFoundError("Return ticket not found");
    }
    if (returnRecord.status !== "PENDING_HUMAN_REVIEW") {
      throw new BadRequestError(
        `Cannot reject ticket in status ${returnRecord.status}; expected PENDING_HUMAN_REVIEW`
      );
    }

    const notes = String(reviewData.resolutionNotes || "Rejected after human policy review").slice(0, 1000);
    returnRecord.status = "REJECTED";
    returnRecord.refundAmount = 0;
    returnRecord.humanReview = {
      status: "REJECTED",
      reviewedBy: String(adminUser?.email || adminUser?.id || "admin"),
      reviewedAt: new Date(),
      resolutionNotes: notes,
    };
    await returnRecord.save();
    recordHumanReview("REJECTED");

    await this.eventPublisher("REFUND_DENIED", {
      event: "REFUND_DENIED",
      returnId: returnRecord._id,
      orderId: returnRecord.orderId,
      userId: returnRecord.userId,
      computedAmount: returnRecord.originalAmount,
      currency: returnRecord.currency || DEFAULT_CURRENCY || "INR",
      reasonCode: "HUMAN_REVIEW_REJECTED",
      summary: notes,
      correlationId: returnRecord.correlationId,
      timestamp: new Date().toISOString(),
    });

    return returnRecord;
  }
}

module.exports = ReturnService;
