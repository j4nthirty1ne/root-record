import { CONSENT_TTL_SECONDS, ConsentClaims, RecordField, generateEd25519KeyPair, signJwt } from '@rr/shared';
import { effectiveFields, filterBody } from './common/field-filter';
import { verifyConsentToken } from './consent/consent-verifier';

const MOEYS_ACL = ['rootRecordId', 'nameKh', 'nameLatin', 'dateOfBirth', 'sex', 'parents'];

describe('field minimisation', () => {
  it('intersects ACL with consent and always keeps rootRecordId', () => {
    expect(effectiveFields(MOEYS_ACL, ['nameKh', 'placeOfBirth', 'parentNids'])).toEqual(['rootRecordId', 'nameKh']);
  });

  it('without consent returns the ACL', () => {
    expect(effectiveFields(MOEYS_ACL)).toEqual(MOEYS_ACL);
  });

  it('filterBody strips unknown keys', () => {
    const record = { rootRecordId: 'x', nameKh: 'ក', parentNids: [{ nid: '1' }], placeOfBirth: {} };
    expect(filterBody(record, ['rootRecordId', 'nameKh'])).toEqual({ rootRecordId: 'x', nameKh: 'ក' });
    expect(filterBody([1, 2], ['0'])).toEqual({});
  });
});

describe('consent verification', () => {
  const keys = generateEd25519KeyPair();
  const now = Math.floor(Date.now() / 1000);
  const claims: ConsentClaims = {
    iss: 'CAMDIGIKEY',
    sub: 'KH-120101-2020-000001',
    aud: 'MOEYS',
    purpose: 'SCHOOL_ENROLLMENT',
    fields: [RecordField.nameKh],
    jti: 'c1',
    iat: now,
    exp: now + CONSENT_TTL_SECONDS,
    approver: { userId: 'u1', role: 'GUARDIAN' },
  };
  const token = signJwt(claims, keys.privateKey);
  const expected = { requesterMember: 'MOEYS', subjectRootRecordId: 'KH-120101-2020-000001' };

  it('accepts a matching token', () => {
    expect(verifyConsentToken(token, keys.publicKey, expected)).toEqual({ ok: true, claims });
  });

  it('rejects another requester, subject, expiry or key', () => {
    expect(verifyConsentToken(token, keys.publicKey, { ...expected, requesterMember: 'GDI' })).toEqual({ ok: false, reason: 'WRONG_REQUESTER' });
    expect(verifyConsentToken(token, keys.publicKey, { ...expected, subjectRootRecordId: 'KH-120101-2020-000002' })).toEqual({
      ok: false,
      reason: 'WRONG_SUBJECT',
    });
    expect(verifyConsentToken(token, keys.publicKey, expected, now + CONSENT_TTL_SECONDS + 1)).toEqual({ ok: false, reason: 'EXPIRED' });
    expect(verifyConsentToken(token, generateEd25519KeyPair().publicKey, expected)).toEqual({ ok: false, reason: 'BAD_SIGNATURE' });
  });
});
