import { HttpException } from '@nestjs/common';
import type { ErrorBody, ErrorCode } from '@rr/shared';

/** Throw a structured `{ error, message, details }` HTTP error. */
export function apiError(status: number, error: ErrorCode | string, message: string, details?: unknown): HttpException {
  const body: ErrorBody = { error, message, ...(details === undefined ? {} : { details }) };
  return new HttpException(body, status);
}
