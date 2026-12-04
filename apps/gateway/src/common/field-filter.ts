import { RecordField, intersectPaths, pickPaths } from '@rr/shared';

/**
 * Fields a client may receive = ACL ∩ consent (when consent applies). Entries are top-level fields
 * (`mother`) or dotted paths into a parent (`mother.lastNameKh`); `mother` covers every `mother.*`.
 * kidc is always kept when the ACL allows it, so the client can correlate.
 */
export function effectiveFields(aclFields: readonly string[], consentFields?: readonly string[] | null): string[] {
  if (!consentFields) return [...new Set(aclFields)];
  const out = intersectPaths(consentFields, aclFields);
  if (aclFields.includes(RecordField.kidc) && !out.includes(RecordField.kidc)) out.unshift(RecordField.kidc);
  return out;
}

/** Keep only the allowed fields / paths. Non-object bodies are dropped entirely. */
export function filterBody(body: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return {};
  return pickPaths(body as Record<string, unknown>, allowed);
}
