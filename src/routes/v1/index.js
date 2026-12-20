const express = require("express");
const router = express.Router();
const Authentication = require("../../middleware/authentication");
const { requireRole } = Authentication;
const ReturnController = require("../../controller/return-controller");

const returnController = new ReturnController();

// Diagnostics
router.get("/health", (req, res) => {
  return res.status(200).json({
    status: "healthy",
    service: "refund-service",
    timestamp: new Date().toISOString(),
  });
});
router.get("/metrics", returnController.metrics.bind(returnController));

// Return & Refund Endpoints (static paths before /:id)
router.post("/", Authentication, returnController.createReturn.bind(returnController));
router.post("/agent-evaluate", Authentication, returnController.evaluateAgentRefund.bind(returnController));
router.get("/review-queue", Authentication, requireRole("admin"), returnController.getReviewQueue.bind(returnController));
router.get("/my-returns", Authentication, returnController.getUserReturns.bind(returnController));
router.get("/order/:orderId", Authentication, returnController.getOrderReturns.bind(returnController));
router.get("/all", Authentication, requireRole("admin"), returnController.getAllReturns.bind(returnController));
router.get("/:id", Authentication, returnController.getReturnById.bind(returnController));
router.post("/:id/pickup", Authentication, returnController.schedulePickup.bind(returnController));
router.post("/:id/inspect", Authentication, requireRole("admin"), returnController.recordItemInspection.bind(returnController));
router.post("/:id/refund", Authentication, requireRole("admin"), returnController.processRefund.bind(returnController));
router.post("/:id/approve", Authentication, requireRole("admin"), returnController.approveReviewTicket.bind(returnController));
router.post("/:id/reject", Authentication, requireRole("admin"), returnController.rejectReviewTicket.bind(returnController));
router.get("/:id/shipping-label", Authentication, returnController.getShippingLabel.bind(returnController));

module.exports = router;
