import { CONSENT_TTL_SECONDS, ConsentClaims, RecordField, generateEd25519KeyPair, signJwt } from '@rr/shared';
import { GENESIS_HASH, bodyFieldPaths, chainHash, verifyChain, type ChainRow, type ChainedEntry } from './audit/hash-chain';
import { effectiveFields, filterBody } from './common/field-filter';
import { verifyConsentToken } from './consent/consent-verifier';

const MOEYS_ACL = ['kidc', 'lastNameKh', 'firstNameKh', 'lastNameEn', 'firstNameEn', 'dob', 'gender', 'mother.lastNameKh', 'mother.firstNameKh', 'father.lastNameKh'];

describe('field minimisation', () => {
  it('intersects ACL with consent and always keeps kidc', () => {
    expect(effectiveFields(MOEYS_ACL, ['lastNameKh', 'placeOfBirth', 'residenceAtBirth'])).toEqual(['kidc', 'lastNameKh']);
  });

  it('a whole parent in the consent is narrowed to the parent paths the ACL allows', () => {
    expect(effectiveFields(MOEYS_ACL, ['mother'])).toEqual(['kidc', 'mother.lastNameKh', 'mother.firstNameKh']);
    expect(effectiveFields(['kidc', 'mother'], ['mother.dob', 'father.dob'])).toEqual(['kidc', 'mother.dob']);
  });

  it('without consent returns the ACL', () => {
    expect(effectiveFields(MOEYS_ACL)).toEqual(MOEYS_ACL);
  });

  it('filterBody keeps allowed fields and parent paths only', () => {
    const parent = { lastNameKh: 'សុខ', firstNameKh: 'ចន្ទនារី', dob: '1995-03-12', idNumber: '100000001' };
    const record = { kidc: '1760895687', lastNameKh: 'ក', placeOfBirth: {}, mother: parent, father: null };
    expect(filterBody(record, ['kidc', 'lastNameKh', 'mother.lastNameKh', 'mother.firstNameKh', 'father.lastNameKh'])).toEqual({
      kidc: '1760895687',
      lastNameKh: 'ក',
      mother: { lastNameKh: 'សុខ', firstNameKh: 'ចន្ទនារី' },
      father: null,
    });
    expect(filterBody([1, 2], ['0'])).toEqual({});
  });
});

describe('consent verification', () => {
  const keys = generateEd25519KeyPair();
  const now = Math.floor(Date.now() / 1000);
  const claims: ConsentClaims = {
    iss: 'PORTAL',
    sub: '1760895687',
    aud: 'MOEYS',
    purpose: 'SCHOOL_ENROLLMENT',
    fields: [RecordField.lastNameKh, 'mother.lastNameKh'],
    jti: 'c1',
    iat: now,
    exp: now + CONSENT_TTL_SECONDS,
    approver: { userId: 'u1', role: 'GUARDIAN' },
  };
  const token = signJwt(claims, keys.privateKey);
  const expected = { requesterMember: 'MOEYS', subjectRootRecordId: '1760895687' };

  it('accepts a matching token', () => {
    expect(verifyConsentToken(token, keys.publicKey, expected)).toEqual({ ok: true, claims });
  });

  it('rejects another requester, subject, expiry or key', () => {
    expect(verifyConsentToken(token, keys.publicKey, { ...expected, requesterMember: 'GDI' })).toEqual({ ok: false, reason: 'WRONG_REQUESTER' });
    expect(verifyConsentToken(token, keys.publicKey, { ...expected, subjectRootRecordId: '1155679172' })).toEqual({
      ok: false,
      reason: 'WRONG_SUBJECT',
    });
    expect(verifyConsentToken(token, keys.publicKey, expected, now + CONSENT_TTL_SECONDS + 1)).toEqual({ ok: false, reason: 'EXPIRED' });
    expect(verifyConsentToken(token, generateEd25519KeyPair().publicKey, expected)).toEqual({ ok: false, reason: 'BAD_SIGNATURE' });
  });

  it('accepts only the citizen portal as issuer (CamDigiKey is identity only)', () => {
    const fromCdk = signJwt({ ...claims, iss: 'CAMDIGIKEY' }, keys.privateKey);
    expect(verifyConsentToken(fromCdk, keys.publicKey, expected)).toEqual({ ok: false, reason: 'WRONG_ISSUER' });
  });

  it('is bound to its purpose: only a purpose the ACL accepts for this service', () => {
    expect(verifyConsentToken(token, keys.publicKey, { ...expected, purposes: ['SCHOOL_ENROLLMENT'] })).toEqual({ ok: true, claims });
    expect(verifyConsentToken(token, keys.publicKey, { ...expected, purposes: ['NATIONAL_ID_APPLICATION'] })).toEqual({ ok: false, reason: 'WRONG_PURPOSE' });
  });
});

describe('audit hash chain', () => {
  const entry = (n: number): ChainedEntry => ({
    requestId: `r${n}`,
    client: 'CAMBODIA/GOV/MOEYS/SIS',
    service: 'MOI/CIVIL_REGISTRY/getRecord',
    subjectRootRecordId: '1760895687',
    fieldsReturned: ['kidc', 'lastNameKh'],
    fieldsRequested: ['lastNameKh'],
    fieldsStripped: ['mother.idNumber'],
    fieldsSent: [],
    consentId: 'c1',
    purpose: 'SCHOOL_ENROLLMENT',
    status: 'OK',
    httpStatus: 200,
    detail: null,
    kind: 'REQUEST',
    providerMember: 'MOI',
    responseTimestamp: '2026-12-07T03:00:00.000Z',
    responseSignature: 'sig',
    requestSignature: 'fwd',
    createdAt: new Date(Date.UTC(2026, 11, 7, 3, 0, n)),
  });
  const build = (n: number): ChainRow[] => {
    const rows: ChainRow[] = [];
    let prev = GENESIS_HASH;
    for (let i = 1; i <= n; i++) {
      const e = entry(i);
      const hash = chainHash(prev, e);
      rows.push({ ...e, seq: i, prevHash: prev, hash });
      prev = hash;
    }
    return rows;
  };

  it('links every entry to the one before it', () => {
    const rows = build(3);
    expect(rows[1]!.prevHash).toBe(rows[0]!.hash);
    expect(verifyChain(rows)).toEqual({ entries: 3, intact: true, brokenAtSeq: null, headSeq: 3, headHash: rows[2]!.hash });
  });

  it('detects an edited, removed or re-ordered entry', () => {
    const edited = build(3);
    edited[1] = { ...edited[1]!, fieldsReturned: ['kidc', 'lastNameKh', 'mother.idNumber'] };
    expect(verifyChain(edited)).toMatchObject({ intact: false, brokenAtSeq: 2 });
    const removed = build(3).filter((r) => r.seq !== 2);
    expect(verifyChain(removed)).toMatchObject({ intact: false, brokenAtSeq: 3 });
    const swapped = build(3);
    expect(verifyChain([swapped[1]!, swapped[0]!, swapped[2]!])).toMatchObject({ intact: false, brokenAtSeq: 2 });
  });

  it('skips entries written before the chain existed', () => {
    const legacy: ChainRow = { ...entry(0), seq: 0, prevHash: null, hash: null };
    expect(verifyChain([legacy, ...build(2)])).toMatchObject({ entries: 2, intact: true });
  });

  it('lists the field names of a body, never its values', () => {
    expect(bodyFieldPaths({ notificationId: 'n1', gender: 'M', parentsResidence: { communeCode: '120101', villageCode: '12010103' }, fatherIdNumber: null })).toEqual([
      'notificationId',
      'gender',
      'parentsResidence.communeCode',
      'parentsResidence.villageCode',
      'fatherIdNumber',
    ]);
    expect(bodyFieldPaths('x')).toEqual([]);
  });
});
