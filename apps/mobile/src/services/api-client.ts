import type { ApiErrorResponse, ApiSuccessResponse } from '@/types/api';

const API_BASE_URL = process.env.EXPO_PUBLIC_API_BASE_URL?.replace(/\/$/, '');

export class ApiClientError extends Error {
  constructor(public readonly response: ApiErrorResponse) {
    super(response.error.message);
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
  const response = await fetch(`${API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`, {
    ...requestOptions,
    headers: {
      Accept: 'application/json',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

  const payload: unknown = await response.json();
  if (isErrorResponse(payload)) throw new ApiClientError(payload);
  if (!response.ok || !isSuccessResponse<TData>(payload)) {
    throw new Error(`API request failed with status ${response.status}.`);
  }
  return payload;
}

function isErrorResponse(payload: unknown): payload is ApiErrorResponse {
  return typeof payload === 'object' && payload !== null && 'success' in payload && payload.success === false;
}

function isSuccessResponse<TData>(payload: unknown): payload is ApiSuccessResponse<TData> {
  return typeof payload === 'object' && payload !== null && 'success' in payload && payload.success === true && 'data' in payload;
}
