import type { Response } from "express";
import type { ApiSuccessResponse } from "@worli-dairy/shared";

export interface SuccessResponseOptions {
  statusCode?: number;
  message?: string;
}

export function sendSuccess<TData>(
  res: Response,
  data: TData,
  options: SuccessResponseOptions = {},
): Response<ApiSuccessResponse<TData>> {
  const { statusCode = 200, message } = options;
  const body: ApiSuccessResponse<TData> = message === undefined
    ? { success: true, data }
    : { success: true, message, data };

  return res.status(statusCode).json(body);
}
