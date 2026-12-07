import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { env } from "../config/env";
import { AppError } from "./error-handler";
import { getCurrentUser } from "../domains/auth/auth.service";

export type UserIdentity = { id: string; name: string; phone: string; role: "consumer" | "rider" | "admin" };
declare global { namespace Express { interface Request { user?: UserIdentity } } }

export async function authenticate(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const header = req.header("authorization");
    if (!header?.startsWith("Bearer ")) throw new AppError(401, "UNAUTHENTICATED", "Authentication is required");
    const payload = jwt.verify(header.slice(7), env.JWT_SECRET);
    if (typeof payload === "string" || typeof payload.sub !== "string") throw new AppError(401, "INVALID_TOKEN", "Authentication token is invalid");
    req.user = await getCurrentUser(payload.sub);
    next();
  } catch (error) {
    if (error instanceof AppError) { next(error); return; }
    next(new AppError(401, "INVALID_TOKEN", "Authentication token is invalid or expired"));
  }
}

export function authorizeRole(...roles: UserIdentity["role"][]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) { next(new AppError(401, "UNAUTHENTICATED", "Authentication is required")); return; }
    if (!roles.includes(req.user.role)) { next(new AppError(403, "FORBIDDEN", "You do not have permission to perform this action")); return; }
    next();
  };
}
