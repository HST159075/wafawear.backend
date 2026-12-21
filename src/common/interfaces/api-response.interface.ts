export type UserRole = 'admin' | 'customer';

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  isActive: boolean;
  emailVerified: boolean;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface ApiSuccessResponse<T = unknown> {
  success: true;
  message: string;
  data: T;
  meta?: PaginationMeta;
  requestId?: string;
}

export interface ApiErrorResponse {
  success: false;
  message: string;
  statusCode: number;
  errorCode: string;
  errors?: unknown[];
  requestId?: string;
  timestamp?: string;
}
