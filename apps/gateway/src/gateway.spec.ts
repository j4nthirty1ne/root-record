import { CONSENT_TTL_SECONDS, ConsentClaims, RecordField, generateEd25519KeyPair, signJwt } from '@rr/shared';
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
    iss: 'CAMDIGIKEY',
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
});
