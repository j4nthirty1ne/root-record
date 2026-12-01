import { decideApprover } from './camdigikey.service';

describe('CamDigiKey approval rule', () => {
  const subject = (dob: string) => ({ rootRecordId: 'KH-1', dateOfBirth: dob, guardianNids: ['100000006', '100000007'] });

  it('under 15: a guardian on the record approves; others cannot', () => {
    expect(decideApprover({ nid: '100000006', rootRecordId: null }, subject('2020-10-11'), '2026-11-25')).toEqual({ ok: true, role: 'GUARDIAN' });
    expect(decideApprover({ nid: '100000010', rootRecordId: null }, subject('2020-10-11'), '2026-11-25')).toMatchObject({ error: 'NOT_A_GUARDIAN' });
  });

  it('15+: only the subject approves, parents are rejected', () => {
    expect(decideApprover({ nid: '100000007', rootRecordId: null }, subject('2011-11-25'), '2026-11-25')).toMatchObject({ error: 'SUBJECT_MUST_APPROVE' });
    expect(decideApprover({ nid: null, rootRecordId: 'KH-1' }, subject('2011-11-25'), '2026-11-25')).toEqual({ ok: true, role: 'SUBJECT' });
    // the day before the 15th birthday the parent still decides
    expect(decideApprover({ nid: '100000007', rootRecordId: null }, subject('2011-11-26'), '2026-11-25')).toEqual({ ok: true, role: 'GUARDIAN' });
  });
});
