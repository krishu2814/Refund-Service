require("dotenv").config();

module.exports = {
  PORT: process.env.PORT || 5019,
  MONGO_URL: process.env.MONGO_URL || process.env.MONGODB_URI || "mongodb://localhost:27017/ecommerce_refund",
  SECRET_TOKEN: process.env.SECRET_TOKEN || process.env.JWT_SECRET || "ecommerce_jwt_secret_dev_key",
  ORDER_SERVICE_URL: process.env.ORDER_SERVICE_URL || "http://localhost:5012",
  PAYMENT_SERVICE_URL: process.env.PAYMENT_SERVICE_URL || "http://localhost:5013",
  INVENTORY_SERVICE_URL: process.env.INVENTORY_SERVICE_URL || "http://localhost:5016",
  RABBITMQ_URL: process.env.RABBITMQ_URL || "amqp://localhost",
  EXCHANGE_NAME: process.env.EXCHANGE_NAME || "ecommerce_events",
  STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY || "",
  RAZORPAY_KEY_ID: process.env.RAZORPAY_KEY_ID || "",
  RAZORPAY_KEY_SECRET: process.env.RAZORPAY_KEY_SECRET || "",
  DEFAULT_CURRENCY: process.env.DEFAULT_CURRENCY || "INR",
  INTERNAL_SERVICE_SECRET: process.env.INTERNAL_SERVICE_SECRET || "",
};
