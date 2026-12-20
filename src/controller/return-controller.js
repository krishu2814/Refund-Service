const ReturnService = require("../service/return-service");
const { AppError } = require("../utils/errors/app-error");
const { renderPrometheusMetrics } = require("../utils/metrics");

class ReturnController {
  constructor() {
    this.returnService = new ReturnService();
  }

  async createReturn(req, res, next) {
    try {
      const userId = req.user.id || req.user.userId;
      const authorization = req.headers.authorization;

      const returnRecord = await this.returnService.createReturnRequest(
        userId,
        {
          ...req.body,
          correlationId: req.correlationId || req.headers["x-correlation-id"] || req.body.correlationId,
        },
        authorization
      );

      return res.status(201).json({
        success: true,
        message: "Return request created successfully",
        data: returnRecord,
        error: {},
      });
    } catch (error) {
      return next(error);
    }
  }

  async getReturnById(req, res, next) {
    try {
      const returnId = req.params.id;
      const userId = req.user.id || req.user.userId;
      const userRole = req.user.role;

      const returnRecord = await this.returnService.getReturnById(
        returnId,
        userId,
        userRole
      );

      return res.status(200).json({
        success: true,
        message: "Return request fetched successfully",
        data: returnRecord,
        error: {},
      });
    } catch (error) {
      return next(error);
    }
  }

  async getUserReturns(req, res, next) {
    try {
      const userId = req.user.id || req.user.userId;
      const returns = await this.returnService.getUserReturns(userId);

      return res.status(200).json({
        success: true,
        message: "User returns fetched successfully",
        data: returns,
        error: {},
      });
    } catch (error) {
      return next(error);
    }
  }

  async getOrderReturns(req, res, next) {
    try {
      const orderId = req.params.orderId;
      const userId = req.user.id || req.user.userId;
      const userRole = req.user.role;
      const authorization = req.headers.authorization;
      const returns = await this.returnService.getOrderReturns(
        orderId,
        userId,
        userRole,
        authorization
      );

      return res.status(200).json({
        success: true,
        message: "Order returns fetched successfully",
        data: returns,
        error: {},
      });
    } catch (error) {
      return next(error);
    }
  }

  async getAllReturns(req, res, next) {
    try {
      const filter = req.query || {};
      const returns = await this.returnService.getAllReturns(filter);

      return res.status(200).json({
        success: true,
        message: "All returns fetched successfully",
        data: returns,
        error: {},
      });
    } catch (error) {
      return next(error);
    }
  }

  async schedulePickup(req, res, next) {
    try {
      const returnId = req.params.id;
      const userId = req.user.id || req.user.userId;
      const userRole = req.user.role;

      const returnRecord = await this.returnService.schedulePickup(
        returnId,
        req.body,
        userId,
        userRole
      );

      return res.status(200).json({
        success: true,
        message: "Pickup scheduled successfully",
        data: returnRecord,
        error: {},
      });
    } catch (error) {
      return next(error);
    }
  }

  async recordItemInspection(req, res, next) {
    try {
      const returnId = req.params.id;
      const returnRecord = await this.returnService.recordItemInspection(
        returnId,
        req.body
      );

      return res.status(200).json({
        success: true,
        message: "Item inspection recorded successfully",
        data: returnRecord,
        error: {},
      });
    } catch (error) {
      return next(error);
    }
  }

  async processRefund(req, res, next) {
    try {
      const returnId = req.params.id;
      const idempotencyKey = req.headers["idempotency-key"] || req.body.idempotencyKey;
      const returnRecord = await this.returnService.processRefund(
        returnId,
        { ...req.body, idempotencyKey }
      );

      return res.status(200).json({
        success: true,
        message: "Refund processed successfully",
        data: returnRecord,
        error: {},
      });
    } catch (error) {
      return next(error);
    }
  }

  async getShippingLabel(req, res, next) {
    try {
      const returnId = req.params.id;
      const userId = req.user.id || req.user.userId;
      const userRole = req.user.role;

      const label = await this.returnService.getShippingLabel(
        returnId,
        userId,
        userRole
      );

      return res.status(200).json({
        success: true,
        message: "Shipping label retrieved successfully",
        data: label,
        error: {},
      });
    } catch (error) {
      return next(error);
    }
  }

  async evaluateAgentRefund(req, res, next) {
    try {
      const userId = req.user.id || req.user.userId;
      const authorization = req.headers.authorization;
      const idempotencyKey = req.headers["idempotency-key"] || req.body.idempotencyKey;
      const correlationId = req.correlationId || req.headers["x-correlation-id"] || req.body.correlationId;

      // Strip privileged/amount fields so callers or LLMs can never override server calculation
      const safePayload = {
        orderId: req.body.orderId,
        items: req.body.items,
        reason: req.body.reason,
        reasonCategory: req.body.reasonCategory,
        pickupAddress: req.body.pickupAddress,
        aiSummary: req.body.aiSummary,
        policyCitations: req.body.policyCitations,
        sessionId: req.body.sessionId,
        idempotencyKey,
        correlationId,
      };

      const result = await this.returnService.evaluateAndSubmitAgentRefund(
        userId,
        safePayload,
        authorization
      );

      const statusCode = result.decision === "ESCALATED_TO_HUMAN" ? 202 : 200;
      return res.status(statusCode).json({
        success: true,
        message: `Refund policy decision: ${result.decision}`,
        data: result,
        error: {},
      });
    } catch (error) {
      return next(error);
    }
  }

  async getReviewQueue(req, res, next) {
    try {
      const tickets = await this.returnService.getReviewQueue();
      return res.status(200).json({
        success: true,
        message: "Human review queue fetched successfully",
        data: tickets,
        error: {},
      });
    } catch (error) {
      return next(error);
    }
  }

  async approveReviewTicket(req, res, next) {
    try {
      const returnId = req.params.id;
      const idempotencyKey = req.headers["idempotency-key"] || req.body.idempotencyKey;
      const ticket = await this.returnService.approveReviewTicket(returnId, req.user, {
        ...req.body,
        idempotencyKey,
      });

      return res.status(200).json({
        success: true,
        message: "Review ticket approved and refund processed",
        data: ticket,
        error: {},
      });
    } catch (error) {
      return next(error);
    }
  }

  async rejectReviewTicket(req, res, next) {
    try {
      const returnId = req.params.id;
      const ticket = await this.returnService.rejectReviewTicket(returnId, req.user, req.body);

      return res.status(200).json({
        success: true,
        message: "Review ticket rejected",
        data: ticket,
        error: {},
      });
    } catch (error) {
      return next(error);
    }
  }

  async metrics(req, res) {
    res.setHeader("Content-Type", "text/plain; version=0.0.4; charset=utf-8");
    return res.status(200).send(renderPrometheusMetrics());
  }
}

module.exports = ReturnController;
