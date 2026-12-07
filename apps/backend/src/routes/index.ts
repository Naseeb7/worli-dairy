import { Router } from "express";
import authRoutes from "../domains/auth/auth.routes";
import userRoutes from "../domains/users/user.routes";
import productRoutes from "../domains/products/product.routes";
import settingsRoutes from "../domains/settings/settings.routes";

export const apiRouter = Router();
apiRouter.get("/health", (_req, res) => res.json({ success: true, data: { status: "ok", service: "worli-dairy-api" } }));
apiRouter.use("/auth", authRoutes);
apiRouter.use("/users", userRoutes);
apiRouter.use("/products", productRoutes);
apiRouter.use("/settings", settingsRoutes);
