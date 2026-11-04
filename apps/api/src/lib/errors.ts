import type { ErrorCode } from '../domain';
import type { ZodError } from 'zod';

const STATUS: Record<ErrorCode, number> = {
  VALIDATION_ERROR: 400,
  LLM_UNAVAILABLE: 503,
  NOT_FOUND: 404,
  NEEDS_REVIEW: 409,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  TOKEN_EXPIRED: 401,
  TOKEN_USED: 410,
  RATE_LIMITED: 429,
  CONFLICT: 409,
  CSRF_INVALID: 403,
  INTERNAL: 500,
};

export class AppError extends Error {
  readonly status: number;
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: unknown,
    status?: number,
  ) {
    super(message);
    this.status = status ?? STATUS[code];
  }
}

export const notFound = (what: string) => new AppError('NOT_FOUND', `${what} not found`);
export const conflict = (message: string, details?: unknown) => new AppError('CONFLICT', message, details);
export const forbidden = (message = 'Your role is not allowed to perform this action') => new AppError('FORBIDDEN', message);
export const unauthorized = (message = 'Authentication required') => new AppError('UNAUTHORIZED', message);

export function zodDetails(e: ZodError) {
  return e.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
}
export const validationError = (e: ZodError, message = 'Request validation failed') =>
  new AppError('VALIDATION_ERROR', message, zodDetails(e));
