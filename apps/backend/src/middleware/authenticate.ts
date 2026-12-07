import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { env } from "../config/env";
import { AppError } from "./error-handler";
import { getCurrentUser } from "../domains/auth/auth.service";
import { API_ERROR_CODES, USER_ROLES, type UserRole } from "@worli-dairy/shared";

export type UserIdentity = { id: string; name: string; phone: string; role: UserRole };
declare global { namespace Express { interface Request { user?: UserIdentity } } }

export async function authenticate(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const header = req.header("authorization");
    if (!header?.startsWith("Bearer ")) {
      next(new AppError(401, API_ERROR_CODES.UNAUTHENTICATED, "Authentication is required"));
      return;
    }
    const payload = jwt.verify(header.slice(7), env.JWT_SECRET);
    if (typeof payload === "string" || typeof payload.sub !== "string") {
      next(new AppError(401, API_ERROR_CODES.INVALID_TOKEN, "Authentication token is invalid"));
      return;
    }
    req.user = await getCurrentUser(payload.sub);
    next();
  } catch (error) {
    if (error instanceof AppError) {
      next(error);
      return;
    }
    if (error instanceof jwt.TokenExpiredError) {
      next(new AppError(401, API_ERROR_CODES.SESSION_EXPIRED, "Authentication session has expired"));
      return;
    }
    if (error instanceof jwt.JsonWebTokenError || error instanceof jwt.NotBeforeError) {
      next(new AppError(401, API_ERROR_CODES.INVALID_TOKEN, "Authentication token is invalid"));
      return;
    }
    next(error);
  }
}

export function authorizeRole(...roles: UserIdentity["role"][]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) { next(new AppError(401, API_ERROR_CODES.UNAUTHENTICATED, "Authentication is required")); return; }
    if (!USER_ROLES.includes(req.user.role) || !roles.includes(req.user.role)) { next(new AppError(403, API_ERROR_CODES.FORBIDDEN, "You do not have permission to perform this action")); return; }
    next();
  };
}
