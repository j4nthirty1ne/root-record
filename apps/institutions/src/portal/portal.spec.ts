import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { IdentityAssertionClaims, generateEd25519KeyPair, signJwt } from '@rr/shared';
import { approverRuleFor, checkIdentityAssertion, decideApprover } from './portal.service';

describe('Portal approval rule', () => {
  const subject = (dob: string, hasAccount = false) => ({ rootRecordId: '1155679172', dateOfBirth: dob, guardianNids: ['100000006', '100000007'], hasAccount });
  const father = { nid: '100000007', rootRecordId: null };
  const teen = { nid: '123456789', rootRecordId: '1155679172' };

  it('under 15: a guardian on the record approves; others cannot', () => {
    expect(decideApprover({ nid: '100000006', rootRecordId: null }, subject('2020-10-11'), '2026-11-25')).toEqual({ ok: true, role: 'GUARDIAN' });
    expect(decideApprover({ nid: '100000010', rootRecordId: null }, subject('2020-10-11'), '2026-11-25')).toMatchObject({ error: 'NOT_A_GUARDIAN' });
  });

  it('15+ not signed in to the portal yet (no ID card, so no CamDigiKey): a parent still approves', () => {
    expect(decideApprover(father, subject('2011-11-25'), '2026-11-25')).toEqual({ ok: true, role: 'GUARDIAN' });
    expect(decideApprover({ nid: '100000010', rootRecordId: null }, subject('2011-11-25'), '2026-11-25')).toMatchObject({
      error: 'NOT_A_GUARDIAN',
      message: expect.stringContaining('no portal account yet'),
    });
  });

  it('15+ with their own portal account: only the young person approves, parents are rejected', () => {
    expect(decideApprover(father, subject('2011-11-25', true), '2026-11-25')).toMatchObject({ error: 'SUBJECT_MUST_APPROVE' });
    expect(decideApprover(teen, subject('2011-11-25', true), '2026-11-25')).toEqual({ ok: true, role: 'SUBJECT' });
    // the day before the 15th birthday the parent still decides, account or not
    expect(decideApprover(father, subject('2011-11-26', true), '2026-11-25')).toEqual({ ok: true, role: 'GUARDIAN' });
  });

  it('the rule: GUARDIAN unless 15+ and the subject has an account', () => {
    expect([approverRuleFor(14, true), approverRuleFor(15, false), approverRuleFor(15, true), approverRuleFor(17, true)]).toEqual(['GUARDIAN', 'GUARDIAN', 'SUBJECT', 'SUBJECT']);
  });
});

describe('Sign in with a CamDigiKey identity assertion', () => {
  const cdk = generateEd25519KeyPair();
  const now = Math.floor(Date.now() / 1000);
  const claims: IdentityAssertionClaims = {
    iss: 'CAMDIGIKEY',
    aud: 'PORTAL',
    sub: 'U-100000004',
    nid: '100000004',
    rootRecordId: null,
    nameKh: 'ហេង សុភាព',
    nameLatin: 'HENG SOPHEAP',
    dateOfBirth: '1994-02-03',
    jti: 'a1',
    iat: now,
    exp: now + 120,
  };

  it('accepts an assertion CamDigiKey signed for the portal', () => {
    expect(checkIdentityAssertion(signJwt(claims, cdk.privateKey), cdk.publicKey)).toEqual({ ok: true, claims });
  });

  it('refuses another signer, another audience, a portal-made token, an expired one, or one without an ID number', () => {
    expect(checkIdentityAssertion(signJwt(claims, generateEd25519KeyPair().privateKey), cdk.publicKey)).toEqual({ ok: false, reason: 'BAD_SIGNATURE' });
    expect(checkIdentityAssertion(signJwt({ ...claims, aud: 'MOEYS' }, cdk.privateKey), cdk.publicKey)).toEqual({ ok: false, reason: 'WRONG_AUDIENCE' });
    expect(checkIdentityAssertion(signJwt({ ...claims, iss: 'PORTAL' }, cdk.privateKey), cdk.publicKey)).toEqual({ ok: false, reason: 'WRONG_ISSUER' });
    expect(checkIdentityAssertion(signJwt(claims, cdk.privateKey), cdk.publicKey, now + 121)).toEqual({ ok: false, reason: 'EXPIRED' });
    expect(checkIdentityAssertion(signJwt({ ...claims, nid: '' }, cdk.privateKey), cdk.publicKey)).toEqual({ ok: false, reason: 'BAD_CLAIMS' });
  });
});

describe('The portal stores no personal data', () => {
  const schema = readFileSync(join(__dirname, '../../prisma/portal/schema.prisma'), 'utf8');

  /** Every scalar column of every portal model: [model, field, type]. */
  const columns = [...schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)].flatMap(([, model, body]) =>
    body!
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('//') && !l.startsWith('@@'))
      .map((l) => l.split(/\s+/))
      .map(([field, type]) => [model!, field!, type!] as const),
  );
  /** Words that mean a name, a date of birth, an ID number, a record id, a sex, an address or a health detail. */
  const PERSONAL = /name|dob|birth|nid|idnumber|national|rootrecord|kidc|gender|sex|address|residence|village|phone|email|weight|mother|father|guardian|token|payload|consent/i;
  /** The one allowed exception: the account link keeps the ID number CamDigiKey proved for the subject. */
  const ALLOWED = new Set(['AccountLink.nid']);

  it('finds the portal models', () => {
    expect(new Set(columns.map(([m]) => m))).toEqual(new Set(['AccountLink', 'Session', 'Notification', 'UserSettings', 'UsedAssertion']));
  });

  it('no portal column holds personal data (except the account link’s ID number)', () => {
    const offending = columns.filter(([m, f]) => PERSONAL.test(f) && !ALLOWED.has(`${m}.${f}`)).map(([m, f]) => `${m}.${f}`);
    expect(offending).toEqual([]);
  });

  it('no Json column (which could carry anything)', () => {
    expect(columns.filter(([, , t]) => t.startsWith('Json')).map(([m, f]) => `${m}.${f}`)).toEqual([]);
  });

  it('the check would catch a personal column', () => {
    expect(PERSONAL.test('motherNid') && PERSONAL.test('nameLatin') && PERSONAL.test('dateOfBirth') && PERSONAL.test('rootRecordId')).toBe(true);
  });
});
