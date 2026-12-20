const ReturnService = require("../service/return-service");
const { AppError } = require("../utils/errors/app-error");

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
}

module.exports = ReturnController;
