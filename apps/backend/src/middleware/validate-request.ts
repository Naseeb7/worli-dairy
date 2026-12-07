import type { NextFunction, Request, RequestHandler, Response } from "express";
import { z } from "zod";

export const requestSchema = z.object({
  body: z.unknown().optional(),
  params: z.record(z.string(), z.unknown()).optional(),
  query: z.record(z.string(), z.unknown()).optional(),
});

export type RequestSchema = z.ZodType;

export function validateRequest(schema: RequestSchema): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const result = schema.safeParse({ body: req.body, params: req.params, query: req.query });
    if (!result.success) {
      next(result.error);
      return;
    }
    next();
  };
}
