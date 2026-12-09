import type { ApiErrorResponse, ApiSuccessResponse } from '@/types/api';

const API_BASE_URL = process.env.EXPO_PUBLIC_API_BASE_URL?.replace(/\/$/, '');

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly response?: ApiErrorResponse,
  ) {
    super(safeApiMessage(status, message, response?.error.code));
    this.name = 'ApiClientError';
  }
}

function safeApiMessage(status: number, _message: string, code?: string): string {
  const messages: Record<string, string> = {
    SESSION_EXPIRED: 'Your session has expired. Sign in again.',
    SESSION_INVALIDATED: 'Session expired. Sign in again.',
    UNAUTHENTICATED: 'Sign in to continue.',
    INVALID_OTP: 'That verification code is incorrect or expired. Request a new code and try again.',
    FORBIDDEN: 'You do not have permission to do this.',
    VALIDATION_ERROR: 'Check the entered information and try again.',
    PRODUCT_EXISTS: 'A product with this name already exists. Choose a different name.',
    USER_PHONE_EXISTS: 'A user with this phone number already exists.',
    SUBSCRIPTION_ALREADY_EXISTS: 'You already have an active subscription for this product.',
    WALLET_INSUFFICIENT_BALANCE: 'Your wallet balance is too low for this delivery.',
    ROUTE_STARTED_CONFIRMATION_REQUIRED: 'This route has started. Confirm the change and provide a reason to continue.',
    DELIVERY_ACTION_CONFLICT: 'This delivery can no longer be changed in its current state or time window.',
    IDEMPOTENCY_KEY_CONFLICT: 'This saved request conflicts with an earlier action. Check its status before retrying.',
    RECHARGE_RECONCILIATION_REQUIRED: 'Payment status needs to be checked before starting another recharge.',
    PAYMENT_NOT_CAPTURED: 'The payment has not been confirmed yet. Check its status again.',
    PAYMENT_PROVIDER_UNAVAILABLE: 'Payment status is temporarily unavailable. Try checking again shortly.',
  };
  if (code && messages[code]) return messages[code];
  if (status === 0) return _message;
  if (status === 401) return 'Your session has expired. Sign in again.';
  if (status === 403) return 'You do not have permission to do this.';
  if (status === 404) return 'The requested information is no longer available. Refresh and try again.';
  if (status === 409) return 'This request conflicts with the current account state. Refresh and try again.';
  if (status === 429) return 'Too many requests. Wait a moment and try again.';
  if (status >= 500) return `The service is temporarily unavailable (${status}). Try again shortly.`;
  if (status >= 400) return 'The request could not be completed. Check the entered information and try again.';
  return 'The service returned an unexpected response. Try again.';
}

export type ApiRequestOptions = Omit<RequestInit, 'body'> & {
  body?: unknown;
  accessToken?: string;
};

/** Sends requests to an explicitly supplied API path; endpoint paths stay with feature workflows. */
export async function apiRequest<TData>(path: string, options: ApiRequestOptions = {}): Promise<ApiSuccessResponse<TData>> {
  if (!API_BASE_URL) {
    throw new Error('The service is not configured. Contact support.');
  }

  const { accessToken, body, headers, ...requestOptions } = options;
  const requestHeaders = new Headers(headers);
  if (!requestHeaders.has('Accept')) requestHeaders.set('Accept', 'application/json');
  if (body !== undefined && !requestHeaders.has('Content-Type')) {
    requestHeaders.set('Content-Type', 'application/json');
  }
  if (accessToken) requestHeaders.set('Authorization', `Bearer ${accessToken}`);

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`, {
      ...requestOptions,
      headers: requestHeaders,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiClientError(0, 'Could not connect to the service. Check your connection and try again.');
  }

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
