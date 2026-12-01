import { RecordField, pickFields } from '@rr/shared';

/**
 * Fields a client may receive = ACL ∩ consent (when consent applies).
 * rootRecordId is always kept when the ACL allows it, so the client can correlate.
 */
export function effectiveFields(aclFields: readonly string[], consentFields?: readonly string[] | null): string[] {
  const acl = new Set(aclFields);
  if (!consentFields) return [...acl];
  const out = consentFields.filter((f) => acl.has(f));
  if (acl.has(RecordField.rootRecordId) && !out.includes(RecordField.rootRecordId)) out.unshift(RecordField.rootRecordId);
  return [...new Set(out)];
}

/** Strip every top-level key that is not allowed. Non-object bodies are dropped entirely. */
export function filterBody(body: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return {};
  return pickFields(body as Record<string, unknown>, allowed);
}
