const mongoose = require("mongoose");

const returnSchema = new mongoose.Schema(
  {
    orderId: {
      type: String,
      required: true,
      index: true,
    },
    userId: {
      type: String,
      required: true,
      index: true,
    },
    items: [
      {
        productId: {
          type: String,
          required: true,
        },
        name: {
          type: String,
          required: true,
        },
        quantity: {
          type: Number,
          required: true,
          min: 1,
        },
        price: {
          type: Number,
          required: true,
        },
      },
    ],
    reason: {
      type: String,
      required: true,
      trim: true,
    },
    status: {
      type: String,
      enum: [
        "RETURN_REQUESTED",
        "AUTO_APPROVED",
        "PENDING_HUMAN_REVIEW",
        "PICKUP_SCHEDULED",
        "ITEM_INSPECTED",
        "REFUND_PROCESSED",
        "REJECTED",
        "CANCELLED",
      ],
      default: "RETURN_REQUESTED",
      index: true,
    },
    reasonCategory: {
      type: String,
      enum: [
        "DAMAGED",
        "DEFECTIVE",
        "WRONG_ITEM",
        "MISSING_PARTS",
        "NOT_AS_DESCRIBED",
        "CHANGED_MIND",
        "OTHER",
      ],
      default: "OTHER",
    },
    decisionMode: {
      type: String,
      enum: ["MANUAL", "AI_AUTO", "AI_ESCALATED", "AI_DENIED"],
      default: "MANUAL",
      index: true,
    },
    policyDecision: {
      decision: {
        type: String,
        enum: ["AUTO_APPROVED", "ESCALATED_TO_HUMAN", "DENIED"],
      },
      reasonCode: { type: String },
      policyVersion: { type: String },
      evaluatedAt: { type: Date },
      summary: { type: String },
      ruleEvaluations: [
        {
          rule: { type: String },
          passed: { type: Boolean },
          severity: { type: String },
          actual: { type: mongoose.Schema.Types.Mixed },
          expected: { type: mongoose.Schema.Types.Mixed },
          policyId: { type: String },
          detail: { type: String },
        },
      ],
      citations: [
        {
          policyId: { type: String },
          section: { type: String },
          title: { type: String },
          version: { type: String },
          excerpt: { type: String },
        },
      ],
    },
    aiSummary: {
      draftSummary: { type: String },
      damageClaim: { type: String },
      recommendedAction: { type: String },
      model: { type: String },
      sessionId: { type: String },
    },
    humanReview: {
      status: {
        type: String,
        enum: ["NOT_REQUIRED", "PENDING_REVIEW", "APPROVED", "REJECTED"],
        default: "NOT_REQUIRED",
        index: true,
      },
      reviewedBy: { type: String },
      reviewedAt: { type: Date },
      resolutionNotes: { type: String },
    },
    agentTraceId: {
      type: String,
      index: true,
    },
    originalAmount: {
      type: Number,
      required: true,
    },
    refundAmount: {
      type: Number,
      default: 0,
    },
    currency: {
      type: String,
      default: "INR",
      uppercase: true,
      trim: true,
    },
    refundType: {
      type: String,
      enum: ["FULL", "PARTIAL"],
      default: "FULL",
    },
    paymentMethod: {
      type: String,
      default: "CARD",
    },
    paymentGateway: {
      type: String,
      enum: [
        "Stripe",
        "Razorpay",
        "PayPal",
        "Original_Payment",
        "STRIPE",
        "RAZORPAY",
        "COD",
        "SIMULATOR",
      ],
      default: "Original_Payment",
    },
    refundTransactionId: {
      type: String,
    },
    originalPaymentId: {
      type: String,
    },
    idempotencyKey: {
      type: String,
      unique: true,
      sparse: true,
      index: true,
    },
    pickupDetails: {
      pickupAddress: { type: String },
      scheduledDate: { type: Date },
      pickupSlot: { type: String },
      courierPartner: { type: String, default: "Standard Logistics" },
      trackingNumber: { type: String },
    },
    inspectionDetails: {
      inspectorName: { type: String },
      inspectionDate: { type: Date },
      itemCondition: {
        type: String,
        enum: ["GOOD", "DAMAGED", "DEFECTIVE", "WRONG_ITEM", "USED"],
        default: "GOOD",
      },
      passed: { type: Boolean, default: true },
      notes: { type: String },
    },
    shippingLabel: {
      labelId: { type: String },
      trackingNumber: { type: String },
      carrier: { type: String, default: "Express Returns" },
      labelUrl: { type: String },
      generatedAt: { type: Date },
    },
    correlationId: {
      type: String,
    },
  },
  { timestamps: true }
);

returnSchema.index({ orderId: 1, userId: 1 });
returnSchema.index({ createdAt: -1 });

const Return = mongoose.model("Return", returnSchema);

module.exports = Return;
