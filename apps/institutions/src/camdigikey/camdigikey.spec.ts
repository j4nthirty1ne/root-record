import { approverRuleFor, decideApprover } from './camdigikey.service';
import { CamdigikeyPrisma } from './camdigikey.service';
import { KYC_ERROR, KycService } from './kyc';

describe('CamDigiKey approval rule', () => {
  const subject = (dob: string, hasAccount = false) => ({ rootRecordId: '1155679172', dateOfBirth: dob, guardianNids: ['100000006', '100000007'], hasAccount });
  const father = { nid: '100000007', rootRecordId: null };
  const teen = { nid: '123456789', rootRecordId: '1155679172' };

  it('under 15: a guardian on the record approves; others cannot', () => {
    expect(decideApprover({ nid: '100000006', rootRecordId: null }, subject('2020-10-11'), '2026-11-25')).toEqual({ ok: true, role: 'GUARDIAN' });
    expect(decideApprover({ nid: '100000010', rootRecordId: null }, subject('2020-10-11'), '2026-11-25')).toMatchObject({ error: 'NOT_A_GUARDIAN' });
  });

  it('15+ without an ID card (so no CamDigiKey account): a parent still approves', () => {
    expect(decideApprover(father, subject('2011-11-25'), '2026-11-25')).toEqual({ ok: true, role: 'GUARDIAN' });
    expect(decideApprover({ nid: '100000010', rootRecordId: null }, subject('2011-11-25'), '2026-11-25')).toMatchObject({
      error: 'NOT_A_GUARDIAN',
      message: expect.stringContaining('no CamDigiKey account yet'),
    });
  });

  it('15+ with their own account: only the young person approves, parents are rejected', () => {
    expect(decideApprover(father, subject('2011-11-25', true), '2026-11-25')).toMatchObject({ error: 'SUBJECT_MUST_APPROVE' });
    expect(decideApprover(teen, subject('2011-11-25', true), '2026-11-25')).toEqual({ ok: true, role: 'SUBJECT' });
    // the day before the 15th birthday the parent still decides, account or not
    expect(decideApprover(father, subject('2011-11-26', true), '2026-11-25')).toEqual({ ok: true, role: 'GUARDIAN' });
  });

  it('the rule: GUARDIAN unless 15+ and the subject has an account', () => {
    expect([approverRuleFor(14, true), approverRuleFor(15, false), approverRuleFor(15, true), approverRuleFor(17, true)]).toEqual(['GUARDIAN', 'GUARDIAN', 'SUBJECT', 'SUBJECT']);
  });
});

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
