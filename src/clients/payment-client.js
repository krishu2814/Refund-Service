const axios = require("axios");
const { PAYMENT_SERVICE_URL } = require("../config/serverConfig");

class PaymentClient {
  async getPaymentByOrderId(orderId, authorization, correlationId = null) {
    try {
      const headers = {};
      if (authorization) {
        headers.Authorization = authorization;
      }
      if (correlationId) {
        headers["x-correlation-id"] = correlationId;
      }

      const response = await axios.get(`${PAYMENT_SERVICE_URL}/api/v1/order/${orderId}`, {
        headers,
        timeout: 4000,
      });

      return response.data?.data || null;
    } catch (error) {
      if (error.response?.status === 404) {
        return null;
      }
      throw new Error(`Payment lookup failed for order ${orderId}: ${error.message}`);
    }
  }
}

module.exports = PaymentClient;
