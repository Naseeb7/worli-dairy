import express, { type Express, type Router } from "express";
import cors from "cors";
import helmet from "helmet";
import { apiRouter } from "./routes";
import { errorHandler, notFoundHandler } from "./middleware/error-handler";
import { sendSuccess } from "./utils/api-response";
import { razorpayWebhookRoutes } from "./domains/payments/payment.routes";

export function createApp(additionalApiRoutes?: Router): Express {
  const app = express();

  app.use(helmet());
  app.use(cors());
  app.use("/api/v1/payments/razorpay/webhook", express.raw({ type: "application/json", limit: "1mb" }), razorpayWebhookRoutes);
  app.use(express.json());

  app.get("/health", (_req, res) => {
    sendSuccess(res, { status: "ok", service: "worli-dairy-api" });
  });

  app.use("/api/v1", apiRouter);
  if (additionalApiRoutes) {
    app.use("/api/v1", additionalApiRoutes);
  }
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

const app = createApp();

export default app;
