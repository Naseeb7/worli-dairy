import { Router } from "express";
import authRoutes from "../domains/auth/auth.routes";
import userRoutes from "../domains/users/user.routes";
import productRoutes from "../domains/products/product.routes";
import settingsRoutes from "../domains/settings/settings.routes";
import subscriptionRoutes from "../domains/subscriptions/subscription.routes";
import { adminWalletRoutes, walletRoutes } from "../domains/wallet/wallet.routes";
import { sendSuccess } from "../utils/api-response";

export const apiRouter = Router();
apiRouter.get("/health", (_req, res) => sendSuccess(res, { status: "ok", service: "worli-dairy-api" }));
apiRouter.use("/auth", authRoutes);
apiRouter.use("/users", userRoutes);
apiRouter.use("/products", productRoutes);
apiRouter.use("/settings", settingsRoutes);
apiRouter.use("/subscriptions", subscriptionRoutes);
apiRouter.use("/wallet", walletRoutes);
apiRouter.use("/admin", adminWalletRoutes);
