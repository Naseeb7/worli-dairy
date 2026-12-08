import type { ApiErrorResponse, ApiSuccessResponse } from '@/types/api';

const API_BASE_URL = process.env.EXPO_PUBLIC_API_BASE_URL?.replace(/\/$/, '');

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly response?: ApiErrorResponse,
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

export type ApiRequestOptions = Omit<RequestInit, 'body'> & {
  body?: unknown;
  accessToken?: string;
};

/** Sends requests to an explicitly supplied API path; endpoint paths stay with feature workflows. */
export async function apiRequest<TData>(path: string, options: ApiRequestOptions = {}): Promise<ApiSuccessResponse<TData>> {
  if (!API_BASE_URL) {
    throw new Error('EXPO_PUBLIC_API_BASE_URL is not configured.');
  }

  const { accessToken, body, headers, ...requestOptions } = options;
  const requestHeaders = new Headers(headers);
  if (!requestHeaders.has('Accept')) requestHeaders.set('Accept', 'application/json');
  if (body !== undefined && !requestHeaders.has('Content-Type')) {
    requestHeaders.set('Content-Type', 'application/json');
  }
  if (accessToken) requestHeaders.set('Authorization', `Bearer ${accessToken}`);

  const response = await fetch(`${API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`, {
    ...requestOptions,
    headers: requestHeaders,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

  const responseText = await response.text();
  let payload: unknown;
  try {
    payload = responseText.length > 0 ? JSON.parse(responseText) : undefined;
  } catch {
    throw new ApiClientError(
      response.status,
      response.ok
        ? 'The API returned an invalid response.'
        : `API request failed with status ${response.status}.`,
    );
  }

  if (isErrorResponse(payload)) {
    const details = payload.error.details?.map((detail) => detail.message).join(' ');
    throw new ApiClientError(
      response.status,
      details ? `${payload.error.message} ${details}` : payload.error.message,
      payload,
    );
  }
  if (!response.ok || !isSuccessResponse<TData>(payload)) {
    throw new ApiClientError(response.status, `API request failed with status ${response.status}.`);
  }
  return payload;
}

function isErrorResponse(payload: unknown): payload is ApiErrorResponse {
  if (typeof payload !== 'object' || payload === null || !('success' in payload) || payload.success !== false || !('error' in payload)) {
    return false;
  }
  const error = payload.error;
  return typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string' && 'message' in error && typeof error.message === 'string';
}

function isSuccessResponse<TData>(payload: unknown): payload is ApiSuccessResponse<TData> {
  return typeof payload === 'object' && payload !== null && 'success' in payload && payload.success === true && 'data' in payload;
}
