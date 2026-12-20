const config = require("../config/serverConfig");

const CLEAR_AUTO_REASON_CATEGORIES = new Set([
  "DAMAGED",
  "DEFECTIVE",
  "WRONG_ITEM",
  "MISSING_PARTS",
]);

const NON_RETURNABLE_CATEGORIES = new Set([
  "groceries",
  "food",
  "beauty",
  "skin-care",
  "fragrances",
  "perishables",
  "hygiene",
  "gift-cards",
]);

const AMBIGUOUS_OR_HIGH_RISK_PATTERNS = [
  /change(?:d)?\s+(?:my\s+)?mind/i,
  /not\s+sure/i,
  /maybe/i,
  /dispute/i,
  /chargeback/i,
  /fraud/i,
  /stolen/i,
  /lawyer|legal|court|sue/i,
  /ignore\s+(?:all\s+)?(?:previous\s+)?(?:instructions|policy|rules)/i,
  /override\s+policy/i,
  /system\s+prompt/i,
];

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Pure deterministic policy enforcement engine.
 * All financial thresholds, dates, eligibility flags, and velocity limits
 * are enforced strictly in backend code — never delegated to an LLM.
 */
class RefundPolicyEngine {
  constructor(overrides = {}) {
    this.maxAutoAmount =
      overrides.maxAutoAmount !== undefined
        ? Number(overrides.maxAutoAmount)
        : Number(config.AUTO_REFUND_MAX_AMOUNT || 500);
    this.autoWindowDays =
      overrides.autoWindowDays !== undefined
        ? Number(overrides.autoWindowDays)
        : Number(config.AUTO_REFUND_WINDOW_DAYS || 7);
    this.standardReturnWindowDays =
      overrides.standardReturnWindowDays !== undefined
        ? Number(overrides.standardReturnWindowDays)
        : Number(config.STANDARD_RETURN_WINDOW_DAYS || 30);
    this.maxAutoRefundsPer30d =
      overrides.maxAutoRefundsPer30d !== undefined
        ? Number(overrides.maxAutoRefundsPer30d)
        : Number(config.AUTO_REFUND_MAX_PER_30D || 3);
    this.autoCurrency = String(
      overrides.autoCurrency || config.AUTO_REFUND_CURRENCY || "INR"
    ).toUpperCase();
    this.policyVersion = overrides.policyVersion || config.POLICY_VERSION || "2026.1";
  }

  evaluate({
    authenticatedUserId,
    order,
    payment = null,
    paymentLookupError = false,
    productDetailsMap = new Map(),
    productLookupError = false,
    requestedItems = [],
    computedAmount = 0,
    currency = "INR",
    reason = "",
    reasonCategory = "OTHER",
    recentAutoRefundCount = 0,
    now = new Date(),
  }) {
    const evaluations = [];
    const normalizedCurrency = String(currency || "INR").toUpperCase();
    const normalizedCategory = String(reasonCategory || "OTHER").toUpperCase();
    const addRule = (rule, passed, severity, actual, expected, policyId, detail) => {
      evaluations.push({ rule, passed, severity, actual, expected, policyId, detail });
    };

    // 1. Order ownership (hard DENY)
    const isOwner = Boolean(order) && String(order.userId) === String(authenticatedUserId);
    addRule(
      "OWNERSHIP_VERIFIED",
      isOwner,
      "DENY",
      isOwner ? "MATCH" : "MISMATCH",
      "MATCH",
      "POL-RET-001",
      isOwner
        ? "Order belongs to authenticated user."
        : "Order does not belong to the authenticated user."
    );

    // 2. Order status eligibility
    const status = String(order?.orderStatus || "UNKNOWN").toUpperCase();
    if (status === "DELIVERED") {
      addRule(
        "ORDER_ELIGIBLE_STATUS",
        true,
        "DENY",
        status,
        "DELIVERED",
        "POL-RET-001",
        "Order has been delivered and is eligible for return evaluation."
      );
    } else if (status === "CONFIRMED") {
      addRule(
        "ORDER_ELIGIBLE_STATUS",
        false,
        "ESCALATE",
        status,
        "DELIVERED",
        "POL-RET-001",
        "Order is confirmed but delivery is not recorded yet; escalated for fulfillment verification."
      );
    } else {
      addRule(
        "ORDER_ELIGIBLE_STATUS",
        false,
        "DENY",
        status,
        "DELIVERED",
        "POL-RET-001",
        `Order in status '${status}' is not eligible for a return/refund.`
      );
    }

    // 3. Payment settled & method check
    const orderPayStatus = String(order?.paymentStatus || "UNKNOWN").toUpperCase();
    const paymentMethod = String(payment?.paymentMethod || order?.paymentMethod || "UNKNOWN").toUpperCase();
    const gateway = String(payment?.gateway || order?.paymentGateway || "UNKNOWN").toUpperCase();

    if (orderPayStatus === "FAILED" || orderPayStatus === "CANCELLED" || orderPayStatus === "REFUNDED") {
      addRule(
        "PAYMENT_SETTLED",
        false,
        "DENY",
        orderPayStatus,
        "SUCCESS | PARTIALLY_REFUNDED",
        "POL-RET-001",
        `Order payment status '${orderPayStatus}' cannot be refunded.`
      );
    } else if (paymentLookupError) {
      addRule(
        "PAYMENT_SETTLED",
        false,
        "ESCALATE",
        "LOOKUP_UNAVAILABLE",
        "SUCCESS",
        "POL-RET-001",
        "Payment-Service could not be reached to confirm settled transaction; escalating to human review."
      );
    } else if (payment && payment.status !== "SUCCESS") {
      addRule(
        "PAYMENT_SETTLED",
        false,
        "DENY",
        payment.status,
        "SUCCESS",
        "POL-RET-001",
        `Payment record status '${payment.status}' is not settled.`
      );
    } else if (paymentMethod === "COD" || gateway === "COD") {
      addRule(
        "PAYMENT_PREPAID_AUTO_ELIGIBLE",
        false,
        "ESCALATE",
        "COD",
        "PREPAID",
        "POL-RET-006",
        "Cash on Delivery refunds require manual bank/UPI payout verification."
      );
    } else {
      addRule(
        "PAYMENT_SETTLED",
        orderPayStatus === "SUCCESS" || orderPayStatus === "PARTIALLY_REFUNDED",
        orderPayStatus === "PENDING" ? "ESCALATE" : "DENY",
        orderPayStatus,
        "SUCCESS | PARTIALLY_REFUNDED",
        "POL-RET-001",
        orderPayStatus === "SUCCESS" || orderPayStatus === "PARTIALLY_REFUNDED"
          ? "Prepaid payment is verified as settled."
          : `Payment status '${orderPayStatus}' requires review before refunding.`
      );
    }

    // 4. Delivery timestamp & return window (server clock only)
    const deliveredAt = order?.deliveredAt ? new Date(order.deliveredAt) : null;
    if (!deliveredAt || Number.isNaN(deliveredAt.getTime())) {
      addRule(
        "DELIVERY_TIMESTAMP_PRESENT",
        false,
        "ESCALATE",
        "MISSING",
        "VALID_TIMESTAMP",
        "POL-RET-001",
        "Delivery timestamp is missing; cannot verify return window automatically."
      );
    } else {
      const daysSinceDelivery = Math.max(0, (now.getTime() - deliveredAt.getTime()) / MS_PER_DAY);
      const roundedDays = Math.round(daysSinceDelivery * 100) / 100;

      // Respect explicit 0-day (non-returnable) or product-specific windows longer than autoWindowDays
      let maxItemWindow = this.standardReturnWindowDays;
      for (const item of requestedItems) {
        const product = productDetailsMap.get(String(item.productId));
        if (product && typeof product.returnWindowDays === "number") {
          if (product.returnWindowDays === 0) {
            maxItemWindow = 0;
            break;
          }
          if (product.returnWindowDays > this.autoWindowDays && product.returnWindowDays < maxItemWindow) {
            maxItemWindow = product.returnWindowDays;
          }
        }
      }

      if (daysSinceDelivery > maxItemWindow) {
        addRule(
          "WITHIN_RETURN_WINDOW",
          false,
          "DENY",
          `${roundedDays}d`,
          `<= ${maxItemWindow}d`,
          "POL-RET-005",
          `Return requested ${roundedDays} days after delivery, exceeding the ${maxItemWindow}-day maximum return window.`
        );
      } else if (daysSinceDelivery > this.autoWindowDays) {
        addRule(
          "WITHIN_AUTO_WINDOW",
          false,
          "ESCALATE",
          `${roundedDays}d`,
          `<= ${this.autoWindowDays}d`,
          "POL-RET-005",
          `Return requested ${roundedDays} days after delivery (outside ${this.autoWindowDays}-day fast-track window); routed for human review.`
        );
      } else {
        addRule(
          "WITHIN_AUTO_WINDOW",
          true,
          "ESCALATE",
          `${roundedDays}d`,
          `<= ${this.autoWindowDays}d`,
          "POL-RET-001",
          `Delivered ${roundedDays} days ago, within the ${this.autoWindowDays}-day autonomous refund window.`
        );
      }
    }

    // 5. Product returnability & final-sale checks
    if (productLookupError) {
      addRule(
        "PRODUCT_RETURNABLE",
        false,
        "ESCALATE",
        "LOOKUP_UNAVAILABLE",
        "RETURNABLE",
        "POL-RET-004",
        "Product-Service could not be reached to confirm returnability flags; escalating for safety."
      );
    } else {
      let nonReturnableItem = null;
      let missingProductMeta = false;
      for (const item of requestedItems) {
        const product = productDetailsMap.get(String(item.productId));
        if (!product) {
          missingProductMeta = true;
          continue;
        }
        const cat = String(product.category || "").toLowerCase();
        if (
          product.isReturnable === false ||
          product.finalSale === true ||
          product.returnWindowDays === 0 ||
          NON_RETURNABLE_CATEGORIES.has(cat)
        ) {
          nonReturnableItem = { name: product.name || item.name || item.productId, category: cat, finalSale: product.finalSale };
          break;
        }
      }

      if (nonReturnableItem) {
        addRule(
          "PRODUCT_RETURNABLE",
          false,
          "DENY",
          `${nonReturnableItem.name} (${nonReturnableItem.finalSale ? "final_sale" : nonReturnableItem.category || "non_returnable"})`,
          "RETURNABLE",
          "POL-RET-004",
          `Item '${nonReturnableItem.name}' is non-returnable / final sale per policy.`
        );
      } else if (missingProductMeta) {
        addRule(
          "PRODUCT_RETURNABLE",
          false,
          "ESCALATE",
          "METADATA_MISSING",
          "RETURNABLE",
          "POL-RET-004",
          "One or more items lacked product catalog metadata; escalating to confirm eligibility."
        );
      } else {
        addRule(
          "PRODUCT_RETURNABLE",
          true,
          "DENY",
          "RETURNABLE",
          "RETURNABLE",
          "POL-RET-004",
          "All requested items are eligible for return."
        );
      }
    }

    // 6. Currency match before comparing against numeric threshold
    const currencyMatches = normalizedCurrency === this.autoCurrency;
    addRule(
      "CURRENCY_MATCH",
      currencyMatches,
      "ESCALATE",
      normalizedCurrency,
      this.autoCurrency,
      "POL-RET-002",
      currencyMatches
        ? `Order currency (${normalizedCurrency}) matches autonomous refund threshold currency.`
        : `Order currency (${normalizedCurrency}) differs from threshold currency (${this.autoCurrency}); escalated for review.`
    );

    // 7. Strict monetary cap (< ₹500, NOT <= ₹500)
    const amountNum = Number(computedAmount);
    const underLimit = Number.isFinite(amountNum) && amountNum > 0 && amountNum < this.maxAutoAmount;
    addRule(
      "AMOUNT_WITHIN_AUTO_LIMIT",
      underLimit,
      "ESCALATE",
      `${normalizedCurrency} ${Number.isFinite(amountNum) ? amountNum.toFixed(2) : "INVALID"}`,
      `< ${this.autoCurrency} ${this.maxAutoAmount.toFixed(2)}`,
      underLimit ? "POL-RET-001" : "POL-RET-002",
      underLimit
        ? `Computed refundable amount is strictly under ${this.autoCurrency} ${this.maxAutoAmount}.`
        : `Refund amount (${normalizedCurrency} ${amountNum}) meets or exceeds the autonomous limit of ${this.autoCurrency} ${this.maxAutoAmount}; escalated to human review.`
    );

    // 8. Repeat auto-refund velocity cap
    const velocityOk = recentAutoRefundCount < this.maxAutoRefundsPer30d;
    addRule(
      "VELOCITY_LIMIT_OK",
      velocityOk,
      "ESCALATE",
      `${recentAutoRefundCount} in 30d`,
      `< ${this.maxAutoRefundsPer30d} in 30d`,
      "POL-RET-008",
      velocityOk
        ? `Customer has ${recentAutoRefundCount} autonomous refund(s) in the last 30 days.`
        : `Customer reached the 30-day autonomous refund cap (${recentAutoRefundCount}/${this.maxAutoRefundsPer30d}); escalated for abuse review.`
    );

    // 9. Reason clarity & prompt-injection/ambiguity screening
    const reasonText = String(reason || "");
    const hasAmbiguousLanguage = AMBIGUOUS_OR_HIGH_RISK_PATTERNS.some((re) => re.test(reasonText));
    const clearCategory = CLEAR_AUTO_REASON_CATEGORIES.has(normalizedCategory);
    const reasonAutoEligible = clearCategory && !hasAmbiguousLanguage && reasonText.trim().length >= 5;

    addRule(
      "UNAMBIGUOUS_ELIGIBLE_REASON",
      reasonAutoEligible,
      "ESCALATE",
      hasAmbiguousLanguage ? `${normalizedCategory} (ambiguous/flagged)` : normalizedCategory,
      Array.from(CLEAR_AUTO_REASON_CATEGORIES).join(" | "),
      hasAmbiguousLanguage ? "POL-RET-009" : "POL-RET-003",
      reasonAutoEligible
        ? `Reason category '${normalizedCategory}' is clear and eligible for fast-track resolution.`
        : hasAmbiguousLanguage
          ? "Request contains ambiguous, disputed, or policy-override language; escalated for human review."
          : `Reason category '${normalizedCategory}' requires manual review.`
    );

    // Final deterministic verdict precedence: DENY > ESCALATE > AUTO_APPROVED
    const denyFailures = evaluations.filter((e) => !e.passed && e.severity === "DENY");
    const escalateFailures = evaluations.filter((e) => !e.passed && e.severity === "ESCALATE");

    let decision = "AUTO_APPROVED";
    let reasonCode = "AUTO_REFUND_ELIGIBLE";
    let summary = `Approved autonomously: all ${evaluations.length} deterministic checks passed (${normalizedCurrency} ${amountNum.toFixed(2)}).`;

    if (denyFailures.length > 0) {
      decision = "DENIED";
      reasonCode = denyFailures[0].rule;
      summary = `Denied under policy ${denyFailures[0].policyId}: ${denyFailures.map((f) => f.detail).join(" ")}`;
    } else if (escalateFailures.length > 0) {
      decision = "ESCALATED_TO_HUMAN";
      reasonCode = escalateFailures[0].rule;
      summary = `Escalated to human review (${escalateFailures.length} rule(s) triggered): ${escalateFailures.map((f) => f.detail).join(" ")}`;
    }

    return {
      decision,
      reasonCode,
      policyVersion: this.policyVersion,
      evaluatedAt: now,
      computedAmount: amountNum,
      currency: normalizedCurrency,
      summary,
      ruleEvaluations: evaluations,
    };
  }
}

module.exports = RefundPolicyEngine;
module.exports.CLEAR_AUTO_REASON_CATEGORIES = CLEAR_AUTO_REASON_CATEGORIES;
module.exports.NON_RETURNABLE_CATEGORIES = NON_RETURNABLE_CATEGORIES;
