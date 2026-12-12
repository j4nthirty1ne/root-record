import {
  CAMDIGIKEY_KYC,
  H,
  PARENT_NAME_PATHS,
  canonicalRequest,
  canonicalResponse,
  formatClientId,
  isValidKidc,
  nationalIdExpiry,
  nationalIdMrz,
  requireEnv,
  signEd25519,
  signJwt,
  todayIct,
  verifyEd25519,
} from '@rr/shared';
import request from 'supertest';
import { CITIZENS, FIRST_CARD_D, HOSPITALS, NID, VILLAGES, scenarios } from '../../apps/institutions/prisma/fixtures';
import { waitFor } from '../../scripts/lib/http';
import { GW, INST, isFuture } from './env';

const S = scenarios();
/** Calmette: the hospital is in សង្កាត់វត្តភ្នំ (Wat Phnom); family A and C live in សង្កាត់ទន្លេបាសាក់ (Tonle Basak). */
const CALMETTE = HOSPITALS.find((h) => h.id === 'H-PP-001')!;
const WAT_PHNOM = '120202';
const TONLE_BASAK = '120101';
const route = (member: string, subsystem: string, service: string, p = '') => `/r1/CAMBODIA/GOV/${member}/${subsystem}/${service}${p ? `/${p}` : ''}`;
const RECORD = (id: string) => route('MOI', 'CIVIL_REGISTRY', 'getRecord', id);
const as = (member: string, subsystem: string) => ({
  [H.client]: formatClientId(member, subsystem),
  authorization: `Bearer ${requireEnv(`MEMBER_KEY_${member}`)}`,
});
const MOEYS = as('MOEYS', 'SIS');
const POLICE = (service: string, p = '') => route('COMMUNE_POLICE', 'HOUSEHOLD_REGISTRY', service, p);
/** Family book: a prototype outside the MVP. Its tests run only in `pnpm test:future` (servers with FEATURE_FAMILY_BOOK=true). */
const FUTURE = isFuture();
const describeFuture = FUTURE ? describe : describe.skip;
const describeMvp = FUTURE ? describe.skip : describe;

/** A CamDigiKey session on the phone (identity only: register, digital ID card, Login with CamDigiKey). */
const cdkLogin = async (nid: string) => ({ authorization: `Bearer ${(await request(INST).post('/camdigikey/login').send({ nid }).expect(200)).body.sessionToken}` });

/** Sign in to the citizen portal with CamDigiKey: CamDigiKey's identity assertion → the portal's own session. */
async function portalLogin(nid: string) {
  const assertion = (await request(INST).post('/camdigikey/me/identity-assertion').set(await cdkLogin(nid)).expect(200)).body.identityAssertion as string;
  const session = await request(INST).post('/portal/sessions').send({ assertion }).expect(201);
  return { authorization: `Bearer ${session.body.sessionToken}` };
}

/**
 * The hospital saves the notice (it stays at MoH); a parent asks in the citizen portal (portal → CamDX → MOI,
 * which pulls the notice from MoH). Returns the MoH notice, the commune's draft and the requester's session.
 */
async function noticeAndRequest(notice: Record<string, unknown>, requesterNid: string) {
  const n = await request(INST)
    .post('/moh/notifications')
    .send({ birthDatetime: new Date(Date.now() - 60_000).toISOString(), ...notice })
    .expect(201);
  const auth = await portalLogin(requesterNid);
  const asked = await request(INST).post('/portal/me/birth-requests').set(auth).expect(200);
  const req = asked.body.requests.find((r: { notificationRef: string }) => r.notificationRef === n.body.notification.id);
  expect(req).toBeDefined();
  const draft = (await request(INST).get(`/moi/registrations/${req.registrationId}`).expect(200)).body;
  return { notice: n.body, regId: req.registrationId as string, draft, req, auth };
}

/** Hospital notice → portal request → send to parents → a parent confirms in the portal; returns the portal's confirm answer. */
async function registerBirth(notice: Record<string, unknown>, parentNid: string) {
  const { regId, auth } = await noticeAndRequest(notice, parentNid);
  await request(INST).post(`/moi/registrations/${regId}/send-to-parents`).expect(200);
  await waitFor(async () => (await request(INST).get('/portal/me/inbox').set(auth)).body.registrations?.some((r: { registrationId: string }) => r.registrationId === regId));
  return (await request(INST).post(`/portal/me/registrations/${regId}/confirm`).set(auth).expect(200)).body;
}

/** A baby girl for family E (parents live in Wat Phnom; their family book is FB-120202-0064 when the feature is on). */
const BIRTH_E = {
  hospitalId: CALMETTE.id,
  motherNid: NID.E_MOTHER,
  fatherNid: NID.E_FATHER,
  childGender: 'F',
  parentsResidence: { provinceCode: '12', districtCode: '1202', communeCode: WAT_PHNOM, villageCode: VILLAGES[WAT_PHNOM] },
  birthWeightGrams: 3050,
  proposedLastNameKh: 'ទេព',
  proposedFirstNameKh: 'វិច្ឆិកា',
  proposedLastNameEn: 'TEP',
  proposedFirstNameEn: 'VICHHEKA',
};

const SUBSYS: Record<string, string> = { MOEYS: 'SIS', GDI: 'ID_REGISTRY', PASSPORT: 'PASSPORT_REGISTRY' };

/** Ask for consent as an institution (via the gateway), approve in the citizen portal as `approver` (by national ID number), collect the token. */
async function consent(member: string, purpose: string, fields: string[], subject: string, approver: { nid: string }) {
  const cr = await request(GW)
    .post(route('PORTAL', 'CITIZEN_SERVICES', 'createConsentRequest'))
    .set(as(member, SUBSYS[member]!))
    .send({ purpose, fields, subjectRootRecordId: subject })
    .expect(201);
  const res = await request(INST).post(`/portal/consent-requests/${cr.body.id}/approve`).set(await portalLogin(approver.nid));
  if (res.status !== 200) return { status: res.status, body: res.body };
  const tok = await request(GW).get(route('PORTAL', 'CITIZEN_SERVICES', 'getConsentToken', cr.body.id)).set(as(member, SUBSYS[member]!)).expect(200);
  return { status: res.status, body: { ...res.body, consentToken: tok.body.consentToken as string, consentRequestId: cr.body.id as string } };
}

/** A citizen portal session for a citizen (by national ID number), signed in with CamDigiKey. */
const phone = portalLogin;

type AuditRow = { client: string; service: string; status: string; providerMember: string | null; fieldsReturned: string[]; fieldsSent: string[] };

describe('isolation', () => {
  it('school cannot call MOI records directly (no gateway signature)', async () => {
    const res = await request(INST).get(`/moi/records/${S.C.kidc}`).set(MOEYS);
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('GATEWAY_SIGNATURE_REQUIRED');
  });

  it('forged gateway signature is rejected', async () => {
    const path = `/moi/records/${S.C.kidc}`;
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
    const denied = await request(GW).get(route('MOI', 'CIVIL_REGISTRY', 'getGuardians', S.C.kidc)).set(MOEYS);
    expect(denied.status).toBe(403);
    expect(denied.body.error).toBe('ACCESS_DENIED');
    const unauth = await request(GW).get(RECORD(S.C.kidc)).set({ ...MOEYS, authorization: 'Bearer nope' });
    expect(unauth.status).toBe(401);
  });

  it('gateway refuses a subject that is not a valid KIDC (old format, wrong check digit)', async () => {
    for (const bad of ['KH-120101-2020-000001', S.C.kidc.slice(0, 9) + ((Number(S.C.kidc[9]) + 1) % 10)]) {
      const res = await request(GW).get(RECORD(bad)).set(MOEYS);
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('INVALID_SUBJECT');
    }
  });

  it('gateway responses are signed with request id + timestamp', async () => {
    const res = await request(GW).get(RECORD(S.C.kidc)).set(MOEYS);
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
    const res = await request(GW).get(RECORD(S.C.kidc)).set(MOEYS);
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('CONSENT_REQUIRED');
  });

  it('a token is bound to its purpose: one given for another purpose is refused', async () => {
    const t = (await consent('MOEYS', 'MARKETING', ['lastNameKh'], S.C.kidc, { nid: NID.C_MOTHER })).body.consentToken;
    const res = await request(GW).get(RECORD(S.C.kidc)).set({ ...MOEYS, [H.consent]: t });
    expect([res.status, res.body.error]).toEqual([403, 'CONSENT_INVALID']);
    expect(res.body.message).toContain('WRONG_PURPOSE');
    const acl = (await request(GW).get('/registry').expect(200)).body.acl as { client: string; service: string; purposes: string[] }[];
    expect(acl.find((a) => a.client.includes('/MOEYS/') && a.service.endsWith('/getRecord'))?.purposes).toEqual(['SCHOOL_ENROLLMENT']);
  });

  it('the family can withdraw a consent: CamDX refuses its token from then on (before it expires), and the requester is told', async () => {
    const c = await consent('MOEYS', 'SCHOOL_ENROLLMENT', ['lastNameKh'], S.C.kidc, { nid: NID.C_MOTHER });
    const token = c.body.consentToken;
    await request(GW).get(RECORD(S.C.kidc)).set({ ...MOEYS, [H.consent]: token }).expect(200);

    // A stranger cannot withdraw it; the other parent can (they decide for a 6-year-old too).
    const stranger = await request(INST).post(`/portal/consent-requests/${c.body.consentRequestId}/revoke`).set(await phone(NID.STRANGER));
    expect([stranger.status, stranger.body.error]).toEqual([403, 'NOT_A_GUARDIAN']);
    const revoked = await request(INST).post(`/portal/consent-requests/${c.body.consentRequestId}/revoke`).set(await phone(NID.C_FATHER)).expect(200);
    expect(revoked.body.status).toBe('REVOKED');

    // The same, unexpired token is now refused; withdrawing twice is not possible.
    const after = await request(GW).get(RECORD(S.C.kidc)).set({ ...MOEYS, [H.consent]: token });
    expect([after.status, after.body.error]).toEqual([403, 'CONSENT_REVOKED']);
    expect(c.body.expiresAt > new Date().toISOString()).toBe(true);
    await request(INST).post(`/portal/consent-requests/${c.body.consentRequestId}/revoke`).set(await phone(NID.C_MOTHER)).expect(409);

    // Through the school's own flow: approved → data received → the mother withdraws → the school is told and cannot enrol.
    const ar = (await request(INST).post('/moeys/access-requests').send({ schoolId: 'S-SR-001', rootRecordId: S.C.kidc }).expect(201)).body;
    const mother = await phone(NID.C_MOTHER);
    await request(INST).post(`/portal/consent-requests/${ar.consentRequestId}/approve`).set(mother).expect(200);
    expect(await waitFor(async () => (await request(INST).get(`/moeys/access-requests/${ar.id}`)).body.status === 'READY')).toBe(true);
    const inbox = (await request(INST).get('/portal/me/inbox').set(mother).expect(200)).body;
    expect(inbox.recentDecisions.find((r: { id: string }) => r.id === ar.consentRequestId)).toMatchObject({ status: 'APPROVED', canRevoke: true });
    await request(INST).post(`/portal/consent-requests/${ar.consentRequestId}/revoke`).set(mother).expect(200);
    const told = await waitFor(async () => {
      const x = (await request(INST).get(`/moeys/access-requests/${ar.id}`)).body;
      return x.status === 'REVOKED' ? x : null;
    });
    expect(told).toMatchObject({ status: 'REVOKED', errorCode: 'CONSENT_REVOKED', preview: null });
    const enrol = await request(INST).post('/moeys/enrollments').send({ accessRequestId: ar.id, grade: 1, className: '1A' });
    expect([enrol.status, enrol.body.error]).toEqual([409, 'ACCESS_NOT_READY']);
  });

  it('non-parent cannot approve for a child under 15', async () => {
    const res = await consent('MOEYS', 'SCHOOL_ENROLLMENT', ['lastNameKh'], S.C.kidc, { nid: NID.STRANGER });
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('NOT_A_GUARDIAN');
  });

  it('a 15+ teen without an ID card cannot sign in to the portal: a parent on the birth record approves', async () => {
    // CamDigiKey accounts are opened with a national ID card; there is no login by birth record number.
    const byKidc = await request(INST).post('/camdigikey/login').send({ rootRecordId: S.D.kidc });
    expect(byKidc.status).toBe(400);
    const stranger = await consent('GDI', 'NATIONAL_ID_APPLICATION', ['lastNameKh'], S.D.kidc, { nid: NID.STRANGER });
    expect(stranger.status).toBe(403);
    expect(stranger.body.error).toBe('NOT_A_GUARDIAN');
    expect(stranger.body.message).toContain('no portal account yet');
    const parent = await consent('GDI', 'NATIONAL_ID_APPLICATION', ['lastNameKh'], S.D.kidc, { nid: NID.D_MOTHER });
    expect(parent.status).toBe(200);
    expect(parent.body.approverRole).toBe('GUARDIAN');
  });

  it('the approving phone never receives the token; the requester collects it once', async () => {
    const cr = await request(GW)
      .post(route('PORTAL', 'CITIZEN_SERVICES', 'createConsentRequest'))
      .set(MOEYS)
      .send({ purpose: 'SCHOOL_ENROLLMENT', fields: ['lastNameKh'], subjectRootRecordId: S.C.kidc })
      .expect(201);
    const ok = await request(INST).post(`/portal/consent-requests/${cr.body.id}/approve`).set(await portalLogin(NID.C_MOTHER)).expect(200);
    expect(ok.body.consentToken).toBeUndefined();
    const other = await request(GW).get(route('PORTAL', 'CITIZEN_SERVICES', 'getConsentToken', cr.body.id)).set(as('GDI', 'ID_REGISTRY'));
    expect(other.status).toBe(404);
    await request(GW).get(route('PORTAL', 'CITIZEN_SERVICES', 'getConsentToken', cr.body.id)).set(MOEYS).expect(200);
    await request(GW).get(route('PORTAL', 'CITIZEN_SERVICES', 'getConsentToken', cr.body.id)).set(MOEYS).expect(410);
  });

  it('CamDigiKey is identity only: it cannot take consent requests, sign a consent CamDX accepts, or act for a parent', async () => {
    const body = { purpose: 'SCHOOL_ENROLLMENT', fields: ['lastNameKh'], subjectRootRecordId: S.C.kidc };
    // Consent requests now go to the portal; CamDigiKey has no such service, and may not call the portal's.
    const toCdk = await request(GW).post(route('CAMDIGIKEY', 'IDENTITY', 'createConsentRequest')).set(MOEYS).send(body);
    expect([toCdk.status, toCdk.body.error]).toEqual([404, 'SERVICE_NOT_FOUND']);
    const byCdk = await request(GW).post(route('PORTAL', 'CITIZEN_SERVICES', 'createConsentRequest')).set(as('CAMDIGIKEY', 'IDENTITY')).send(body);
    expect([byCdk.status, byCdk.body.error]).toEqual([403, 'ACCESS_DENIED']);
    // A consent token signed by CamDigiKey (its own key, its own name) is refused: only the portal signs consents.
    const now = Math.floor(Date.now() / 1000);
    const claims = { iss: 'CAMDIGIKEY', sub: S.C.kidc, aud: 'MOEYS', purpose: 'SCHOOL_ENROLLMENT', fields: ['lastNameKh'], jti: 'cdk-forged', iat: now, exp: now + 600, approver: { userId: `U-${NID.C_MOTHER}`, role: 'GUARDIAN' } };
    const res = await request(GW).get(RECORD(S.C.kidc)).set({ ...MOEYS, [H.consent]: signJwt(claims, requireEnv('CAMDIGIKEY_PRIVATE_KEY')) });
    expect([res.status, res.body.error]).toEqual([403, 'CONSENT_INVALID']);
    // Nor may it confirm a birth or read the family's records for anyone: those are the portal's, for its signed-in user.
    for (const [service, path, method] of [
      ['confirmRegistration', '00000000-0000-0000-0000-000000000000', 'post'],
      ['getChildren', NID.C_MOTHER, 'get'],
      ['getGuardians', S.C.kidc, 'get'],
    ] as const) {
      const r = await request(GW)[method](route('MOI', 'CIVIL_REGISTRY', service, path)).set(as('CAMDIGIKEY', 'IDENTITY')).send({});
      expect([service, r.status, r.body.error]).toEqual([service, 403, 'ACCESS_DENIED']);
    }
  });

  it('a token for one requester/subject cannot be reused by another', async () => {
    const t = (await consent('MOEYS', 'SCHOOL_ENROLLMENT', ['lastNameKh'], S.C.kidc, { nid: NID.C_FATHER })).body.consentToken;
    const otherSubject = await request(GW).get(RECORD(S.E.kidc)).set({ ...MOEYS, [H.consent]: t });
    expect(otherSubject.body.message).toContain('WRONG_SUBJECT');
    const otherRequester = await request(GW).get(RECORD(S.C.kidc)).set({ ...as('GDI', 'ID_REGISTRY'), [H.consent]: t });
    expect(otherRequester.body.message).toContain('WRONG_REQUESTER');
  });
});

describe('field minimisation', () => {
  it('returns ACL ∩ consent only', async () => {
    const t = (await consent('MOEYS', 'SCHOOL_ENROLLMENT', ['firstNameKh', 'dob', 'residenceAtBirth', 'placeOfBirth'], S.C.kidc, { nid: NID.C_MOTHER })).body.consentToken;
    const res = await request(GW).get(RECORD(S.C.kidc)).set({ ...MOEYS, [H.consent]: t }).expect(200);
    expect(Object.keys(res.body).sort()).toEqual(['dob', 'firstNameKh', 'kidc']);
  });

  it("a school gets the parents' names but not their ID numbers, DOB or place of birth", async () => {
    const t = (await consent('MOEYS', 'SCHOOL_ENROLLMENT', ['lastNameKh', 'mother', 'father'], S.C.kidc, { nid: NID.C_MOTHER })).body.consentToken;
    const res = await request(GW).get(RECORD(S.C.kidc)).set({ ...MOEYS, [H.consent]: t }).expect(200);
    for (const p of ['mother', 'father']) expect(Object.keys(res.body[p]).sort()).toEqual(['firstNameEn', 'firstNameKh', 'lastNameEn', 'lastNameKh']);
    const audit = await request(GW).get(`/audit?subject=${S.C.kidc}`).expect(200);
    const row = audit.body.find((r: { requestId: string }) => r.requestId === res.headers[H.requestId]);
    expect(row.fieldsReturned).toEqual(expect.arrayContaining(['lastNameKh', 'mother.lastNameKh', 'father.firstNameEn']));
    expect(row.fieldsStripped).toEqual(expect.arrayContaining(['mother.idNumber', 'mother.dob', 'father.placeOfBirth', 'placeOfBirth']));
  });

  it('enrolment stores only what was released', async () => {
    const fields = ['lastNameKh', 'firstNameKh', 'lastNameEn', 'firstNameEn', 'dob', 'gender', ...PARENT_NAME_PATHS, 'mother.idNumber'];
    const t = (await consent('MOEYS', 'SCHOOL_ENROLLMENT', fields, S.C.kidc, { nid: NID.C_MOTHER })).body.consentToken;
    const res = await request(INST).post('/moeys/enrollments').send({ schoolId: 'S-PP-001', rootRecordId: S.C.kidc, consentToken: t }).expect(201);
    expect(res.body.fieldsReceived.sort()).toEqual(['dob', 'father', 'firstNameEn', 'firstNameKh', 'gender', 'kidc', 'lastNameEn', 'lastNameKh', 'mother']);
    expect(res.body.student.mother.idNumber).toBeUndefined();
  });

  it('passport receives nothing for an under-18 subject', async () => {
    const t = (await consent('PASSPORT', 'PASSPORT_APPLICATION', ['lastNameKh', 'dob'], S.D.kidc, { nid: NID.D_FATHER })).body.consentToken;
    const res = await request(GW).get(RECORD(S.D.kidc)).set({ ...as('PASSPORT', 'PASSPORT_REGISTRY'), [H.consent]: t });
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('SUBJECT_TOO_YOUNG');
    expect(res.body.lastNameKh).toBeUndefined();
  });
});

describe('corrections', () => {
  it('propagate to every holder (school + GDI) and keep history', async () => {
    const fields = ['lastNameKh', 'firstNameKh', 'lastNameEn', 'firstNameEn', 'dob', 'gender'];
    const t1 = (await consent('MOEYS', 'SCHOOL_ENROLLMENT', fields, S.E.kidc, { nid: NID.E_MOTHER })).body.consentToken;
    await request(INST).post('/moeys/enrollments').send({ schoolId: 'S-PP-002', rootRecordId: S.E.kidc, consentToken: t1 }).expect(201);
    const t2 = (await consent('GDI', 'NATIONAL_ID_APPLICATION', fields, S.E.kidc, { nid: NID.E_MOTHER })).body.consentToken;
    const g2 = await request(INST).post('/gdi/id-applications').send({ rootRecordId: S.E.kidc, consentToken: t2 });
    expect(g2.status).toBe(201);

    // The copy printed before the correction (v1); E's sangkat chief is acting → ចៅសង្កាត់ស្តីទី
    const certV1 = await request(INST).get(`/moi/clerk/records/${S.E.kidc}/certificate`).expect(200);
    expect(certV1.body.registrar).toMatchObject({ titleKh: 'ចៅសង្កាត់ស្តីទី', acting: true });
    expect(certV1.body.record.placeOfBirth).toMatchObject(certV1.body.record.residenceAtBirth); // seed: place of birth = residence

    const corr = await request(INST)
      .post(`/moi/records/${S.E.kidc}/corrections`)
      .send({ type: 'NAME_LATIN_SPELLING', changes: { firstNameEn: 'CHANMONY' }, reason: 'typo', requestedBy: 'clerk' })
      .expect(201);
    expect(corr.body.changedFields).toEqual(['firstNameEn']);

    const synced = await waitFor(async () => {
      const [s, g] = await Promise.all([
        request(INST).get(`/moeys/students?rootRecordId=${S.E.kidc}`),
        request(INST).get(`/gdi/id-applications?rootRecordId=${S.E.kidc}`),
      ]);
      return s.body[0]?.firstNameEn === 'CHANMONY' && g.body[0]?.prefilled.firstNameEn === 'CHANMONY' ? { s: s.body[0], g: g.body[0] } : null;
    });
    expect(synced).not.toBeNull();
    expect(synced!.s.changes).toEqual([expect.objectContaining({ field: 'firstNameEn', oldValue: 'CHANMONEY', newValue: 'CHANMONY' })]);

    // The notice named the changed field only (no values), and only past holders got it; each holder then pulled
    // the value through CamDX (getRecordUpdate), receiving only what it holds.
    const audit = (await request(GW).get('/audit').query({ subject: S.E.kidc, limit: 1000 }).expect(200)).body as AuditRow[];
    const notices = audit.filter((a) => a.service === 'EVENT record.corrected (delivery)' && a.status === 'DELIVERED');
    expect(notices.map((a) => a.providerMember).sort()).toEqual(['GDI', 'MOEYS']);
    for (const n of notices) {
      expect(n.fieldsReturned).toEqual([]);
      expect(n.fieldsSent).toEqual(expect.arrayContaining(['data.changedFields', 'data.version', 'data.legalBasis']));
      expect(n.fieldsSent.filter((f) => f.startsWith('data.') && !['data.version', 'data.correctionType', 'data.legalBasis'].includes(f) && !f.startsWith('data.changedFields'))).toEqual([]);
    }
    const pulls = audit.filter((a) => a.service === 'MOI/CIVIL_REGISTRY/getRecordUpdate');
    expect(pulls.map((a) => [a.client.split('/')[2], a.status, [...a.fieldsReturned].sort()]).sort()).toEqual([
      ['GDI', 'OK', ['firstNameEn', 'kidc']],
      ['MOEYS', 'OK', ['firstNameEn', 'kidc']],
    ]);
    // A member that never received the record cannot pull it.
    const outsider = await request(GW).get(`${route('MOI', 'CIVIL_REGISTRY', 'getRecordUpdate', S.E.kidc)}?since=0`).set(as('PASSPORT', 'PASSPORT_REGISTRY'));
    expect([outsider.status, outsider.body.error]).toEqual([403, 'NOT_A_HOLDER']);

    const hist = await request(INST).get(`/moi/records/${S.E.kidc}/corrections`).expect(200);
    expect(hist.body.revisions[0]).toMatchObject({ version: 2, correctionType: 'NAME_LATIN_SPELLING' });

    // The old printed copy is now superseded; the reprint (v2) verifies as valid.
    const old = await request(INST).get(`/moi/verify/${certV1.body.qrToken}`).expect(200);
    expect(old.body).toMatchObject({ status: 'superseded', childNameEn: 'TEP CHANMONY' });
    const certV2 = await request(INST).get(`/moi/clerk/records/${S.E.kidc}/certificate`).expect(200);
    expect(certV2.body.qrToken).not.toBe(certV1.body.qrToken);
    expect((await request(INST).get(`/moi/verify/${certV2.body.qrToken}`).expect(200)).body.status).toBe('valid');
  });

  it('a completely different name is refused until a court decision number is entered; then it applies and reaches the holders', async () => {
    const NEW_NAME = { lastNameKh: 'សៅ', firstNameKh: 'វិច្ឆិកា', lastNameEn: 'SAO', firstNameEn: 'VICHEKA' };
    const send = (body: object) => request(INST).post(`/moi/records/${S.E.kidc}/corrections`).send({ ...body, reason: 'Court decision', requestedBy: 'clerk' });
    for (const body of [
      { type: 'NAME_LATIN_SPELLING', changes: { lastNameEn: 'SAO', firstNameEn: 'VICHEKA' } },
      { type: 'NAME_CHANGE', changes: NEW_NAME },
      { type: 'NAME_CHANGE', changes: NEW_NAME, courtDecisionNo: '   ' },
    ]) {
      const res = await send(body);
      expect([res.status, res.body.error]).toEqual([422, 'COURT_ORDER_REQUIRED']);
    }
    const notANumber = await send({ type: 'NAME_CHANGE', changes: NEW_NAME, courtDecisionNo: 'see the court' });
    expect([notANumber.status, notANumber.body.error]).toEqual([422, 'VALIDATION_FAILED']);
    expect((await request(INST).get(`/moi/records/${S.E.kidc}/corrections`).expect(200)).body.currentVersion).toBe(2); // nothing applied

    const ordered = await send({ type: 'NAME_CHANGE', changes: NEW_NAME, courtDecisionNo: '១២៣/២០២៦' }).expect(201);
    expect(ordered.body).toMatchObject({ version: 3, correctionType: 'NAME_CHANGE', legalBasis: 'COURT_DECISION', courtDecisionNo: '១២៣/២០២៦' });
    expect([...ordered.body.changedFields].sort()).toEqual(['firstNameEn', 'firstNameKh', 'lastNameEn', 'lastNameKh']);
    const hist = (await request(INST).get(`/moi/records/${S.E.kidc}/corrections`).expect(200)).body;
    expect(hist.revisions.at(-1)).toMatchObject({ version: 3, correctionType: 'NAME_CHANGE', courtDecisionNo: '១២៣/២០២៦' });
    expect(hist.revisions[0].courtDecisionNo).toBeNull();
    // The holders pull the new name like any correction.
    const student = await waitFor(async () => {
      const s = (await request(INST).get(`/moeys/students?rootRecordId=${S.E.kidc}`)).body[0];
      return s?.lastNameEn === 'SAO' && s.firstNameKh === 'វិច្ឆិកា' ? s : null;
    });
    expect(student).not.toBeNull();
  });
});

describe('birth registration + QR', () => {
  it('hospital → draft → parent confirm → QR verify (minimal answer)', async () => {
    const { draft, regId } = await noticeAndRequest(S.births.A, NID.A_MOTHER);
    expect(draft.issues).toEqual([]);
    // A browser cannot confirm directly at MOI: only the citizen portal (via the gateway) may.
    const direct = await request(INST).post(`/moi/registrations/${regId}/parent-confirm`).send({ confirmedByNid: NID.A_FATHER });
    expect(direct.status).toBe(403);
    await request(INST).post(`/moi/registrations/${regId}/send-to-parents`).expect(200);
    const auth = await portalLogin(NID.A_FATHER);
    const arrived = await waitFor(async () => {
      const inbox = await request(INST).get('/portal/me/inbox').set(auth);
      return inbox.body.registrations?.some((r: { registrationId: string }) => r.registrationId === regId);
    });
    expect(arrived).toBe(true);
    const c = await request(INST).post(`/portal/me/registrations/${regId}/confirm`).set(auth).expect(200);
    expect(c.body.kidc).toMatch(/^1\d{9}$/); // KIDC (prototype): citizen digit + 8 random + check digit
    expect(isValidKidc(c.body.kidc)).toBe(true);
    const cert = await request(INST).get(`/moi/clerk/records/${c.body.kidc}/certificate`).expect(200);
    expect(cert.body.record).toMatchObject({
      kidc: c.body.kidc,
      lastNameKh: 'កែវ',
      firstNameEn: 'SOVANN',
      registerBookNo: expect.stringMatching(/^\d{2}\/\d{4}$/),
      certificateNo: expect.stringMatching(/^\d{4}$/),
      issuedAtPlace: expect.any(String),
      registrarName: expect.any(String),
      residenceAtBirth: expect.objectContaining({ commune: expect.any(String) }),
      mother: expect.objectContaining({ idNumber: NID.A_MOTHER, placeOfBirth: expect.objectContaining({ country: 'កម្ពុជា' }) }),
      father: expect.objectContaining({ idNumber: NID.A_FATHER }),
    });
    expect(JSON.stringify(cert.body)).not.toContain('Calmette'); // the hospital stays in MoH
    // Place of birth = the parents' residence at birth (MoI handbook), not the hospital's village (12020203).
    const rec = cert.body.record;
    expect(rec.placeOfBirth.code).toBe(S.births.A.parentsResidence.villageCode);
    expect(rec.placeOfBirth.code).not.toBe(CALMETTE.placeCode);
    expect(rec.placeOfBirth).toMatchObject({ ...rec.residenceAtBirth, country: 'កម្ពុជា' });
    // Date of birth as printed: Khmer solar date with Khmer numerals; the lunar date stays in the record only.
    expect(cert.body.dobKh).toMatch(/^ថ្ងៃ\S+ ទី[០-៩]{1,2} ខែ\S+ ឆ្នាំ[០-៩]{4}$/);
    expect(rec.lunarDob).toEqual(expect.any(String));
    expect(cert.body.dobKh).not.toContain(rec.lunarDob);
    // Signer: the mother's commune is a សង្កាត់ → ចៅសង្កាត់ (chief on file, not acting).
    expect(cert.body.registrar).toEqual({ name: 'ជា សុខា', titleKh: 'ចៅសង្កាត់', titleEn: 'Commune/Sangkat chief', acting: false });

    const v = await request(INST).get(`/moi/verify/${c.body.qrToken}`).expect(200);
    expect(Object.keys(v.body).sort()).toEqual(['certificateNo', 'childNameEn', 'childNameKh', 'issueDate', 'issuingCommune', 'status']);
    expect(v.body).toMatchObject({ status: 'valid', certificateNo: rec.certificateNo, childNameKh: 'កែវ សុវណ្ណ', childNameEn: 'KEO SOVANN' });
    const answer = JSON.stringify(v.body);
    for (const secret of [c.body.kidc, NID.A_MOTHER, NID.A_FATHER, rec.mother.lastNameEn, rec.mother.firstNameKh, rec.father.firstNameEn]) {
      expect(answer).not.toContain(secret); // no KIDC, no parents' data
    }
    const bad = await request(INST).get(`/moi/verify/${c.body.qrToken.slice(0, -2)}xx`).expect(200);
    expect(bad.body).toEqual({ status: 'invalid', reason: 'SIGNATURE_INVALID' });
  });

  it('paper certificate: a child born before the system is digitised, confirmed by a parent, keeps the paper entry and reaches the school', async () => {
    const paper = { legacyType: 'BIRTH_CERTIFICATE', registerBookNo: '03/2019', certificateNo: '0157', registeredAt: '2019-05-20', registrarName: 'ហេង សុខា' };
    const d = await request(INST)
      .post('/moi/registrations/paper')
      .send({
        paper,
        // Entered at the issuing commune, which found the entry in its register book.
        actingCommuneCode: TONLE_BASAK,
        registerBookCheck: { checked: true, entryNo: '0157' },
        lastNameKh: 'កែវ',
        firstNameKh: 'ចន្ទា',
        lastNameEn: 'KEO',
        firstNameEn: 'CHANTHA',
        gender: 'F',
        dob: '2019-05-12',
        residenceAtBirth: { provinceCode: '12', districtCode: '1201', communeCode: TONLE_BASAK, villageCode: VILLAGES[TONLE_BASAK] },
        mother: { idNumber: NID.A_MOTHER },
        father: { idNumber: NID.A_FATHER },
      })
      .expect(201);
    expect(d.body).toMatchObject({ source: 'PAPER_CERTIFICATE', status: 'DRAFT', notificationRef: null, notified: null, paper, kidc: null, confirmerRole: 'PARENT' });
    expect(d.body.verification).toMatchObject({ status: 'VERIFIED', reason: null, issuingCommune: { code: TONLE_BASAK } });
    expect(d.body.issues.filter((i: { severity: string }) => i.severity === 'ERROR')).toEqual([]);
    expect(d.body.fields.mother).toMatchObject({ idNumber: NID.A_MOTHER, lastNameEn: expect.any(String) }); // filled from the ID register
    const regId = d.body.registrationId;
    const inbox = await request(INST).get(`/moi/registrations?commune=${TONLE_BASAK}`).expect(200);
    expect(inbox.body.map((r: { registrationId: string }) => r.registrationId)).toContain(regId);

    // From here on it is the hospital path: send to parents, the mother confirms in the portal.
    await request(INST).post(`/moi/registrations/${regId}/send-to-parents`).expect(200);
    const auth = await phone(NID.A_MOTHER);
    await waitFor(async () => (await request(INST).get('/portal/me/inbox').set(auth)).body.registrations?.some((r: { registrationId: string }) => r.registrationId === regId));
    const c = await request(INST).post(`/portal/me/registrations/${regId}/confirm`).set(auth).expect(200);
    expect(isValidKidc(c.body.kidc)).toBe(true);

    // The record keeps the paper entry (no new entry in this year's book).
    const cert = await request(INST).get(`/moi/clerk/records/${c.body.kidc}/certificate`).expect(200);
    expect(cert.body.record).toMatchObject({ registerBookNo: '03/2019', certificateNo: '0157', registrarName: 'ហេង សុខា', dob: '2019-05-12' });
    expect(cert.body.record.registeredAt).toMatch(/^2019-05-20/);
    const v = await request(INST).get(`/moi/verify/${c.body.qrToken}`).expect(200);
    expect(v.body).toMatchObject({ status: 'valid', certificateNo: '0157', childNameEn: 'KEO CHANTHA' });

    // The school can now ask the family and read it, like any record.
    const t = (await consent('MOEYS', 'SCHOOL_ENROLLMENT', ['firstNameKh', 'dob'], c.body.kidc, { nid: NID.A_MOTHER })).body.consentToken;
    const res = await request(GW).get(RECORD(c.body.kidc)).set({ ...MOEYS, [H.consent]: t }).expect(200);
    expect(res.body).toEqual({ kidc: c.body.kidc, firstNameKh: 'ចន្ទា', dob: '2019-05-12' });
  });

  it('paper certificate: the same certificate twice → 409; registered before the birth → 422 and nothing saved', async () => {
    const child = {
      lastNameKh: 'កែវ',
      firstNameKh: 'ដារា',
      lastNameEn: 'KEO',
      firstNameEn: 'DARA',
      gender: 'M',
      dob: '2018-02-03',
      residenceAtBirth: { provinceCode: '12', districtCode: '1201', communeCode: TONLE_BASAK, villageCode: VILLAGES[TONLE_BASAK] },
      mother: { idNumber: NID.A_MOTHER },
      actingCommuneCode: TONLE_BASAK,
      registerBookCheck: { checked: true, entryNo: '0042' },
    };
    const paper = { legacyType: 'BIRTH_CERTIFICATE', registerBookNo: '01/2018', certificateNo: '0042', registeredAt: '2018-02-10', registrarName: 'ហេង សុខា' };
    const before = await request(INST)
      .post('/moi/registrations/paper')
      .send({ ...child, paper: { ...paper, registeredAt: '2018-01-30' } })
      .expect(422);
    expect(before.body.details.issues.map((i: { code: string }) => i.code)).toContain('PAPER_REGISTERED_BEFORE_BIRTH');
    await request(INST).post('/moi/registrations/paper').send({ ...child, paper }).expect(201); // nothing was saved before
    const again = await request(INST).post('/moi/registrations/paper').send({ ...child, paper }).expect(409);
    expect(again.body.error).toBe('PAPER_CERTIFICATE_ALREADY_DIGITISED');
  });

  it('paper certificate: entered at another commune → NEEDS_VERIFICATION until the issuing commune finds the entry', async () => {
    const body = {
      paper: { legacyType: 'BIRTH_CONFIRMATION', registerBookNo: '02/2020', certificateNo: '0088', registeredAt: '2020-03-02', registrarName: 'ហេង សុខា' },
      // The family now lives in Wat Phnom; the certificate was issued by Tonle Basak.
      actingCommuneCode: WAT_PHNOM,
      registerBookCheck: { checked: true, entryNo: '0088' }, // does not count: Wat Phnom cannot check Tonle Basak's book
      lastNameKh: 'កែវ',
      firstNameKh: 'វណ្ណា',
      lastNameEn: 'KEO',
      firstNameEn: 'VANNA',
      gender: 'M',
      dob: '2020-02-20',
      residenceAtBirth: { provinceCode: '12', districtCode: '1201', communeCode: TONLE_BASAK, villageCode: VILLAGES[TONLE_BASAK] },
      mother: { idNumber: NID.A_MOTHER },
      father: { idNumber: NID.A_FATHER },
    };
    const d = await request(INST).post('/moi/registrations/paper').send(body).expect(201);
    expect(d.body).toMatchObject({ status: 'NEEDS_VERIFICATION', paper: { legacyType: 'BIRTH_CONFIRMATION' } });
    expect(d.body.verification).toMatchObject({ status: 'NEEDS_VERIFICATION', reason: 'OTHER_COMMUNE', issuingCommune: { code: TONLE_BASAK }, createdByCommune: { code: WAT_PHNOM } });
    const id = d.body.registrationId;
    const send = await request(INST).post(`/moi/registrations/${id}/send-to-parents`).expect(409);
    expect(send.body.error).toBe('NEEDS_VERIFICATION');
    const other = await request(INST).post(`/moi/registrations/${id}/register-book-check`).send({ actingCommuneCode: WAT_PHNOM, checked: true, entryNo: '0088' }).expect(403);
    expect(other.body.error).toBe('NOT_ISSUING_COMMUNE');
    const wrong = await request(INST).post(`/moi/registrations/${id}/register-book-check`).send({ actingCommuneCode: TONLE_BASAK, checked: true, entryNo: '0089', note: 'Entry 0088 is another child' }).expect(200);
    expect(wrong.body).toMatchObject({ status: 'NEEDS_VERIFICATION', verification: { reason: 'NO_MATCH' } });
    const ok = await request(INST).post(`/moi/registrations/${id}/register-book-check`).send({ actingCommuneCode: TONLE_BASAK, checked: true, entryNo: '0088' }).expect(200);
    expect(ok.body).toMatchObject({ status: 'DRAFT', verification: { status: 'VERIFIED', check: { byCommuneCode: TONLE_BASAK } } });
    await request(INST).post(`/moi/registrations/${id}/send-to-parents`).expect(200);
  });

  it('paper certificate of an adult: the person confirms their own registration in the portal (15+, with an ID card)', async () => {
    const me = CITIZENS.find((c) => c.nid === NID.STRANGER)!;
    const d = await request(INST)
      .post('/moi/registrations/paper')
      .send({
        paper: { legacyType: 'BIRTH_CONFIRMATION', registerBookNo: '01/1980', certificateNo: '0012', registeredAt: '1980-01-05', registrarName: 'ហេង សុខា' },
        actingCommuneCode: TONLE_BASAK,
        registerBookCheck: { checked: true, entryNo: '0012' },
        lastNameKh: me.lastNameKh,
        firstNameKh: me.firstNameKh,
        lastNameEn: me.lastNameEn,
        firstNameEn: me.firstNameEn,
        gender: me.gender,
        dob: me.dob,
        residenceAtBirth: { provinceCode: '12', districtCode: '1201', communeCode: TONLE_BASAK, villageCode: VILLAGES[TONLE_BASAK] },
        // The parents are not in the ID register: their details are copied from the certificate.
        mother: {
          lastNameKh: 'សុខ',
          firstNameKh: 'ណារី',
          lastNameEn: 'SOK',
          firstNameEn: 'NARY',
          nationality: 'KHM',
          dob: '1955-03-01',
          placeOfBirth: { code: VILLAGES[TONLE_BASAK] },
        },
        subjectIdNumber: NID.STRANGER,
      })
      .expect(201);
    expect(d.body).toMatchObject({ status: 'DRAFT', subjectIdNumber: NID.STRANGER, confirmerRole: 'SUBJECT' });
    const regId = d.body.registrationId;
    await request(INST).post(`/moi/registrations/${regId}/send-to-parents`).expect(200);
    const auth = await phone(NID.STRANGER);
    const arrived = await waitFor(async () =>
      (await request(INST).get('/portal/me/inbox').set(auth)).body.registrations?.some(
        (r: { registrationId: string; confirmerRole: string }) => r.registrationId === regId && r.confirmerRole === 'SUBJECT',
      ),
    );
    expect(arrived).toBe(true);
    const c = await request(INST).post(`/portal/me/registrations/${regId}/confirm`).set(auth).expect(200);
    expect(isValidKidc(c.body.kidc)).toBe(true);
    // Somebody else cannot confirm it (only the person themself was asked).
    const other = await request(INST).post(`/moi/registrations/${regId}/parent-confirm`).send({ confirmedByNid: NID.A_MOTHER });
    expect(other.status).toBe(403);
  });

  /** A family-A child declared at the commune (no hospital notice). */
  const declare = (dob: string, firstNameKh: string, firstNameEn: string, declaration: Record<string, unknown>) =>
    request(INST)
      .post('/moi/registrations/declaration')
      .send({
        lastNameKh: 'កែវ',
        firstNameKh,
        lastNameEn: 'KEO',
        firstNameEn,
        gender: 'F',
        dob,
        residenceAtBirth: { provinceCode: '12', districtCode: '1201', communeCode: TONLE_BASAK, villageCode: VILLAGES[TONLE_BASAK] },
        mother: { idNumber: NID.A_MOTHER },
        father: { idNumber: NID.A_FATHER },
        birthSetting: 'HOME',
        declaration,
      });
  const daysAgo = (n: number) => new Date(Date.parse(`${todayIct()}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
  const CHIEF = { name: 'សុខ ពិសិដ្ឋ', statementDate: daysAgo(1) };
  const WITNESSES = [
    { nid: NID.C_MOTHER, confirmedBy: 'THUMBPRINT' },
    { nid: NID.STRANGER, confirmedBy: 'CAMDIGIKEY' },
  ];
  const REASON = 'Born at home; the family lived far from the commune office';

  /** Send to parents, the mother confirms in the portal; returns the confirm answer. */
  async function confirmByMother(regId: string) {
    await request(INST).post(`/moi/registrations/${regId}/send-to-parents`).expect(200);
    const auth = await phone(NID.A_MOTHER);
    await waitFor(async () => (await request(INST).get('/portal/me/inbox').set(auth)).body.registrations?.some((r: { registrationId: string }) => r.registrationId === regId));
    return (await request(INST).post(`/portal/me/registrations/${regId}/confirm`).set(auth).expect(200)).body;
  }

  it('declared birth: born at home 5 days ago, a village chief statement is enough → record with a new register entry', async () => {
    // Actually born in another village: kept as evidence only; the place of birth on the record is the residence.
    const birthPlace = { villageCode: VILLAGES[WAT_PHNOM], detail: 'At the grandmother’s house' };
    const d = await declare(daysAgo(5), 'សុខា', 'SOKHA', { villageChief: CHIEF, birthPlace }).expect(201);
    expect(d.body).toMatchObject({ source: 'BIRTH_DECLARATION', notificationRef: null, notified: null, paper: null, verification: null });
    expect(d.body.declaration).toMatchObject({ declaredAt: todayIct(), tier: 'ON_TIME', birthSetting: 'HOME', villageChief: CHIEF, witnesses: [], birthPlace });
    expect(d.body.fields.placeOfBirthCode).toBe(VILLAGES[TONLE_BASAK]);
    const inbox = await request(INST).get(`/moi/registrations?commune=${TONLE_BASAK}`).expect(200);
    expect(inbox.body.map((r: { registrationId: string }) => r.registrationId)).toContain(d.body.registrationId);
    const c = await confirmByMother(d.body.registrationId);
    const cert = await request(INST).get(`/moi/clerk/records/${c.kidc}/certificate`).expect(200);
    expect(cert.body.record.registerBookNo).toBe(`01/${todayIct().slice(0, 4)}`);
    expect(cert.body.record.placeOfBirth.code).toBe(VILLAGES[TONLE_BASAK]);
    const v = await request(INST).get(`/moi/verify/${c.qrToken}`).expect(200);
    expect(v.body).toMatchObject({ status: 'valid', childNameEn: 'KEO SOKHA' });
  });

  it('declared birth: a 2-year-old never registered needs witnesses, the chief and a reason, and no court decision', async () => {
    const dob = daysAgo(730);
    const noReason = await declare(dob, 'ដារា', 'DARA', { witnesses: WITNESSES, villageChief: CHIEF }).expect(422);
    expect(noReason.body.details.issues.map((i: { code: string }) => i.code)).toContain('LATE_REASON_MISSING');
    const inbox = await request(INST).get('/moi/registrations').expect(200);
    expect(inbox.body.some((r: { fields: { dob: string } }) => r.fields.dob === dob)).toBe(false); // nothing saved
    const d = await declare(dob, 'ដារា', 'DARA', { witnesses: WITNESSES, villageChief: CHIEF, lateReason: REASON }).expect(201);
    expect(d.body.declaration).toMatchObject({ tier: 'LATE', lateReason: REASON });
    expect(d.body.declaration.witnesses).toEqual([
      expect.objectContaining({ nid: NID.C_MOTHER, confirmedBy: 'THUMBPRINT', nameEn: expect.any(String) }),
      expect.objectContaining({ nid: NID.STRANGER, confirmedBy: 'CAMDIGIKEY', nameEn: expect.any(String) }),
    ]);
    const codes = d.body.issues.map((i: { code: string }) => i.code);
    expect(codes).toContain('DECLARATION_LATE'); // a warning, not a block
    expect(codes).not.toContain('COURT_DECISION_REQUIRED');
    const c = await confirmByMother(d.body.registrationId);
    expect(isValidKidc(c.kidc)).toBe(true);
  });

  it('declared birth: a parent cannot witness; 3 months late with witnesses only is not enough', async () => {
    const parent = await declare(daysAgo(10), 'ស្រីមុំ', 'SREYMOM', { witnesses: [{ nid: NID.A_FATHER, confirmedBy: 'THUMBPRINT' }, WITNESSES[1]] }).expect(422);
    expect(parent.body.details.issues.map((i: { code: string }) => i.code)).toContain('WITNESS_IS_PARENT');
    const late = await declare(daysAgo(90), 'ស្រីមុំ', 'SREYMOM', { witnesses: WITNESSES, lateReason: REASON }).expect(422);
    expect(late.body.details.issues.map((i: { code: string }) => i.code)).toContain('DECLARATION_EVIDENCE_MISSING');
  });

  it('hospital in Wat Phnom + family in Tonle Basak → record issued by Tonle Basak with Tonle Basak as place of birth', async () => {
    expect(CALMETTE.placeCode.slice(0, 6)).toBe(WAT_PHNOM);
    // The midwife looks up the mother through CamDX: her registered residence pre-fills the parents' residence.
    const mother = await request(INST).get(`/moh/parents/${NID.C_MOTHER}`).expect(200);
    expect(mother.body.residence).toEqual({ provinceCode: '12', districtCode: '1201', communeCode: TONLE_BASAK, villageCode: '12010103' });
    const parentsResidence = mother.body.residence;

    const { notice, draft, regId } = await noticeAndRequest(
      {
        hospitalId: CALMETTE.id,
        motherNid: NID.C_MOTHER,
        fatherNid: NID.C_FATHER,
        childGender: 'M',
        birthDatetime: new Date(Date.now() - 60_000).toISOString(),
        parentsResidence,
        birthWeightGrams: 3100,
        proposedLastNameKh: 'ហេង',
        proposedFirstNameKh: 'វិសាល',
        proposedLastNameEn: 'HENG',
        proposedFirstNameEn: 'VISAL',
      },
      NID.C_MOTHER,
    );
    // MoH keeps the place of delivery (the hospital's village in Wat Phnom) …
    expect(notice.notification).toMatchObject({ placeOfDeliveryCode: CALMETTE.placeCode, parentsResidence });
    // … and, once the parent asks, the draft goes to the parents' sangkat.
    expect(draft.commune).toEqual({ code: TONLE_BASAK, nameKh: 'សង្កាត់ទន្លេបាសាក់', nameEn: 'Tonle Basak' });
    expect(draft.issues).toEqual([]);

    const inbox = async (commune: string) =>
      (await request(INST).get('/moi/registrations').query({ commune }).expect(200)).body.map((r: { registrationId: string }) => r.registrationId);
    expect(await inbox(TONLE_BASAK)).toContain(regId);
    expect(await inbox(WAT_PHNOM)).not.toContain(regId);

    const reg = await request(INST).get(`/moi/registrations/${regId}`).expect(200);
    expect(reg.body.fields).toMatchObject({ placeOfBirthCode: '12010103', residenceVillageCode: '12010103', communeCode: TONLE_BASAK, districtCode: '1201', provinceCode: '12' });
    expect(reg.body.placeOfBirth.commune).toBe('សង្កាត់ទន្លេបាសាក់');
    expect(reg.body.notified.placeOfDeliveryCode).toBe(CALMETTE.placeCode); // shown to the clerk only

    await request(INST).post(`/moi/registrations/${regId}/send-to-parents`).expect(200);
    const auth = await portalLogin(NID.C_MOTHER);
    const arrived = await waitFor(async () => {
      const box = await request(INST).get('/portal/me/inbox').set(auth);
      return box.body.registrations?.some((r: { registrationId: string }) => r.registrationId === regId);
    });
    expect(arrived).toBe(true);
    const c = await request(INST).post(`/portal/me/registrations/${regId}/confirm`).set(auth).expect(200);

    const cert = await request(INST).get(`/moi/clerk/records/${c.body.kidc}/certificate`).expect(200);
    expect(cert.body.issuingCommune).toMatchObject({ code: TONLE_BASAK, nameKh: 'សង្កាត់ទន្លេបាសាក់', nameEn: 'Tonle Basak' });
    const rec = cert.body.record;
    expect(rec.placeOfBirth).toMatchObject({ code: '12010103', commune: 'សង្កាត់ទន្លេបាសាក់', district: 'ខណ្ឌចំការមន', province: 'រាជធានីភ្នំពេញ' });
    expect(rec.placeOfBirth).toEqual({ ...rec.residenceAtBirth, country: 'កម្ពុជា' });
    const printed = JSON.stringify(cert.body);
    for (const hospital of [CALMETTE.name, CALMETTE.nameKh, CALMETTE.placeCode, 'សង្កាត់វត្តភ្នំ']) expect(printed).not.toContain(hospital);

    const v = await request(INST).get(`/moi/verify/${c.body.qrToken}`).expect(200);
    expect(v.body).toMatchObject({ status: 'valid', childNameEn: 'HENG VISAL', issuingCommune: { code: TONLE_BASAK } });
  });

  it('validation blocks an inconsistent clerk edit without saving', async () => {
    const { regId: id } = await noticeAndRequest(S.births.B, NID.B_MOTHER);
    const bad = await request(INST).patch(`/moi/registrations/${id}`).send({ gender: 'M', lastNameEn: 'KHAN' });
    expect(bad.status).toBe(422);
    expect(bad.body.details.issues.map((i: { code: string }) => i.code)).toEqual(expect.arrayContaining(['GENDER_MISMATCH_HOSPITAL', 'NAME_ROMANISATION_MISMATCH']));
    const after = await request(INST).get(`/moi/registrations/${id}`).expect(200);
    expect(after.body.fields).toMatchObject({ gender: 'F', lastNameEn: 'CHAN', firstNameEn: 'SOPHEA' });
  });

  it('parent age at the birth is checked against the register (warning, not a block)', async () => {
    // Another child of mother B born today (a different name, so not a suspected duplicate)
    const { regId: id } = await noticeAndRequest({ ...S.births.B, proposedFirstNameKh: 'ដារា', proposedFirstNameEn: 'DARA' }, NID.B_MOTHER);
    const res = await request(INST).patch(`/moi/registrations/${id}`).send({ mother: { dob: '2014-01-01' } });
    expect(res.status).toBe(200);
    expect(res.body.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'PARENT_AGE_IMPLAUSIBLE', field: 'mother.dob', severity: 'WARNING' }),
        expect.objectContaining({ code: 'PARENT_DETAILS_MISMATCH_REGISTER', severity: 'WARNING' }),
      ]),
    );
    const impossible = await request(INST).patch(`/moi/registrations/${id}`).send({ mother: { dob: '2020-01-01' } });
    expect(impossible.status).toBe(422);
    expect(impossible.body.details.issues.map((i: { code: string }) => i.code)).toContain('PARENT_AGE_IMPOSSIBLE');
  });
});

describeMvp('MVP scope: the family book is switched off (FEATURE_FAMILY_BOOK=false)', () => {
  it('MOI registers a birth without calling the commune police; its services and routes do not exist', async () => {
    const health = (await request(INST).get('/health').expect(200)).body;
    expect(health.features).toEqual({ familyBook: false });
    expect(health.modules).not.toContain('commune-police');
    expect((await request(GW).get('/health').expect(200)).body.features).toEqual({ familyBook: false });
    const registry = (await request(GW).get('/registry').expect(200)).body;
    expect(registry.members.map((m: { code: string }) => m.code)).not.toContain('COMMUNE_POLICE');
    expect(JSON.stringify([registry.services, registry.acl])).not.toMatch(/COMMUNE_POLICE|family-book/);

    // The birth is registered as before; MOI does not call family-book-member-add.
    const c = await registerBirth(BIRTH_E, NID.E_MOTHER);
    expect(isValidKidc(c.kidc)).toBe(true);
    expect(c.familyBook).toBeNull();
    await request(INST).get(`/moi/clerk/records/${c.kidc}/certificate`).expect(200);
    const feed = (await request(GW).get('/exchange/feed').query({ limit: 500 }).expect(200)).body as { service: string; providerMember: string | null }[];
    expect(feed.some((r) => r.service.includes('confirmRegistration'))).toBe(true);
    expect(feed.filter((r) => r.providerMember === 'COMMUNE_POLICE' || r.service.includes('family-book'))).toEqual([]);

    // Even MOI's own call finds no such service; the police post's routes are not registered; the portal has no book.
    const refused = await request(GW).post(POLICE('family-book-member-add')).set(as('MOI', 'CIVIL_REGISTRY')).send({});
    expect([refused.status, refused.body.error]).toEqual([404, 'SERVICE_NOT_FOUND']);
    await request(INST).get('/commune-police/office/family-books').expect(404);
    expect((await request(INST).get('/portal/me/family-book').set(await portalLogin(NID.A_FATHER)).expect(200)).body).toEqual({ book: null });
  });
});

describeFuture('family book after birth (commune police) [future plan: FEATURE_FAMILY_BOOK=true]', () => {
  const MINIMAL_FIELDS = ['dob', 'fatherNid', 'firstNameEn', 'firstNameKh', 'gender', 'kidc', 'lastNameEn', 'lastNameKh', 'motherNid', 'recordRef'];

  it("MOI adds the newborn to the parents' family book over CamDX, with the birth record version as evidence", async () => {
    const c = await registerBirth(BIRTH_E, NID.E_MOTHER);
    // Family E's book (seeded): 1 head, 2 wife, 3 TEP CHANMONEY → the baby is line 4.
    expect(c.familyBook).toMatchObject({ status: 'ADDED', familyBookNo: 'FB-120202-0064', seq: 4, relationship: 'កូន', task: null, gatewayRequestId: expect.any(String) });

    const book = (await request(INST).get('/commune-police/office/family-books/FB-120202-0064').expect(200)).body;
    const cert = (await request(INST).get(`/moi/clerk/records/${c.kidc}/certificate`).expect(200)).body;
    const line = book.members.find((m: { kidc: string | null }) => m.kidc === c.kidc);
    expect(line).toMatchObject({ seq: 4, relationship: 'កូន', lastNameKh: 'ទេព', firstNameEn: 'VICHHEKA', gender: 'F', source: 'MOI', nid: null });
    expect(line.evidence).toMatchObject({
      service: 'family-book-member-add',
      client: 'CAMBODIA/GOV/MOI/CIVIL_REGISTRY',
      gatewayRequestId: c.familyBook.gatewayRequestId,
      recordRef: { communeCode: WAT_PHNOM, registerBookNo: cert.record.registerBookNo, certificateNo: cert.record.certificateNo, version: 1 },
    });

    // Field minimisation: the gateway logged exactly these body fields (names only): no informant, no occupation,
    // no place of birth, no parents' names.
    const detail = (await request(GW).get(`/exchange/requests/${c.familyBook.gatewayRequestId}`).expect(200)).body;
    const msg = detail.find((r: { service: string }) => r.service === 'COMMUNE_POLICE/HOUSEHOLD_REGISTRY/family-book-member-add');
    expect(msg).toMatchObject({ client: 'CAMBODIA/GOV/MOI/CIVIL_REGISTRY', providerMember: 'COMMUNE_POLICE', status: 'OK' });
    expect([...new Set((msg.fieldsSent as string[]).map((f) => f.split('.')[0]))].sort()).toEqual(MINIMAL_FIELDS);

    // Sent again (e.g. a retry): still one line.
    const again = await request(GW)
      .post(POLICE('family-book-member-add'))
      .set(as('MOI', 'CIVIL_REGISTRY'))
      .send({ recordRef: line.evidence.recordRef, kidc: c.kidc, lastNameKh: 'ទេព', firstNameKh: 'វិច្ឆិកា', lastNameEn: 'TEP', firstNameEn: 'VICHHEKA', gender: 'F', dob: line.dob, motherNid: NID.E_MOTHER, fatherNid: NID.E_FATHER })
      .expect(200);
    expect(again.body).toMatchObject({ status: 'ALREADY_MEMBER', seq: 4 });
  });

  it('no family book: the birth is still registered and the police post gets "ត្រូវបង្កើតសៀវភៅគ្រួសារ"', async () => {
    // Mother B (no family book of her own); a name not used by the drafts above, so not a suspected duplicate.
    const c = await registerBirth({ ...S.births.B, proposedFirstNameKh: 'រតនា', proposedFirstNameEn: 'RATANA' }, NID.B_MOTHER);
    expect(isValidKidc(c.kidc)).toBe(true);
    expect(c.familyBook).toMatchObject({ status: 'PENDING_TASK', familyBookNo: null, seq: null, task: { type: 'CREATE_FAMILY_BOOK', titleKh: 'ត្រូវបង្កើតសៀវភៅគ្រួសារ' } });
    await request(INST).get(`/moi/clerk/records/${c.kidc}/certificate`).expect(200);

    const tasks = (await request(INST).get('/commune-police/office/tasks').query({ status: 'OPEN' }).expect(200)).body;
    const task = tasks.find((x: { child: { kidc: string } }) => x.child.kidc === c.kidc);
    expect(task).toMatchObject({
      titleKh: 'ត្រូវបង្កើតសៀវភៅគ្រួសារ',
      status: 'OPEN',
      parentNids: [NID.B_MOTHER],
      child: { lastNameKh: 'ចាន់', firstNameKh: 'រតនា', firstNameEn: 'RATANA', gender: 'F' },
      evidence: { client: 'CAMBODIA/GOV/MOI/CIVIL_REGISTRY', recordRef: { version: 1 } },
    });
    const books = (await request(INST).get('/commune-police/office/family-books').query({ q: c.kidc }).expect(200)).body;
    expect(books).toEqual([]);
  });

  it('only MOI may add a child, with nothing beyond the minimal fields; only the portal reads a book, for its holder', async () => {
    const body = {
      recordRef: { communeCode: TONLE_BASAK, registerBookNo: '01/2026', certificateNo: '0999', version: 1 },
      kidc: S.C.kidc,
      lastNameKh: 'ហេង',
      firstNameKh: 'ដាលីន',
      lastNameEn: 'HENG',
      firstNameEn: 'DALIN',
      gender: 'F',
      dob: S.C.dob,
      motherNid: NID.C_MOTHER,
      fatherNid: NID.C_FATHER,
    };
    // A school is not on the ACL; a direct call skips CamDX and has no gateway signature.
    expect((await request(GW).post(POLICE('family-book-member-add')).set(MOEYS).send(body)).body.error).toBe('ACCESS_DENIED');
    expect((await request(INST).post('/commune-police/family-books/members').send(body)).body.error).toBe('GATEWAY_SIGNATURE_REQUIRED');
    // MOI itself cannot slip in more than the book needs.
    for (const extra of [{ informant: { name: 'X' } }, { occupation: 'farmer' }]) {
      const res = await request(GW).post(POLICE('family-book-member-add')).set(as('MOI', 'CIVIL_REGISTRY')).send({ ...body, ...extra });
      expect(res.status).toBe(400);
    }
    // family-book-get: the citizen portal only (not CamDigiKey), and it shows the signed-in holder their own book.
    expect((await request(GW).get(POLICE('family-book-get', NID.A_FATHER)).set(as('MOI', 'CIVIL_REGISTRY'))).body.error).toBe('ACCESS_DENIED');
    expect((await request(GW).get(POLICE('family-book-get', NID.A_FATHER)).set(as('CAMDIGIKEY', 'IDENTITY'))).body.error).toBe('ACCESS_DENIED');
    const mine = await request(INST).get('/portal/me/family-book').set(await portalLogin(NID.A_FATHER)).expect(200);
    expect(mine.body.book).toMatchObject({ bookNo: 'FB-120101-0035', household: { communeCode: TONLE_BASAK } });
    expect(mine.body.book.members.slice(0, 2).map((m: { relationship: string; nid: string }) => [m.relationship, m.nid])).toEqual([
      ['មេគ្រួសារ', NID.A_FATHER],
      ['ប្រពន្ធ', NID.A_MOTHER],
    ]);
    expect((await request(INST).get('/portal/me/family-book').set(await portalLogin(NID.B_MOTHER)).expect(200)).body).toEqual({ book: null });
  });
});

describe('CamDigiKey KYC (mirrors the published API)', () => {
  const KYC = (endpoint: string) => route(CAMDIGIKEY_KYC.member, CAMDIGIKEY_KYC.subsystem, endpoint);
  const c = CITIZENS.find((x) => x.nid === NID.C_MOTHER)!;
  const card = {
    idNumber: c.nid,
    firstNameKh: c.firstNameKh,
    lastNameKh: c.lastNameKh,
    firstNameEn: c.firstNameEn,
    lastNameEn: c.lastNameEn,
    gender: c.gender,
    dob: c.dob,
    issuedDate: c.issuedDate,
    expiredDate: c.expiredDate,
  };
  const MOH = as('MOH', 'BIRTH_NOTIFY');

  it('match → error 0, score 100, no incorrect fields (all three endpoints)', async () => {
    for (const endpoint of ['info-v2.1', 'info-face-v2.1', 'ocr-idcard-v2.1']) {
      const res = await request(GW).post(KYC(endpoint)).set(MOH).send(card).expect(200);
      expect(res.body).toEqual({ error: 0, message: 'Success', data: { idNumber: c.nid, score: 100, incorrectFields: [] } });
    }
  });

  it('mismatch → incorrectFields; unknown ID → error ≠ 0; bad request keeps the wrapper', async () => {
    const res = await request(GW).post(KYC('info-v2.1')).set(MOH).send({ ...card, gender: c.gender === 'F' ? 'M' : 'F', expiredDate: '2000-01-01' }).expect(200);
    expect(res.body.error).toBe(0);
    expect(res.body.data.incorrectFields.sort()).toEqual(['expiredDate', 'gender']);
    expect(res.body.data.score).toBe(75);
    const unknown = await request(GW).post(KYC('info-v2.1')).set(MOH).send({ ...card, idNumber: '999999999' }).expect(200);
    expect(unknown.body).toMatchObject({ error: expect.any(Number), data: null });
    expect(unknown.body.error).not.toBe(0);
    const bad = await request(GW).post(KYC('info-v2.1')).set(MOH).send({ idNumber: c.nid });
    expect(bad.status).toBe(400);
    expect(bad.body).toMatchObject({ error: expect.any(Number), data: null });
  });

  it('only members on the KYC ACL may call it', async () => {
    const res = await request(GW).post(KYC('info-v2.1')).set(MOEYS).send(card);
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('ACCESS_DENIED');
  });
});

describe('Login with CamDigiKey (citizen portal)', () => {
  const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
  const phone = async (nid: string) => (await request(INST).post('/camdigikey/login').send({ nid }).expect(200)).body.sessionToken as string;

  it('the website opens a request, the phone approves it, the website receives an identity assertion once and opens its own session', async () => {
    const created = await request(INST).post('/camdigikey/login-requests').send({ client: 'Citizen portal' }).expect(201);
    expect(created.body).toMatchObject({ status: 'PENDING', client: 'Citizen portal' });
    expect(created.body.code).toMatch(/^\d{6}$/);
    expect(created.body.qrPayload).toContain(created.body.requestId);
    const id = created.body.requestId as string;

    const waiting = await request(INST).get(`/camdigikey/login-requests/${id}`).expect(200);
    expect(waiting.body).toMatchObject({ status: 'PENDING', identityAssertion: null, user: null });

    // The phone needs its own CamDigiKey session to find or approve a request.
    await request(INST).get('/camdigikey/me/login-requests').expect(401);
    await request(INST).post(`/camdigikey/login-requests/${id}/approve`).expect(401);

    const token = await phone(NID.C_MOTHER);
    const found = await request(INST).get('/camdigikey/me/login-requests').query({ code: created.body.code }).set(bearer(token)).expect(200);
    expect(found.body.requestId).toBe(id);
    const otherCode = String((Number(created.body.code) + 1) % 1_000_000).padStart(6, '0');
    await request(INST).get('/camdigikey/me/login-requests').query({ code: otherCode }).set(bearer(token)).expect(404);

    const approved = await request(INST).post(`/camdigikey/login-requests/${id}/approve`).set(bearer(token)).expect(200);
    expect(approved.body.status).toBe('APPROVED');

    const done = await request(INST).get(`/camdigikey/login-requests/${id}`).expect(200);
    expect(done.body.status).toBe('APPROVED');
    expect(done.body.user.nid).toBe(NID.C_MOTHER);
    expect(done.body).not.toHaveProperty('sessionToken'); // no CamDigiKey session leaves the phone
    const assertion = done.body.identityAssertion as string;
    expect(assertion.split('.')).toHaveLength(3);
    // Identity only: who the holder is, for the portal, short-lived; nothing about data or decisions.
    const claims = JSON.parse(Buffer.from(assertion.split('.')[1]!, 'base64url').toString('utf8'));
    expect(claims).toMatchObject({ iss: 'CAMDIGIKEY', aud: 'PORTAL', sub: `U-${NID.C_MOTHER}`, nid: NID.C_MOTHER });
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(120);
    expect(Object.keys(claims).sort()).toEqual(['aud', 'dateOfBirth', 'exp', 'iat', 'iss', 'jti', 'nameKh', 'nameLatin', 'nid', 'rootRecordId', 'sub']);
    // The portal opens its own session from it (not a CamDigiKey one), once.
    const session = await request(INST).post('/portal/sessions').send({ assertion }).expect(201);
    expect(session.body.user).toMatchObject({ id: `U-${NID.C_MOTHER}`, nid: NID.C_MOTHER });
    expect((await request(INST).get('/portal/me').set(bearer(session.body.sessionToken)).expect(200)).body.nid).toBe(NID.C_MOTHER);
    await request(INST).get('/camdigikey/me').set(bearer(session.body.sessionToken)).expect(401);
    const reused = await request(INST).post('/portal/sessions').send({ assertion });
    expect([reused.status, reused.body.error]).toEqual([401, 'UNAUTHENTICATED']);

    // Handed over once; the request cannot be approved again.
    const again = await request(INST).get(`/camdigikey/login-requests/${id}`).expect(200);
    expect(again.body.identityAssertion).toBeNull();
    await request(INST).post(`/camdigikey/login-requests/${id}/approve`).set(bearer(token)).expect(409);
  });

  it('the portal accepts only an assertion CamDigiKey signed for it', async () => {
    const forged = await request(INST).post('/portal/sessions').send({ assertion: 'eyJhbGciOiJFZERTQSJ9.eyJpc3MiOiJDQU1ESUdJS0VZIn0.AAAA' });
    expect([forged.status, forged.body.error]).toEqual([401, 'UNAUTHENTICATED']);
    expect((await request(INST).get('/portal/me')).status).toBe(401);
  });

  it('a refused login gives the website nothing; an unknown request is 404', async () => {
    const created = await request(INST).post('/camdigikey/login-requests').send({}).expect(201);
    const token = await phone(NID.C_MOTHER);
    await request(INST).post(`/camdigikey/login-requests/${created.body.requestId}/reject`).set(bearer(token)).expect(200);
    const polled = await request(INST).get(`/camdigikey/login-requests/${created.body.requestId}`).expect(200);
    expect(polled.body).toMatchObject({ status: 'REJECTED', identityAssertion: null, user: null });
    await request(INST).get('/camdigikey/login-requests/00000000-0000-0000-0000-000000000000').expect(404);
  });
});

describe('Request a birth certificate online (the commune pulls the notice from MoH)', () => {
  /**
   * Family A, other babies. Each test that creates a draft uses its own name: drafts of one mother born the same day
   * with similar names are suspected duplicates (an ERROR), and asking pulls every unregistered notice of the parent.
   */
  const BIRTH = { ...S.births.A, proposedFirstNameKh: 'ដារា', proposedFirstNameEn: 'DARA' };
  const BIRTH_2 = { ...S.births.A, proposedFirstNameKh: 'សុភា', proposedFirstNameEn: 'SOPHEA' };
  const save = async () =>
    (await request(INST).post('/moh/notifications').send({ ...BIRTH, birthDatetime: new Date(Date.now() - 60_000).toISOString() }).expect(201)).body;
  const commune = async () => (await request(INST).get('/moi/registrations').query({ commune: BIRTH.parentsResidence.communeCode }).expect(200)).body;

  it('a saved notice stays at MoH: no draft until a parent asks, and MoH can no longer push one', async () => {
    const n = await save();
    expect(n.notification.status).toBe('RECORDED');
    expect(n.reference).toMatch(/^BN-[0-9A-F]{8}$/);
    expect(n).not.toHaveProperty('moiDraft');
    expect((await commune()).some((r: { notificationRef: string }) => r.notificationRef === n.notification.id)).toBe(false);
    const push = await request(GW).post(route('MOI', 'CIVIL_REGISTRY', 'createDraft')).set(as('MOH', 'BIRTH_NOTIFY')).send({});
    expect(push.status).toBe(404);
    expect(push.body.error).toBe('SERVICE_NOT_FOUND');
  });

  it('only a parent named on the notice gets a draft; asking again (or the other parent asking) returns the same one', async () => {
    const n = await save();
    const stranger = await request(INST).post('/portal/me/birth-requests').set(await portalLogin(NID.STRANGER));
    expect(stranger.status).toBe(404);
    expect(stranger.body.error).toBe('NO_BIRTH_NOTICE');

    const mother = await portalLogin(NID.A_MOTHER);
    const first = await request(INST).post('/portal/me/birth-requests').set(mother).expect(200);
    const mine = first.body.requests.find((r: { notificationRef: string }) => r.notificationRef === n.notification.id);
    expect(mine).toMatchObject({ status: 'DRAFT', requestedByYou: true, canEditNames: true, lastNameEn: 'KEO', firstNameEn: 'DARA' });
    // What the parent sees carries no weight, no hospital and no parents' details.
    expect(JSON.stringify(mine)).not.toMatch(/birthWeight|hospital|mother|father/i);
    const moh = await request(INST).get(`/moh/notifications/${n.notification.id}`).expect(200);
    expect(moh.body.status).toBe('PULLED_BY_MOI');

    const again = await request(INST).post('/portal/me/birth-requests').set(mother).expect(200);
    expect(again.body.requests.filter((r: { notificationRef: string }) => r.notificationRef === n.notification.id)).toEqual([expect.objectContaining({ registrationId: mine.registrationId })]);
    const father = await request(INST).post('/portal/me/birth-requests').set(await portalLogin(NID.A_FATHER)).expect(200);
    expect(father.body.requests.find((r: { notificationRef: string }) => r.notificationRef === n.notification.id)).toMatchObject({
      registrationId: mine.registrationId,
      requestedByYou: false,
      canEditNames: false,
    });

    const draft = await request(INST).get(`/moi/registrations/${mine.registrationId}`).expect(200);
    expect(draft.body.request).toMatchObject({ requestedBy: 'MOTHER', requestedByNid: NID.A_MOTHER, channel: 'PORTAL', parentEditedAt: null });
    expect((await commune()).map((r: { registrationId: string }) => r.registrationId)).toContain(mine.registrationId);
  });

  it('the parent who asked fixes the names while it is a draft, under the clerk’s rules', async () => {
    const { regId, auth } = await noticeAndRequest(BIRTH_2, NID.A_MOTHER);
    const names = (body: object, who = auth) => request(INST).patch(`/portal/me/birth-requests/${regId}`).set(who).send(body);

    const byFather = await names({ firstNameEn: 'SOPHEA' }, await portalLogin(NID.A_FATHER));
    expect(byFather.status).toBe(403);
    expect(byFather.body.error).toBe('NOT_THE_REQUESTER');
    expect((await names({ firstNameEn: 'SOPHEA' }, await portalLogin(NID.STRANGER))).status).toBe(404);

    const bad = await names({ lastNameEn: 'MEAS' }); // does not romanise កែវ
    expect(bad.status).toBe(422);
    expect((await request(INST).get(`/moi/registrations/${regId}`).expect(200)).body.fields.lastNameEn).toBe('KEO');

    const ok = await names({ firstNameEn: 'sophea' }); // normalised like the clerk's input
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ firstNameEn: 'SOPHEA', canEditNames: true });
    expect(ok.body.parentEditedAt).toEqual(expect.any(String));
    const seen = await request(INST).get(`/moi/registrations/${regId}`).expect(200);
    expect(seen.body.request.parentEditedAt).toEqual(expect.any(String));

    await request(INST).post(`/moi/registrations/${regId}/send-to-parents`).expect(200);
    const late = await names({ firstNameEn: 'SOPHEA' });
    expect(late.status).toBe(409);
    expect(late.body.error).toBe('NOT_A_DRAFT');
  });

  it('requests reach MOI only through the citizen portal, with the ID number from the session', async () => {
    const direct = await request(INST).post('/moi/registrations/requests').send({ requesterNid: NID.A_MOTHER });
    expect(direct.status).toBe(403);
    expect(direct.body.error).toBe('GATEWAY_SIGNATURE_REQUIRED');
    const byMoh = await request(GW).post(route('MOI', 'CIVIL_REGISTRY', 'requestBirthRegistration')).set(as('MOH', 'BIRTH_NOTIFY')).send({ requesterNid: NID.A_MOTHER });
    expect(byMoh.status).toBe(403);
    const pullByPortal = await request(GW).get(route('MOH', 'BIRTH_NOTIFY', 'findBirthNotices', NID.A_MOTHER)).set(as('PORTAL', 'CITIZEN_SERVICES'));
    expect(pullByPortal.status).toBe(403); // only MOI may pull notices from MoH
    // CamDigiKey is identity only: it can no longer ask on anyone's behalf.
    const byCdk = await request(GW).post(route('MOI', 'CIVIL_REGISTRY', 'requestBirthRegistration')).set(as('CAMDIGIKEY', 'IDENTITY')).send({ requesterNid: NID.A_MOTHER });
    expect([byCdk.status, byCdk.body.error]).toEqual([403, 'ACCESS_DENIED']);
    const named = await request(INST).post('/portal/me/birth-requests').set(await portalLogin(NID.STRANGER)).send({ requesterNid: NID.A_MOTHER });
    // The browser cannot say who is asking: a requesterNid it sends is ignored, and the stranger asks as themself.
    expect(named.status).toBe(404);
    expect(named.body.error).toBe('NO_BIRTH_NOTICE');
    expect((await request(INST).post('/portal/me/birth-requests')).status).toBe(401);
  });
});

describe('first national ID card', () => {
  const GDI = as('GDI', 'ID_REGISTRY');
  const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

  it('GDI issues it (a parent approved); the teen then opens CamDigiKey with the card, signs in to the portal, and from then on only the teen decides', async () => {
    const fields = ['kidc', 'lastNameKh', 'firstNameKh', 'lastNameEn', 'firstNameEn', 'gender', 'dob', 'placeOfBirth', 'residenceAtBirth'];
    const t = (await consent('GDI', 'NATIONAL_ID_APPLICATION', fields, S.D.kidc, { nid: NID.D_FATHER })).body.consentToken;
    const app = (await request(INST).post('/gdi/id-applications').send({ rootRecordId: S.D.kidc, consentToken: t }).expect(201)).body.application;
    expect(app.status).toBe('AWAITING_BIOMETRICS');
    await request(INST).post(`/gdi/id-applications/${app.id}/issue`).send({ heightCm: 40 }).expect(400);

    const issued = (await request(INST).post(`/gdi/id-applications/${app.id}/issue`).send(FIRST_CARD_D).expect(201)).body.application;
    expect(issued.status).toBe('ISSUED');
    const card = issued.card;
    expect(card.nid).toMatch(/^\d{9}$/);
    expect(issued.nid).toBe(card.nid);
    const today = todayIct();
    expect(card).toMatchObject({
      lastNameKh: S.D.lastNameKh,
      firstNameKh: S.D.firstNameKh,
      lastNameEn: S.D.lastNameEn,
      firstNameEn: S.D.firstNameEn,
      gender: S.D.gender,
      dob: S.D.dob,
      heightCm: FIRST_CARD_D.heightCm,
      distinguishingMarks: FIRST_CARD_D.distinguishingMarks,
      issuedDate: today,
      expiredDate: nationalIdExpiry(today),
    });
    expect(card.address.code).toBe(VILLAGES[S.D.communeCode]);
    expect(card.mrz).toEqual(nationalIdMrz(card));
    // One card per person.
    const again = await request(INST).post(`/gdi/id-applications/${app.id}/issue`).send(FIRST_CARD_D);
    expect(again.status).toBe(409);

    // national_id.issued: the KYC check knows the new card.
    const details = {
      idNumber: card.nid,
      firstNameKh: card.firstNameKh,
      lastNameKh: card.lastNameKh,
      firstNameEn: card.firstNameEn,
      lastNameEn: card.lastNameEn,
      gender: card.gender,
      dob: card.dob,
      issuedDate: card.issuedDate,
      expiredDate: card.expiredDate,
    };
    const kyc = await waitFor(async () => {
      const r = await request(GW).post(route(CAMDIGIKEY_KYC.member, CAMDIGIKEY_KYC.subsystem, 'info-v2.1')).set(GDI).send(details);
      return r.body.data?.score === 100 ? r.body : null;
    });
    expect(kyc?.data).toEqual({ idNumber: card.nid, score: 100, incorrectFields: [] });

    // He opens CamDigiKey with the card: wrong details are refused; the account is linked to his birth record.
    const wrong = await request(INST).post('/camdigikey/register').send({ ...details, dob: '2000-01-01' });
    expect(wrong.status).toBe(422);
    expect(wrong.body).toMatchObject({ error: 'IDENTITY_NOT_VERIFIED', details: { incorrectFields: ['dob'] } });
    const reg = (await request(INST).post('/camdigikey/register').send(details).expect(201)).body;
    expect(reg.user).toMatchObject({ id: `U-${card.nid}`, nid: card.nid, rootRecordId: S.D.kidc, kind: 'YOUNG_PERSON' });
    await request(INST).post('/camdigikey/register').send(details).expect(409);
    const mine = await request(INST).get('/camdigikey/me/id-card').set(bearer(reg.sessionToken)).expect(200);
    expect(mine.body.card).toEqual(card);

    // Registered with CamDigiKey but not yet in the portal: his father still decides there.
    const before = await request(GW)
      .post(route('PORTAL', 'CITIZEN_SERVICES', 'createConsentRequest'))
      .set(GDI)
      .send({ purpose: 'NATIONAL_ID_APPLICATION', fields: ['lastNameKh'], subjectRootRecordId: S.D.kidc })
      .expect(201);
    expect(before.body.approverRule).toBe('GUARDIAN');
    // He signs in to the portal with CamDigiKey; his portal account is linked to his birth record.
    const teenPortal = await portalLogin(card.nid);
    expect((await request(INST).get('/portal/me').set(teenPortal).expect(200)).body).toMatchObject({ nid: card.nid, rootRecordId: S.D.kidc });
    // From now on only he decides: his father is refused, he approves himself (also the request made just before).
    const father = await consent('GDI', 'NATIONAL_ID_APPLICATION', ['lastNameKh'], S.D.kidc, { nid: NID.D_FATHER });
    expect(father.status).toBe(403);
    expect(father.body.error).toBe('SUBJECT_MUST_APPROVE');
    const teen = await consent('GDI', 'NATIONAL_ID_APPLICATION', ['lastNameKh'], S.D.kidc, { nid: card.nid });
    expect(teen.status).toBe(200);
    expect(teen.body.approverRole).toBe('SUBJECT');
    const fatherOld = await request(INST).post(`/portal/consent-requests/${before.body.id}/approve`).set(await portalLogin(NID.D_FATHER));
    expect(fatherOld.body.error).toBe('SUBJECT_MUST_APPROVE');
    await request(INST).post(`/portal/consent-requests/${before.body.id}/approve`).set(teenPortal).expect(200);
    // And he is in the register the hospital checks (he can be named as a parent one day).
    const found = await request(INST).get(`/moh/parents/${card.nid}`).expect(200);
    expect(found.body.firstNameEn).toBe(S.D.firstNameEn);
  });

  it('a card in the register carries height, marks, validity and machine-readable lines (CamDigiKey and the portal show it to its holder)', async () => {
    const c = CITIZENS.find((x) => x.nid === NID.C_MOTHER)!;
    const login = (await request(INST).post('/camdigikey/login').send({ nid: c.nid }).expect(200)).body;
    const { card } = (await request(INST).get('/camdigikey/me/id-card').set(bearer(login.sessionToken)).expect(200)).body;
    expect(card).toMatchObject({ nid: c.nid, heightCm: c.heightCm, distinguishingMarks: c.distinguishingMarks, issuedDate: c.issuedDate, expiredDate: c.expiredDate });
    expect(card.mrz.map((l: string) => l.length)).toEqual([30, 30, 30]);
    expect(card.mrz[0]).toMatch(new RegExp(`^IDKHM${c.nid}\\d<{15}$`));
    const inPortal = (await request(INST).get('/portal/me/id-card').set(await portalLogin(c.nid)).expect(200)).body.card;
    expect(inPortal).toEqual(card);
  });

  it('CamDigiKey opens an account only with a known ID card that has none yet', async () => {
    const c = CITIZENS.find((x) => x.nid === NID.A_MOTHER)!;
    const details = { idNumber: c.nid, firstNameKh: c.firstNameKh, lastNameKh: c.lastNameKh, firstNameEn: c.firstNameEn, lastNameEn: c.lastNameEn, gender: c.gender, dob: c.dob, issuedDate: c.issuedDate, expiredDate: c.expiredDate };
    const again = await request(INST).post('/camdigikey/register').send(details);
    expect(again.status).toBe(409);
    expect(again.body.error).toBe('ALREADY_EXISTS');
    const unknown = await request(INST).post('/camdigikey/register').send({ ...details, idNumber: '999999999' });
    expect(unknown.status).toBe(422);
    expect(unknown.body).toMatchObject({ error: 'IDENTITY_NOT_VERIFIED', details: { incorrectFields: ['idNumber'] } });
  });

  it('only GDI may register a card, and only for a 15+ subject; only CamDigiKey or the portal may read one', async () => {
    const register = (kidc: string) => route('MOI', 'CIVIL_REGISTRY', 'registerNationalId', kidc);
    const school = await request(GW).post(register(S.E.kidc)).set(MOEYS).send({ heightCm: 160 });
    expect(school.status).toBe(403);
    expect(school.body.error).toBe('ACCESS_DENIED');
    const child = await request(GW).post(register(S.C.kidc)).set(GDI).send({ heightCm: 120 });
    expect(child.status).toBe(422);
    expect(child.body.error).toBe('SUBJECT_TOO_YOUNG');
    const read = await request(GW).get(route('MOI', 'CIVIL_REGISTRY', 'getIdCard', NID.C_MOTHER)).set(GDI);
    expect(read.status).toBe(403);
    const direct = await request(INST).post(`/moi/records/${S.E.kidc}/national-id`).send({ heightCm: 160 });
    expect(direct.status).toBe(403);
    expect(direct.body.error).toBe('GATEWAY_SIGNATURE_REQUIRED');
  });
});

describe('audit', () => {
  it('records every access for the family view', async () => {
    const res = await request(GW).get(`/audit?subject=${S.C.kidc}`).expect(200);
    const statuses = res.body.map((r: { status: string; detail: string | null }) => `${r.status}:${r.detail ?? ''}`);
    expect(statuses).toEqual(expect.arrayContaining(['DENIED:CONSENT_REQUIRED', 'OK:']));
    expect(res.body.every((r: { requestId: string }) => !!r.requestId)).toBe(true);
  });

  it('is a hash chain: every entry links to the one before, and each message shows its X-Road headers', async () => {
    const chain = await request(GW).get('/exchange/chain').expect(200);
    expect(chain.body).toMatchObject({ intact: true, brokenAtSeq: null });
    expect(chain.body.entries).toBeGreaterThan(10);
    expect(chain.body.headHash).toMatch(/^[0-9a-f]{64}$/);

    const feed = await request(GW).get('/exchange/feed?limit=50').expect(200);
    const read = feed.body.find((r: { service: string; status: string }) => r.service.endsWith('/getRecord') && r.status === 'OK');
    expect(read).toBeDefined();
    expect(read.signed).toBe(true);
    const detail = await request(GW).get(`/exchange/requests/${read.requestId}`).expect(200);
    const d = detail.body[0];
    expect(d.requestHeaders['X-Road-Client']).toMatch(/^CAMBODIA\/GOV\/[A-Z]+\//);
    expect(d.requestHeaders['X-Road-Service']).toBe('CAMBODIA/GOV/MOI/CIVIL_REGISTRY/getRecord');
    expect(d.requestHeaders['X-Consent-Token']).toMatch(/^jti=[0-9a-f-]{8}… \(citizen portal\)$/);
    expect(d.chain).toMatchObject({ verified: true });
    expect(d.chain.hash).toMatch(/^[0-9a-f]{64}$/);
    // Values never leave the private log: the detail carries field names only.
    expect(JSON.stringify(d)).not.toContain(S.C.kidc);
  });
});
