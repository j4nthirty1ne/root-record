import type { GatewayEvent, RecordCorrectedData } from '@rr/shared';

export interface FieldChange {
  field: string;
  oldValue: unknown;
  newValue: unknown;
  correctionType: string;
  sourceEventId: string;
  at: string;
}

/**
 * Apply a record.corrected event to a locally held copy (only fields we already hold
 * and that the event carries). Returns the next copy and the change list.
 */
export function applyCorrection(
  held: Record<string, unknown>,
  event: GatewayEvent<RecordCorrectedData>,
): { next: Record<string, unknown>; changes: FieldChange[] } {
  const next = { ...held };
  const changes: FieldChange[] = [];
  const at = new Date().toISOString();
  for (const field of event.data.changedFields) {
    if (!(field in held) || !(field in event.data.record)) continue;
    const newValue = (event.data.record as Record<string, unknown>)[field];
    if (JSON.stringify(held[field]) === JSON.stringify(newValue)) continue;
    changes.push({
      field,
      oldValue: held[field],
      newValue,
      correctionType: event.data.correctionType,
      sourceEventId: event.eventId,
      at,
    });
    next[field] = newValue;
  }
  return { next, changes };
}
