import { CamdigikeyPrisma } from './camdigikey.service';
import { KYC_ERROR, KycService } from './kyc';

describe('CamDigiKey KYC mock (info-v2.1)', () => {
  const card = {
    idNumber: '100000001',
    lastNameKh: 'សុខ',
    firstNameKh: 'ចន្ទនារី',
    lastNameEn: 'SOK',
    firstNameEn: 'CHANNARY',
    gender: 'F',
    dob: '1995-03-12',
    issuedDate: '2022-04-18',
    expiredDate: '2032-04-18',
  };
  const db = { kycIdentity: { findUnique: async ({ where }: { where: { idNumber: string } }) => (where.idNumber === card.idNumber ? card : null) } };
  const kyc = new KycService(db as unknown as CamdigikeyPrisma);
  const req = { ...card, gender: 'F' as const };

  it('all fields match → error 0, score 100, no incorrect fields', async () => {
    expect(await kyc.check('info-v2.1', { ...req, firstNameEn: 'channary ' })).toEqual({
      error: 0,
      message: 'Success',
      data: { idNumber: '100000001', score: 100, incorrectFields: [] },
    });
  });

  it('mismatches are listed and lower the score', async () => {
    const res = await kyc.check('info-v2.1', { ...req, dob: '1995-03-13', lastNameEn: 'SOKH' });
    expect(res.error).toBe(0);
    expect(res.data).toEqual({ idNumber: '100000001', score: 75, incorrectFields: ['lastNameEn', 'dob'] });
  });

  it('unknown ID number → non-zero error and no data', async () => {
    expect(await kyc.check('ocr-idcard-v2.1', { ...req, idNumber: '999999999' })).toMatchObject({ error: KYC_ERROR.ID_NOT_FOUND, data: null });
  });
});
