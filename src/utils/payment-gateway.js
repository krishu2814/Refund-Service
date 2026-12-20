const axios = require("axios");
const { STRIPE_SECRET_KEY, RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET } = require("../config/serverConfig");

class PaymentGateway {
  static async processRefund({
    amount,
    currency = "INR",
    paymentGateway,
    originalPaymentId,
    idempotencyKey,
    simulateFailure,
  }) {
    if (simulateFailure) {
      throw new Error("Payment Gateway declined the refund request (Simulated Gateway Error)");
    }

    const gatewayNormalized = String(paymentGateway || "Original_Payment").toLowerCase();

    // 1. Stripe Refund (fail closed when live key is configured)
    if (gatewayNormalized === "stripe" && STRIPE_SECRET_KEY) {
      const headers = {
        Authorization: `Bearer ${STRIPE_SECRET_KEY}`,
        "Content-Type": "application/x-www-form-urlencoded",
      };
      if (idempotencyKey) {
        headers["Idempotency-Key"] = idempotencyKey;
      }

      try {
        const response = await axios.post(
          "https://api.stripe.com/v1/refunds",
          new URLSearchParams({
            amount: Math.round(amount * 100).toString(),
            ...(originalPaymentId ? { payment_intent: originalPaymentId } : {}),
          }),
          {
            headers,
            timeout: 10000,
          }
        );
        return {
          success: true,
          gateway: "Stripe",
          refundTransactionId: response.data.id,
          currency,
          isMock: false,
          raw: response.data,
        };
      } catch (error) {
        const detail = error.response?.data?.error?.message || error.message;
        throw new Error(`Stripe refund failed: ${detail}`);
      }
    }

    // 2. Razorpay Refund (fail closed when live keys are configured)
    if (gatewayNormalized === "razorpay" && RAZORPAY_KEY_ID && RAZORPAY_KEY_SECRET) {
      try {
        const authHeader = `Basic ${Buffer.from(`${RAZORPAY_KEY_ID}:${RAZORPAY_KEY_SECRET}`).toString("base64")}`;
        const body = {
          amount: Math.round(amount * 100),
        };
        if (idempotencyKey) {
          body.receipt = String(idempotencyKey).slice(0, 40);
          body.notes = { idempotencyKey: String(idempotencyKey) };
        }

        const response = await axios.post(
          `https://api.razorpay.com/v1/payments/${originalPaymentId}/refund`,
          body,
          {
            headers: {
              Authorization: authHeader,
              "Content-Type": "application/json",
            },
            timeout: 10000,
          }
        );
        return {
          success: true,
          gateway: "Razorpay",
          refundTransactionId: response.data.id,
          currency,
          isMock: false,
          raw: response.data,
        };
      } catch (error) {
        const detail = error.response?.data?.error?.description || error.message;
        throw new Error(`Razorpay refund failed: ${detail}`);
      }
    }

    // 3. Sandbox / Mock Refund (only when no live credentials are configured)
    const refundTransactionId = idempotencyKey
      ? `REF_TXN_${String(idempotencyKey).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32)}`
      : `REF_TXN_${Date.now()}`;
    return {
      success: true,
      gateway: paymentGateway || "Original_Payment",
      refundTransactionId,
      currency,
      isMock: true,
    };
  }
}

module.exports = PaymentGateway;
