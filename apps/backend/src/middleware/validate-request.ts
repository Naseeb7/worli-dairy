import type { NextFunction, Request, RequestHandler, Response } from "express";
import { z } from "zod";

export type RequestSchema = z.ZodType;

type ValidatedRequest = Request & { validated?: unknown };

export function validateRequest<TSchema extends RequestSchema>(schema: TSchema): RequestHandler {
  return (req: ValidatedRequest, _res: Response, next: NextFunction): void => {
    const result = schema.safeParse({ body: req.body, params: req.params, query: req.query });
    if (!result.success) {
      next(result.error);
      return;
    }
    req.validated = result.data;
    next();
  };
}

export function getValidated<T>(req: Request): T {
  return (req as ValidatedRequest).validated as T;
}
