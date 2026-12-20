require("dotenv").config();

module.exports = {
  PORT: process.env.PORT || 5019,
  MONGO_URL: process.env.MONGO_URL || process.env.MONGODB_URI || "mongodb://localhost:27017/ecommerce_refund",
  SECRET_TOKEN: process.env.SECRET_TOKEN || process.env.JWT_SECRET || "ecommerce_jwt_secret_dev_key",
  ORDER_SERVICE_URL: process.env.ORDER_SERVICE_URL || "http://localhost:5012",
  PAYMENT_SERVICE_URL: process.env.PAYMENT_SERVICE_URL || "http://localhost:5013",
  PRODUCT_SERVICE_URL: process.env.PRODUCT_SERVICE_URL || "http://localhost:5009",
  INVENTORY_SERVICE_URL: process.env.INVENTORY_SERVICE_URL || "http://localhost:5016",
  RABBITMQ_URL: process.env.RABBITMQ_URL || "amqp://localhost",
  EXCHANGE_NAME: process.env.EXCHANGE_NAME || "ecommerce_events",
  STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY || "",
  RAZORPAY_KEY_ID: process.env.RAZORPAY_KEY_ID || "",
  RAZORPAY_KEY_SECRET: process.env.RAZORPAY_KEY_SECRET || "",
  DEFAULT_CURRENCY: process.env.DEFAULT_CURRENCY || "INR",
  INTERNAL_SERVICE_SECRET: process.env.INTERNAL_SERVICE_SECRET || "",
  // Deterministic autonomous-refund guardrail thresholds
  AUTO_REFUND_MAX_AMOUNT: Number(process.env.AUTO_REFUND_MAX_AMOUNT || 500),
  AUTO_REFUND_WINDOW_DAYS: Number(process.env.AUTO_REFUND_WINDOW_DAYS || 7),
  STANDARD_RETURN_WINDOW_DAYS: Number(process.env.STANDARD_RETURN_WINDOW_DAYS || 30),
  AUTO_REFUND_MAX_PER_30D: Number(process.env.AUTO_REFUND_MAX_PER_30D || 3),
  AUTO_REFUND_CURRENCY: (process.env.AUTO_REFUND_CURRENCY || "INR").toUpperCase(),
  POLICY_VERSION: process.env.POLICY_VERSION || "2026.1",
};
