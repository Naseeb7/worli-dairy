import type { UserRole } from '@/types/api';
import { ApiClientError, apiRequest } from '@/services/api-client';

export type CurrentUser = {
  id: string;
  name: string;
  phone: string;
  role: UserRole;
};

export function isUnauthorizedError(error: unknown): error is ApiClientError {
  return error instanceof ApiClientError && error.status === 401;
}

export async function requestOtp(phone: string): Promise<string> {
  const response = await apiRequest<{ message: string }>('/auth/request-otp', {
    method: 'POST',
    body: { phone },
  });
  return response.data.message;
}

export async function verifyOtp(phone: string, otp: string): Promise<string> {
  const response = await apiRequest<{ token: string }>('/auth/verify-otp', {
    method: 'POST',
    body: { phone, otp },
  });
  return response.data.token;
}

export async function getCurrentUser(accessToken: string): Promise<CurrentUser> {
  const response = await apiRequest<CurrentUser>('/auth/me', { accessToken });
  return response.data;
}
