import {
  H,
  canonicalRequest,
  canonicalResponse,
  formatClientId,
  requireEnv,
  signEd25519,
  verifyEd25519,
} from '@rr/shared';
import request from 'supertest';
import { NID, scenarios } from '../../apps/institutions/prisma/fixtures';
import { waitFor } from '../../scripts/lib/http';
import { GW, INST } from './env';

const S = scenarios();
const route = (member: string, subsystem: string, service: string, p = '') => `/r1/CAMBODIA/GOV/${member}/${subsystem}/${service}${p ? `/${p}` : ''}`;
const RECORD = (id: string) => route('MOI', 'CIVIL_REGISTRY', 'getRecord', id);
const as = (member: string, subsystem: string) => ({
  [H.client]: formatClientId(member, subsystem),
  authorization: `Bearer ${requireEnv(`MEMBER_KEY_${member}`)}`,
});
const MOEYS = as('MOEYS', 'SIS');

const SUBSYS: Record<string, string> = { MOEYS: 'SIS', GDI: 'ID_REGISTRY', PASSPORT: 'PASSPORT_REGISTRY' };

/** Institution asks (via gateway) → family member approves in CamDigiKey → institution collects the token. */
async function consent(member: string, purpose: string, fields: string[], subject: string, approver: { nid?: string; rootRecordId?: string }) {
  const cr = await request(GW)
    .post(route('CAMDIGIKEY', 'CONSENT', 'createConsentRequest'))
    .set(as(member, SUBSYS[member]!))
    .send({ purpose, fields, subjectRootRecordId: subject })
    .expect(201);
  const login = await request(INST).post('/camdigikey/login').send(approver).expect(200);
  const res = await request(INST).post(`/camdigikey/consent-requests/${cr.body.id}/approve`).set('authorization', `Bearer ${login.body.sessionToken}`);
  if (res.status !== 200) return { status: res.status, body: res.body };
  const tok = await request(GW).get(route('CAMDIGIKEY', 'CONSENT', 'getConsentToken', cr.body.id)).set(as(member, SUBSYS[member]!)).expect(200);
  return { status: res.status, body: { ...res.body, consentToken: tok.body.consentToken as string } };
}

describe('isolation', () => {
  it('school cannot call MOI records directly (no gateway signature)', async () => {
    const res = await request(INST).get(`/moi/records/${S.C.rootRecordId}`).set(MOEYS);
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('GATEWAY_SIGNATURE_REQUIRED');
  });

  it('forged gateway signature is rejected', async () => {
    const path = `/moi/records/${S.C.rootRecordId}`;
    const ts = new Date().toISOString();
    const forgedKey = requireEnv('CAMDIGIKEY_PRIVATE_KEY'); // any key that is not the gateway's
    const sig = signEd25519(forgedKey, canonicalRequest({ method: 'GET', path, requestId: 'x', timestamp: ts, client: 'CAMBODIA/GOV/MOEYS/SIS', body: '' }));
    const res = await request(INST)
      .get(path)
      .set({ [H.client]: 'CAMBODIA/GOV/MOEYS/SIS', [H.requestId]: 'x', [H.timestamp]: ts, [H.gatewaySignature]: sig });
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('GATEWAY_SIGNATURE_INVALID');
  });

  it('school is not in the ACL for getGuardians; bad member key is refused', async () => {
    const denied = await request(GW).get(route('MOI', 'CIVIL_REGISTRY', 'getGuardians', S.C.rootRecordId)).set(MOEYS);
    expect(denied.status).toBe(403);
    expect(denied.body.error).toBe('ACCESS_DENIED');
    const unauth = await request(GW).get(RECORD(S.C.rootRecordId)).set({ ...MOEYS, authorization: 'Bearer nope' });
    expect(unauth.status).toBe(401);
  });

  it('gateway responses are signed with request id + timestamp', async () => {
    const res = await request(GW).get(RECORD(S.C.rootRecordId)).set(MOEYS);
    const ok = verifyEd25519(
      requireEnv('GATEWAY_PUBLIC_KEY'),
      canonicalResponse({ requestId: res.headers[H.requestId], timestamp: res.headers[H.timestamp], status: res.status, body: res.text }),
      res.headers[H.responseSignature],
    );
    expect(ok).toBe(true);
  });
});

describe('consent', () => {
  it('personal data requires a consent token', async () => {
    const res = await request(GW).get(RECORD(S.C.rootRecordId)).set(MOEYS);
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('CONSENT_REQUIRED');
  });

  it('non-parent cannot approve for a child under 15', async () => {
    const res = await consent('MOEYS', 'SCHOOL_ENROLLMENT', ['nameKh'], S.C.rootRecordId, { nid: NID.STRANGER });
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('NOT_A_GUARDIAN');
  });

  it('a parent cannot approve for a 15+ teen; the teen can', async () => {
    const parent = await consent('GDI', 'NATIONAL_ID_APPLICATION', ['nameKh'], S.D.rootRecordId, { nid: NID.D_MOTHER });
    expect(parent.status).toBe(403);
    expect(parent.body.error).toBe('SUBJECT_MUST_APPROVE');
    const teen = await consent('GDI', 'NATIONAL_ID_APPLICATION', ['nameKh'], S.D.rootRecordId, { rootRecordId: S.D.rootRecordId });
    expect(teen.status).toBe(200);
    expect(teen.body.approverRole).toBe('SUBJECT');
  });

  it('the approving phone never receives the token; the requester collects it once', async () => {
    const cr = await request(GW)
      .post(route('CAMDIGIKEY', 'CONSENT', 'createConsentRequest'))
      .set(MOEYS)
      .send({ purpose: 'SCHOOL_ENROLLMENT', fields: ['nameKh'], subjectRootRecordId: S.C.rootRecordId })
      .expect(201);
    const login = await request(INST).post('/camdigikey/login').send({ nid: NID.C_MOTHER }).expect(200);
    const ok = await request(INST).post(`/camdigikey/consent-requests/${cr.body.id}/approve`).set('authorization', `Bearer ${login.body.sessionToken}`).expect(200);
    expect(ok.body.consentToken).toBeUndefined();
    const other = await request(GW).get(route('CAMDIGIKEY', 'CONSENT', 'getConsentToken', cr.body.id)).set(as('GDI', 'ID_REGISTRY'));
    expect(other.status).toBe(404);
    await request(GW).get(route('CAMDIGIKEY', 'CONSENT', 'getConsentToken', cr.body.id)).set(MOEYS).expect(200);
    await request(GW).get(route('CAMDIGIKEY', 'CONSENT', 'getConsentToken', cr.body.id)).set(MOEYS).expect(410);
  });

  it('a token for one requester/subject cannot be reused by another', async () => {
    const t = (await consent('MOEYS', 'SCHOOL_ENROLLMENT', ['nameKh'], S.C.rootRecordId, { nid: NID.C_FATHER })).body.consentToken;
    const otherSubject = await request(GW).get(RECORD(S.E.rootRecordId)).set({ ...MOEYS, [H.consent]: t });
    expect(otherSubject.body.message).toContain('WRONG_SUBJECT');
    const otherRequester = await request(GW).get(RECORD(S.C.rootRecordId)).set({ ...as('GDI', 'ID_REGISTRY'), [H.consent]: t });
    expect(otherRequester.body.message).toContain('WRONG_REQUESTER');
  });
});

describe('field minimisation', () => {
  it('returns ACL ∩ consent only', async () => {
    const t = (await consent('MOEYS', 'SCHOOL_ENROLLMENT', ['nameKh', 'dateOfBirth', 'parentNids', 'placeOfBirth'], S.C.rootRecordId, { nid: NID.C_MOTHER })).body
      .consentToken;
    const res = await request(GW).get(RECORD(S.C.rootRecordId)).set({ ...MOEYS, [H.consent]: t }).expect(200);
    expect(Object.keys(res.body).sort()).toEqual(['dateOfBirth', 'nameKh', 'rootRecordId']);
  });

  it('enrolment stores only what was released', async () => {
    const t = (
      await consent('MOEYS', 'SCHOOL_ENROLLMENT', ['nameKh', 'nameLatin', 'dateOfBirth', 'sex', 'parents', 'parentNids'], S.C.rootRecordId, { nid: NID.C_MOTHER })
    ).body.consentToken;
    const res = await request(INST).post('/moeys/enrollments').send({ schoolId: 'S-PP-001', rootRecordId: S.C.rootRecordId, consentToken: t }).expect(201);
    expect(res.body.fieldsReceived.sort()).toEqual(['dateOfBirth', 'nameKh', 'nameLatin', 'parents', 'rootRecordId', 'sex']);
  });

  it('passport receives nothing for an under-18 subject', async () => {
    const t = (await consent('PASSPORT', 'PASSPORT_APPLICATION', ['nameKh', 'dateOfBirth'], S.D.rootRecordId, { rootRecordId: S.D.rootRecordId })).body.consentToken;
    const res = await request(GW).get(RECORD(S.D.rootRecordId)).set({ ...as('PASSPORT', 'PASSPORT_REGISTRY'), [H.consent]: t });
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('SUBJECT_TOO_YOUNG');
    expect(res.body.nameKh).toBeUndefined();
  });
});

describe('corrections', () => {
  it('propagate to every holder (school + GDI) and keep history', async () => {
    const fields = ['nameKh', 'nameLatin', 'dateOfBirth', 'sex', 'parents'];
    const t1 = (await consent('MOEYS', 'SCHOOL_ENROLLMENT', fields, S.E.rootRecordId, { rootRecordId: S.E.rootRecordId })).body.consentToken;
    await request(INST).post('/moeys/enrollments').send({ schoolId: 'S-PP-002', rootRecordId: S.E.rootRecordId, consentToken: t1 }).expect(201);
    const t2 = (await consent('GDI', 'NATIONAL_ID_APPLICATION', fields, S.E.rootRecordId, { rootRecordId: S.E.rootRecordId })).body.consentToken;
    await request(INST).post('/gdi/id-applications').send({ rootRecordId: S.E.rootRecordId, consentToken: t2 }).expect(201);

    const corr = await request(INST)
      .post(`/moi/records/${S.E.rootRecordId}/corrections`)
      .send({ type: 'NAME_LATIN_SPELLING', changes: { nameLatin: 'TEP CHANMONY' }, reason: 'typo', requestedBy: 'clerk' })
      .expect(201);
    expect(corr.body.changedFields).toEqual(['nameLatin']);

    const synced = await waitFor(async () => {
      const [s, g] = await Promise.all([
        request(INST).get(`/moeys/students?rootRecordId=${S.E.rootRecordId}`),
        request(INST).get(`/gdi/id-applications?rootRecordId=${S.E.rootRecordId}`),
      ]);
      return s.body[0]?.nameLatin === 'TEP CHANMONY' && g.body[0]?.prefilled.nameLatin === 'TEP CHANMONY' ? { s: s.body[0], g: g.body[0] } : null;
    });
    expect(synced).not.toBeNull();
    expect(synced!.s.changes).toEqual([expect.objectContaining({ field: 'nameLatin', oldValue: 'TEP CHANMONEY', newValue: 'TEP CHANMONY' })]);

    const hist = await request(INST).get(`/moi/records/${S.E.rootRecordId}/corrections`).expect(200);
    expect(hist.body.revisions[0]).toMatchObject({ version: 2, correctionType: 'NAME_LATIN_SPELLING' });
  });

  it('a completely different name requires a court order', async () => {
    for (const body of [
      { type: 'NAME_LATIN_SPELLING', changes: { nameLatin: 'SAO VICHEKA' } },
      { type: 'NAME_CHANGE', changes: { nameLatin: 'SAO VICHEKA' } },
    ]) {
      const res = await request(INST).post(`/moi/records/${S.C.rootRecordId}/corrections`).send({ ...body, reason: 'x', requestedBy: 'clerk' });
      expect(res.status).toBe(422);
      expect(res.body.error).toBe('COURT_ORDER_REQUIRED');
    }
  });
});

describe('birth registration + QR', () => {
  it('hospital → draft → parent confirm → QR verify (minimal answer)', async () => {
    const n = await request(INST)
      .post('/moh/notifications')
      .send({ ...S.births.A, birthDatetime: new Date(Date.now() - 60_000).toISOString() })
      .expect(201);
    expect(n.body.moiDraft.issues).toEqual([]);
    const regId = n.body.moiDraft.registrationId;
    // A browser cannot confirm directly at MOI: only CamDigiKey (via the gateway) may.
    const direct = await request(INST).post(`/moi/registrations/${regId}/parent-confirm`).send({ confirmedByNid: NID.A_FATHER });
    expect(direct.status).toBe(403);
    await request(INST).post(`/moi/registrations/${regId}/send-to-parents`).expect(200);
    const login = await request(INST).post('/camdigikey/login').send({ nid: NID.A_FATHER }).expect(200);
    const auth = { authorization: `Bearer ${login.body.sessionToken}` };
    const arrived = await waitFor(async () => {
      const inbox = await request(INST).get('/camdigikey/me/inbox').set(auth);
      return inbox.body.registrations?.some((r: { registrationId: string }) => r.registrationId === regId);
    });
    expect(arrived).toBe(true);
    const c = await request(INST).post(`/camdigikey/me/registrations/${regId}/confirm`).set(auth).expect(200);
    expect(c.body.rootRecordId).toMatch(/^KH-120101-\d{4}-\d{6}$/);
    const v = await request(INST).get(`/moi/verify/${c.body.qrToken}`).expect(200);
    expect(Object.keys(v.body).sort()).toEqual(['document', 'issueDate', 'issuingCommune', 'valid']);
    expect(v.body.valid).toBe(true);
    const bad = await request(INST).get(`/moi/verify/${c.body.qrToken.slice(0, -2)}xx`).expect(200);
    expect(bad.body.valid).toBe(false);
  });

  it('validation blocks an inconsistent clerk edit without saving', async () => {
    const n = await request(INST)
      .post('/moh/notifications')
      .send({ ...S.births.B, birthDatetime: new Date(Date.now() - 60_000).toISOString() })
      .expect(201);
    const id = n.body.moiDraft.registrationId;
    const bad = await request(INST).patch(`/moi/registrations/${id}`).send({ sex: 'M', nameLatin: 'KHAN SOPHEA' });
    expect(bad.status).toBe(422);
    expect(bad.body.details.issues.map((i: { code: string }) => i.code)).toEqual(expect.arrayContaining(['SEX_MISMATCH_HOSPITAL', 'NAME_ROMANISATION_MISMATCH']));
    const after = await request(INST).get(`/moi/registrations/${id}`).expect(200);
    expect(after.body.fields).toMatchObject({ sex: 'F', nameLatin: 'CHAN SOPHEA' });
  });
});

describe('audit', () => {
  it('records every access for the family view', async () => {
    const res = await request(GW).get(`/audit?subject=${S.C.rootRecordId}`).expect(200);
    const statuses = res.body.map((r: { status: string; detail: string | null }) => `${r.status}:${r.detail ?? ''}`);
    expect(statuses).toEqual(expect.arrayContaining(['DENIED:CONSENT_REQUIRED', 'OK:']));
    expect(res.body.every((r: { requestId: string }) => !!r.requestId)).toBe(true);
  });
});
