/** Machine-readable error codes returned in `{ error, message }` bodies. */
export const ErrorCode = {
  // gateway
  UNAUTHENTICATED_CLIENT: 'UNAUTHENTICATED_CLIENT',
  UNKNOWN_INSTANCE: 'UNKNOWN_INSTANCE',
  SERVICE_NOT_FOUND: 'SERVICE_NOT_FOUND',
  ACCESS_DENIED: 'ACCESS_DENIED',
  INVALID_PATH: 'INVALID_PATH',
  INVALID_SUBJECT: 'INVALID_SUBJECT',
  CONSENT_REQUIRED: 'CONSENT_REQUIRED',
  CONSENT_INVALID: 'CONSENT_INVALID',
  /** The family withdrew this consent in CamDigiKey: the token is refused even before it expires. */
  CONSENT_REVOKED: 'CONSENT_REVOKED',
  /** getRecordUpdate: only a member that already holds the subject's record may pull its corrections. */
  NOT_A_HOLDER: 'NOT_A_HOLDER',
  UPSTREAM_UNREACHABLE: 'UPSTREAM_UNREACHABLE',
  // providers
  GATEWAY_SIGNATURE_REQUIRED: 'GATEWAY_SIGNATURE_REQUIRED',
  GATEWAY_SIGNATURE_INVALID: 'GATEWAY_SIGNATURE_INVALID',
  NOT_FOUND: 'NOT_FOUND',
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  COURT_ORDER_REQUIRED: 'COURT_ORDER_REQUIRED',
  NOT_A_PARENT: 'NOT_A_PARENT',
  // consent
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  NOT_A_GUARDIAN: 'NOT_A_GUARDIAN',
  SUBJECT_MUST_APPROVE: 'SUBJECT_MUST_APPROVE',
  CONSENT_REQUEST_CLOSED: 'CONSENT_REQUEST_CLOSED',
  /** CamDigiKey registration: the ID card details do not match the national ID card table. */
  IDENTITY_NOT_VERIFIED: 'IDENTITY_NOT_VERIFIED',
  // services
  SUBJECT_TOO_YOUNG: 'SUBJECT_TOO_YOUNG',
  ALREADY_EXISTS: 'ALREADY_EXISTS',
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

export interface ErrorBody {
  error: ErrorCode | string;
  message: string;
  details?: unknown;
  requestId?: string;
}
