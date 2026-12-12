import { type AdminCodes, type BirthSignal, type MohNoticeField, sha256Hex, toIctDateString } from '@rr/shared';

/** The parts of a stored MoH notice that leave MoH (signal, or the notice MoI pulls by reference). */
export interface NotificationForMoi {
  id: string;
  reference: string;
  version: number;
  status: string;
  hospitalId: string;
  motherNid: string;
  fatherNid: string | null;
  childGender: string;
  birthAt: Date;
  birthWeightGrams: number;
  placeOfDeliveryCode: string;
  parentsResidenceProvinceCode: string;
  parentsResidenceDistrictCode: string;
  parentsResidenceCommuneCode: string;
  parentsResidenceVillageCode: string;
}

export function parentsResidenceOf(n: Pick<NotificationForMoi, 'parentsResidenceProvinceCode' | 'parentsResidenceDistrictCode' | 'parentsResidenceCommuneCode' | 'parentsResidenceVillageCode'>): AdminCodes {
  return {
    provinceCode: n.parentsResidenceProvinceCode,
    districtCode: n.parentsResidenceDistrictCode,
    communeCode: n.parentsResidenceCommuneCode,
    villageCode: n.parentsResidenceVillageCode,
  };
}

/** A new slip reference: BN- and the first 8 hex digits of a fresh UUID, in capitals. */
export const noticeReference = (id: string) => `BN-${id.replace(/-/g, '').slice(0, 8).toUpperCase()}`;

/**
 * The birth signal (MOH → MoI over CamDX when a notice is saved): the reference, the commune that will register the
 * birth and the birth date. Built field by field, so nothing about the people can slip in.
 */
export function birthSignalOf(n: Pick<NotificationForMoi, 'reference' | 'parentsResidenceCommuneCode' | 'birthAt'>): BirthSignal {
  return { noticeRef: n.reference, residenceCommuneCode: n.parentsResidenceCommuneCode, birthDate: toIctDateString(n.birthAt) };
}

/** The hospital data of a notice as MoI pulls it (and shows it read-only in the preview, badge "ពី MOH ✓"). */
export function noticeData(n: NotificationForMoi, hospital: { name: string; nameKh: string }) {
  return {
    noticeRef: n.reference,
    version: n.version,
    status: n.status,
    motherNid: n.motherNid,
    fatherNid: n.fatherNid,
    childGender: n.childGender,
    birthAt: n.birthAt.toISOString(),
    birthDate: toIctDateString(n.birthAt),
    birthWeightGrams: n.birthWeightGrams,
    placeOfDelivery: { hospitalId: n.hospitalId, hospitalName: hospital.name, hospitalNameKh: hospital.nameKh, villageCode: n.placeOfDeliveryCode },
    parentsResidence: parentsResidenceOf(n),
  };
}
export type NoticeData = ReturnType<typeof noticeData>;

/** Evidence of the exact notice MoI used: sha256 over its fields and version (MoI keeps it with the request). */
export function noticeHash(d: NoticeData): string {
  const { status: _status, ...fields } = d;
  return sha256Hex(JSON.stringify(fields));
}

/** The text a hospital field shows in a correction request (old → new). */
export function fieldText(n: Pick<NotificationForMoi, 'childGender' | 'birthAt' | 'birthWeightGrams' | 'hospitalId'>, field: MohNoticeField): string {
  switch (field) {
    case 'childGender':
      return n.childGender;
    case 'birthAt':
      return n.birthAt.toISOString();
    case 'birthWeightGrams':
      return String(n.birthWeightGrams);
    case 'placeOfDelivery':
      return n.hospitalId;
  }
}

/**
 * The hospital corrects one field of its own notice. Returns the database change (the version goes up, so MoI sees a
 * new notice on its next pull) or an error message for a value that does not fit the field.
 */
export function noticeCorrection(
  field: MohNoticeField,
  value: string,
  version: number,
  now = Date.now(),
): { ok: true; data: Record<string, unknown> } | { ok: false; message: string } {
  const next = { version: version + 1 };
  switch (field) {
    case 'childGender':
      return value === 'M' || value === 'F' ? { ok: true, data: { ...next, childGender: value } } : { ok: false, message: 'Sex is M or F' };
    case 'birthAt': {
      const at = Date.parse(value);
      if (Number.isNaN(at) || at > now) return { ok: false, message: 'The birth time is an ISO date-time, not in the future' };
      return { ok: true, data: { ...next, birthAt: new Date(at) } };
    }
    case 'birthWeightGrams': {
      const g = Number(value);
      return Number.isInteger(g) && g >= 300 && g <= 7000 ? { ok: true, data: { ...next, birthWeightGrams: g } } : { ok: false, message: 'Weight is 300–7000 g' };
    }
    case 'placeOfDelivery':
      return value.trim() ? { ok: true, data: { ...next, hospitalId: value.trim() } } : { ok: false, message: 'A hospital id is required' };
  }
}
