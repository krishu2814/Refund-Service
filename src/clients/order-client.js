const axios = require("axios");
const { ORDER_SERVICE_URL } = require("../config/serverConfig");
const {
  UnauthorizedError,
  ForbiddenError,
  NotFoundError,
  ServiceUnavailableError,
} = require("../utils/errors/app-error");

class OrderClient {
  async getOrder(orderId, authorization, correlationId = null) {
    try {
      const headers = {};

      if (authorization) {
        headers.Authorization = authorization;
      }
      if (correlationId) {
        headers["x-correlation-id"] = correlationId;
      }

      const response = await axios.get(
        `${ORDER_SERVICE_URL}/api/v1/${orderId}`,
        { headers, timeout: 5000 }
      );

      return response.data.data;
    } catch (error) {
      if (error.response?.status === 401) {
        throw new UnauthorizedError("Order Service authentication failed");
      }

      if (error.response?.status === 403) {
        throw new ForbiddenError("Order does not belong to this user");
      }

      if (error.response?.status === 404) {
        throw new NotFoundError("Order not found");
      }

      throw new ServiceUnavailableError("Order Service is unavailable");
    }
  }
}

module.exports = OrderClient;
