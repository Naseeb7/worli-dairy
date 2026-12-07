import type { Response } from "express";

export interface SuccessResponse<TData> {
  success: true;
  data: TData;
  message?: string;
}

export interface SuccessResponseOptions {
  statusCode?: number;
  message?: string;
}

export function sendSuccess<TData>(
  res: Response,
  data: TData,
  options: SuccessResponseOptions = {},
): Response<SuccessResponse<TData>> {
  const { statusCode = 200, message } = options;
  const body: SuccessResponse<TData> = message === undefined
    ? { success: true, data }
    : { success: true, message, data };

  return res.status(statusCode).json(body);
}
