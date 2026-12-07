import { createDraftBody, NotificationForMoi } from './notification-payload';

const notice: NotificationForMoi = {
  id: 'n-1',
  hospitalId: 'H-PP-001',
  motherNid: '100000001',
  fatherNid: null,
  childGender: 'M',
  birthAt: new Date('2026-12-07T01:30:00.000Z'),
  placeOfDeliveryCode: '12020203', // Calmette, សង្កាត់វត្តភ្នំ
  parentsResidenceProvinceCode: '12',
  parentsResidenceDistrictCode: '1201',
  parentsResidenceCommuneCode: '120101', // សង្កាត់ទន្លេបាសាក់
  parentsResidenceVillageCode: '12010103',
  proposedLastNameKh: 'កែវ',
  proposedFirstNameKh: 'សុវណ្ណ',
  proposedLastNameEn: 'KEO',
  proposedFirstNameEn: 'SOVANN',
};

describe('MOH → MOI birth notice payload', () => {
  it("carries the parents' residence (admin codes) and the place of delivery (hospital id + village code)", () => {
    const body = createDraftBody(notice);
    expect(body.parentsResidence).toEqual({ provinceCode: '12', districtCode: '1201', communeCode: '120101', villageCode: '12010103' });
    expect(body.placeOfDelivery).toEqual({ hospitalId: 'H-PP-001', villageCode: '12020203' });
    expect(body).not.toHaveProperty('fatherIdNumber');
  });

  it('never sends clinical data or the hospital name, and has no ambiguous "place" field', () => {
    const body = createDraftBody({ ...notice, birthWeightGrams: 3250, hospitalName: 'Calmette Hospital' } as NotificationForMoi);
    const json = JSON.stringify(body);
    expect(json).not.toContain('3250');
    expect(json).not.toContain('Calmette');
    expect(Object.keys(body)).not.toEqual(expect.arrayContaining(['placeCode', 'placeOfBirth', 'birthWeightGrams']));
  });
});
