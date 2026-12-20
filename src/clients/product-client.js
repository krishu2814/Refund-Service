const axios = require("axios");
const { PRODUCT_SERVICE_URL } = require("../config/serverConfig");

class ProductClient {
  async getProduct(productId, correlationId = null) {
    try {
      const headers = {};
      if (correlationId) {
        headers["x-correlation-id"] = correlationId;
      }

      const response = await axios.get(`${PRODUCT_SERVICE_URL}/api/v1/${productId}`, {
        headers,
        timeout: 4000,
      });

      return response.data?.data || null;
    } catch (error) {
      if (error.response?.status === 404) {
        return null;
      }
      throw new Error(`Product lookup failed for ${productId}: ${error.message}`);
    }
  }
}

module.exports = ProductClient;
