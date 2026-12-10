import { MemberCode, ServiceCode, type GatewayEvent, type RecordCorrectedData } from '@rr/shared';
import type { GatewayClient } from './gateway-client';

export interface FieldChange {
  field: string;
  oldValue: unknown;
  newValue: unknown;
  correctionType: string;
  sourceEventId: string;
  at: string;
}

const getPath = (obj: Record<string, unknown>, path: string): unknown =>
  path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), obj);

const hasPath = (obj: Record<string, unknown>, path: string): boolean => {
  const parts = path.split('.');
  const parent = parts.length === 1 ? obj : getPath(obj, parts.slice(0, -1).join('.'));
  return !!parent && typeof parent === 'object' && parts[parts.length - 1]! in (parent as object);
};

function setPath(obj: Record<string, unknown>, path: string, value: unknown): Record<string, unknown> {
  const [head, ...rest] = path.split('.') as [string, ...string[]];
  if (rest.length === 0) return { ...obj, [head]: value };
  const child = obj[head] && typeof obj[head] === 'object' ? (obj[head] as Record<string, unknown>) : {};
  return { ...obj, [head]: setPath(child, rest.join('.'), value) };
}

/**
 * A record.corrected notice names the changed fields only. Pull their current values from MOI through CamDX:
 * getRecordUpdate, which the gateway allows only for a member that holds the record, releasing only the fields it holds.
 */
export async function pullCorrection(gateway: GatewayClient, event: GatewayEvent<RecordCorrectedData>): Promise<Record<string, unknown>> {
  const res = await gateway.call<Record<string, unknown>>({
    method: 'GET',
    member: MemberCode.MOI,
    service: ServiceCode.getRecordUpdate,
    path: event.subjectRootRecordId,
    query: { since: Math.max(0, event.data.version - 1) },
  });
  return res.body ?? {};
}

/**
 * Apply a correction to a locally held copy: only the fields the notice names, that we already hold and that the
 * pull returned. Fields can be dotted paths into a parent (e.g. `father.lastNameKh`).
 */
export function applyCorrection(
  held: Record<string, unknown>,
  event: GatewayEvent<RecordCorrectedData>,
  record: Record<string, unknown>,
): { next: Record<string, unknown>; changes: FieldChange[] } {
  let next = { ...held };
  const changes: FieldChange[] = [];
  const at = new Date().toISOString();
  for (const field of event.data.changedFields) {
    if (!hasPath(held, field) || !hasPath(record, field)) continue;
    const oldValue = getPath(held, field);
    const newValue = getPath(record, field);
    if (JSON.stringify(oldValue) === JSON.stringify(newValue)) continue;
    changes.push({ field, oldValue, newValue, correctionType: event.data.correctionType, sourceEventId: event.eventId, at });
    next = setPath(next, field, newValue);
  }
  return { next, changes };
}
