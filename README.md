# 🔄 Refund & RMA Microservice (NexStore Ecommerce Platform)

An enterprise-grade **Return Merchandise Authorization (RMA) and Automated Refund Microservice** for the NexStore distributed ecommerce platform. Built with **Node.js, Express, MongoDB, and RabbitMQ**, this service manages the complete return lifecycle, courier pickup scheduling, quality inspection verification, and payment gateway refunds.

---

## 🌟 Key Features

* **30-Day Automated Return Policy Enforcement**: Automatically checks order delivery timestamp and prevents returns beyond the 30-day window.
* **Return Lifecycle State Machine**:
  $$\text{RETURN\_REQUESTED} \longrightarrow \text{PICKUP\_SCHEDULED} \longrightarrow \text{ITEM\_INSPECTED} \longrightarrow \text{REFUND\_PROCESSED}$$
  *(or $\text{REJECTED}$ if failing warehouse inspection)*.
* **Instant Return Shipping Labels**: Generates return shipping labels (`RET-TRK-...`) with tracking metadata and printable PDF references.
* **Courier Pickup Scheduling**: Assigns pickup dates, courier partner (e.g., Express Logistics), and collection time windows.
* **Warehouse Quality Inspection Desk**: Verifies returned condition before issuing refunds.
* **Multi-Gateway Refund Processing**: Supports full and partial refund processing via Stripe and Razorpay with double-refund guards.
* **Asynchronous Event Publishing**: Broadcasts RabbitMQ events (`RETURN_REQUESTED`, `RETURN_PICKUP_SCHEDULED`, `RETURN_INSPECTED`, `REFUND_PROCESSED`) to the `ecommerce_events` topic exchange.

---

## 🏗️ Architecture & Tech Stack

* **Runtime**: Node.js & Express
* **Database**: MongoDB (`ecommerce_refund`) via Mongoose
* **Message Broker**: RabbitMQ (Topic Exchange: `ecommerce_events`)
* **HTTP Client**: Axios (for Order Service & Gateway communication)
* **Security**: JWT Authentication & `X-Correlation-ID` distributed tracing

---

## 🔌 API Endpoints Reference

Base Path: `/api/v1`

| Method | Endpoint | Access | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/health` | Public | Service health & liveness check |
| `POST` | `/` | Authenticated | Create a new return request for an eligible order |
| `GET` | `/my-returns` | Authenticated | Fetch return requests created by the current user |
| `GET` | `/order/:orderId`| Authenticated | Get all return requests associated with an order |
| `GET` | `/:id` | Authenticated | Get full details of a specific return request |
| `POST` | `/:id/pickup` | Authenticated | Schedule courier pickup date, slot, and carrier |
| `POST` | `/:id/inspect`| Admin / Staff | Record warehouse inspection (`ITEM_INSPECTED` / `REJECTED`) |
| `POST` | `/:id/refund` | Admin / Staff | Trigger full or partial gateway refund |
| `GET` | `/:id/shipping-label` | Authenticated | Fetch printable return shipping label |

---

## ⚙️ Environment Variables

Create a `.env` file in the root directory (based on `.env.example`):

```env
PORT=5019
MONGO_URL=mongodb://localhost:27017/ecommerce_refund
SECRET_TOKEN=ecommerce_jwt_secret_dev_key
ORDER_SERVICE_URL=http://localhost:5012
PAYMENT_SERVICE_URL=http://localhost:5013
INVENTORY_SERVICE_URL=http://localhost:5016
RABBITMQ_URL=amqp://localhost:5672
EXCHANGE_NAME=ecommerce_events
STRIPE_SECRET_KEY=
RAZORPAY_KEY_ID=
RAZORPAY_KEY_SECRET=
```

---

## 🚀 Running Locally

```bash
# Install dependencies
npm install

# Start development server with hot-reload
npm run dev

# Start production server
npm start
```

---

## 🐳 Docker Support

```bash
# Build Docker image
docker build -t refund-service .

# Run container
docker run -p 5019:5019 --env-file .env refund-service
```
