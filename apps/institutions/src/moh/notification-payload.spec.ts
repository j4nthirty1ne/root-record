import { BIRTH_SIGNAL_FIELDS } from '@rr/shared';
import { NotificationForMoi, birthSignalOf, noticeCorrection, noticeData, noticeHash } from './notification-payload';

const notice: NotificationForMoi = {
  id: 'n-1',
  reference: 'BN-1A2B3C4D',
  version: 1,
  status: 'RECORDED',
  hospitalId: 'H-PP-001',
  motherNid: '100000001',
  fatherNid: '100000002',
  childGender: 'M',
  // 03:15 in Phnom Penh on 7 December (20:15 UTC the day before)
  birthAt: new Date('2026-12-06T20:15:00.000Z'),
  birthWeightGrams: 3250,
  placeOfDeliveryCode: '12020203', // Calmette, សង្កាត់វត្តភ្នំ
  parentsResidenceProvinceCode: '12',
  parentsResidenceDistrictCode: '1201',
  parentsResidenceCommuneCode: '120101', // សង្កាត់ទន្លេបាសាក់
  parentsResidenceVillageCode: '12010103',
};
const HOSPITAL = { name: 'Calmette Hospital', nameKh: 'មន្ទីរពេទ្យកាល់ម៉ែត' };

describe('MOH → MoI birth signal', () => {
  it('carries only the reference, the residence commune and the birth date (Cambodia time): no names, no ID numbers', () => {
    const signal = birthSignalOf(notice);
    expect(signal).toEqual({ noticeRef: 'BN-1A2B3C4D', residenceCommuneCode: '120101', birthDate: '2026-12-07' });
    expect(Object.keys(signal).sort()).toEqual([...BIRTH_SIGNAL_FIELDS].sort());
    const json = JSON.stringify(signal);
    for (const personal of ['100000001', '100000002', '3250', 'Calmette', 'H-PP-001', '12010103']) expect(json).not.toContain(personal);
  });
});

describe('the notice MoI pulls by reference', () => {
  it('has the hospital data the preview shows read-only (sex, time, weight, place of delivery) and a hash of it', () => {
    const d = noticeData(notice, HOSPITAL);
    expect(d).toMatchObject({ noticeRef: 'BN-1A2B3C4D', version: 1, childGender: 'M', birthDate: '2026-12-07', birthWeightGrams: 3250 });
    expect(d.placeOfDelivery).toEqual({ hospitalId: 'H-PP-001', hospitalName: 'Calmette Hospital', hospitalNameKh: 'មន្ទីរពេទ្យកាល់ម៉ែត', villageCode: '12020203' });
    expect(d.parentsResidence).toEqual({ provinceCode: '12', districtCode: '1201', communeCode: '120101', villageCode: '12010103' });
    expect(noticeHash(d)).toMatch(/^[0-9a-f]{64}$/);
    // The status (claimed, registered) is not part of the evidence: the hash stays the same.
    expect(noticeHash({ ...d, status: 'CLAIMED' })).toBe(noticeHash(d));
  });

  it('a hospital correction raises the version and changes what MoI pulls next (hash included)', () => {
    const fix = noticeCorrection('birthAt', '2026-12-07T06:15:00.000Z', notice.version, Date.parse('2026-12-12T00:00:00Z'));
    expect(fix.ok).toBe(true);
    if (!fix.ok) return;
    expect(fix.data).toEqual({ version: 2, birthAt: new Date('2026-12-07T06:15:00.000Z') });
    const before = noticeData(notice, HOSPITAL);
    const after = noticeData({ ...notice, ...(fix.data as Partial<NotificationForMoi>) }, HOSPITAL);
    expect(after.birthAt).toBe('2026-12-07T06:15:00.000Z');
    expect(after.version).toBe(2);
    expect(noticeHash(after)).not.toBe(noticeHash(before));
  });

  it('refuses a correction that does not fit the field', () => {
    expect(noticeCorrection('childGender', 'X', 1).ok).toBe(false);
    expect(noticeCorrection('birthWeightGrams', '90', 1).ok).toBe(false);
    expect(noticeCorrection('birthAt', '2999-01-01T00:00:00Z', 1).ok).toBe(false);
    expect(noticeCorrection('childGender', 'F', 3)).toEqual({ ok: true, data: { version: 4, childGender: 'F' } });
  });
});
