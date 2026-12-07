import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { API_ERROR_CODES, type ApiErrorCode, type ApiErrorResponse } from "@worli-dairy/shared";

export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: ApiErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export function notFoundHandler(req: Request, _res: Response, next: NextFunction): void {
  next(new AppError(404, API_ERROR_CODES.NOT_FOUND, `Route ${req.method} ${req.path} not found`));
}

export function errorHandler(
  error: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (error instanceof ZodError) {
    const body: ApiErrorResponse = {
      success: false,
      error: {
        code: API_ERROR_CODES.VALIDATION_ERROR,
        message: "Request validation failed",
        details: error.issues.map(({ path, message }) => ({ path, message })),
      },
    };
    res.status(400).json(body);
    return;
  }

  if (error instanceof AppError) {
    const body: ApiErrorResponse = {
      success: false,
      error: { code: error.code, message: error.message },
    };
    res.status(error.statusCode).json(body);
    return;
  }

  const body: ApiErrorResponse = {
    success: false,
    error: { code: API_ERROR_CODES.INTERNAL_SERVER_ERROR, message: "An unexpected error occurred" },
  };
  res.status(500).json(body);
}
