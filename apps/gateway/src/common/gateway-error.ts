import { ErrorCode } from '@rr/shared';

/** Audit status recorded for a refused/failed request. */
export type AuditStatus =
  | 'OK'
  | 'DENIED'
  | 'UNAUTHENTICATED'
  | 'NOT_FOUND'
  | 'BAD_REQUEST'
  | 'UPSTREAM_ERROR'
  | 'ERROR'
  | 'ACCEPTED'
  | 'DELIVERED'
  | 'DELIVERY_FAILED';

export class GatewayError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly auditStatus: AuditStatus = 'DENIED',
  ) {
    super(message);
  }
}
