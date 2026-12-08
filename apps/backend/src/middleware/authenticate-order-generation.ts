import { timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { env } from "../config/env";
import { AppError } from "./error-handler";
import { API_ERROR_CODES } from "@worli-dairy/shared";

export function authenticateOrderGenerationTrigger(req: Request, _res: Response, next: NextFunction): void {
  const supplied = req.header("x-order-generation-secret");
  if (!supplied) {
    next(new AppError(401, API_ERROR_CODES.UNAUTHENTICATED, "Scheduler authentication is required"));
    return;
  }
  const expectedBuffer = Buffer.from(env.ORDER_GENERATION_SECRET);
  const suppliedBuffer = Buffer.from(supplied);
  if (expectedBuffer.length !== suppliedBuffer.length || !timingSafeEqual(expectedBuffer, suppliedBuffer)) {
    next(new AppError(401, API_ERROR_CODES.UNAUTHENTICATED, "Scheduler authentication is invalid"));
    return;
  }
  next();
}
