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

/** A fresh CamDigiKey identity assertion for the portal: to sign in, or as the informant's confirmation on submit. */
const assertionFor = async (nid: string) =>
  (await request(INST).post('/camdigikey/me/identity-assertion').set(await cdkLogin(nid)).expect(200)).body.identityAssertion as string;

/** Sign in to the citizen portal with CamDigiKey: CamDigiKey's identity assertion → the portal's own session. */
async function portalLogin(nid: string) {
  const session = await request(INST).post('/portal/sessions').send({ assertion: await assertionFor(nid) }).expect(201);
  return { authorization: `Bearer ${session.body.sessionToken}` };
}

/**
 * Each new notice of a mother is born on another day, 6+ days ago (same mother + same birth date = a suspected
 * duplicate at the commune; the seeded notices are 2, 4 and 25 days old).
 */
const birthDays = new Map<string, number>();
const bornAt = (motherNid: string) => {
  const d = birthDays.get(motherNid) ?? 6;
  birthDays.set(motherNid, d + 1);
  return new Date(Date.now() - d * 86_400_000).toISOString();
};

type ChildNames = { lastNameKh: string; firstNameKh: string; lastNameEn: string; firstNameEn: string };
type Notice = Record<string, unknown> & { motherNid: string };

/** The hospital saves the notice (it stays at MoH; MoI receives only the birth signal) and prints the slip (ref + QR). */
async function hospitalNotice(notice: Notice) {
  const n = await request(INST).post('/moh/notifications').send({ birthDatetime: bornAt(notice.motherNid), ...notice }).expect(201);
  return n.body as { notification: { id: string; status: string; birthAt: string; placeOfDeliveryCode: string; parentsResidence: unknown }; reference: string; signalled: boolean };
}

/** The parent starts the request in the portal with the slip's reference: MoI pulls the notice (MOH) and the parents (GDI). */
async function startRequest(notice: Notice, requesterNid: string) {
  const n = await hospitalNotice(notice);
  const auth = await portalLogin(requesterNid);
  const preview = (await request(INST).post('/portal/me/birth-requests').set(auth).send({ noticeRef: n.reference }).expect(200)).body;
  return { notice: n, regId: preview.registrationId as string, preview, auth };
}

/** The parent types the child's name, then submits: that is the informant's confirmation (a fresh CamDigiKey assertion). */
async function fillAndSubmit(regId: string, auth: { authorization: string }, nid: string, names: ChildNames) {
  await request(INST).patch(`/portal/me/birth-requests/${regId}`).set(auth).send(names).expect(200);
  return (await request(INST).post(`/portal/me/birth-requests/${regId}/submit`).set(auth).send({ assertion: await assertionFor(nid) }).expect(200)).body;
}

/** The whole confirmed flow: notice → request → name → confirm → the clerk approves. Returns the approval (KIDC, QR …). */
async function registerBirth(notice: Notice, parentNid: string, names: ChildNames) {
  const { regId, auth } = await startRequest(notice, parentNid);
  await fillAndSubmit(regId, auth, parentNid, names);
  return { ...(await request(INST).post(`/moi/registrations/${regId}/approve`).expect(200)).body, regId };
}

/** A baby girl for family E (parents live in Wat Phnom; their family book is FB-120202-0064 when the feature is on). */
const BIRTH_E = {
  hospitalId: CALMETTE.id,
  motherNid: NID.E_MOTHER,
  fatherNid: NID.E_FATHER,
  childGender: 'F',
  parentsResidence: { provinceCode: '12', districtCode: '1202', communeCode: WAT_PHNOM, villageCode: VILLAGES[WAT_PHNOM] },
  birthWeightGrams: 3050,
};
const NAMES_E: ChildNames = { lastNameKh: 'ទេព', firstNameKh: 'វិច្ឆិកា', lastNameEn: 'TEP', firstNameEn: 'VICHHEKA' };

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
  it('hospital → request → name → confirm with CamDigiKey → the clerk approves → KIDC + QR (minimal answer)', async () => {
    const { notice, regId, preview, auth } = await startRequest(S.births.A, NID.A_MOTHER);
    expect(notice.reference).toMatch(/^BN-[0-9A-Z]{8}$/);
    expect(preview).toMatchObject({ status: 'DRAFT_UNSUBMITTED', canEdit: true, canSubmit: false, route: 'ONLINE_REQUEST' });
    // A browser cannot confirm directly at MOI: only the citizen portal (via the gateway) may.
    const direct = await request(INST).post(`/moi/birth-requests/${regId}/submit`).send({ requesterNid: NID.A_MOTHER, confirmation: { method: 'CAMDIGIKEY', ref: 'x' } });
    expect(direct.status).toBe(403);
    const submitted = await fillAndSubmit(regId, auth, NID.A_MOTHER, S.childNames.A);
    expect(submitted).toMatchObject({ status: 'SUBMITTED', confirmation: { method: 'CAMDIGIKEY' } });
    const c = await request(INST).post(`/moi/registrations/${regId}/approve`).expect(200);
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

    const { notice, preview, regId, auth } = await startRequest(
      { hospitalId: CALMETTE.id, motherNid: NID.C_MOTHER, fatherNid: NID.C_FATHER, childGender: 'M', parentsResidence, birthWeightGrams: 3100 },
      NID.C_MOTHER,
    );
    // MoH keeps the place of delivery (the hospital's village in Wat Phnom) …
    expect(notice.notification).toMatchObject({ placeOfDeliveryCode: CALMETTE.placeCode, parentsResidence });
    // … and the request goes to the parents' sangkat.
    expect(preview.commune).toEqual({ code: TONLE_BASAK, nameKh: 'សង្កាត់ទន្លេបាសាក់', nameEn: 'Tonle Basak' });

    const inbox = async (commune: string) =>
      (await request(INST).get('/moi/registrations').query({ commune }).expect(200)).body.map((r: { registrationId: string }) => r.registrationId);
    // Not submitted yet: the parent's own draft, not in any commune inbox.
    expect(await inbox(TONLE_BASAK)).not.toContain(regId);
    await fillAndSubmit(regId, auth, NID.C_MOTHER, { lastNameKh: 'ហេង', firstNameKh: 'វិសាល', lastNameEn: 'HENG', firstNameEn: 'VISAL' });
    expect(await inbox(TONLE_BASAK)).toContain(regId);
    expect(await inbox(WAT_PHNOM)).not.toContain(regId);

    const reg = await request(INST).get(`/moi/registrations/${regId}`).expect(200);
    expect(reg.body.fields).toMatchObject({ placeOfBirthCode: '12010103', residenceVillageCode: '12010103', communeCode: TONLE_BASAK, districtCode: '1201', provinceCode: '12' });
    expect(reg.body.placeOfBirth.commune).toBe('សង្កាត់ទន្លេបាសាក់');
    expect(reg.body.notified.placeOfDeliveryCode).toBe(CALMETTE.placeCode); // shown to the clerk only

    const c = await request(INST).post(`/moi/registrations/${regId}/approve`).expect(200);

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

  it('the clerk cannot change hospital or identity data; a name that breaks a rule is refused without saving', async () => {
    const { regId: id, auth } = await startRequest(S.births.B, NID.B_MOTHER);
    await fillAndSubmit(id, auth, NID.B_MOTHER, S.childNames.B);
    // Sex comes from the hospital notice (MOH), the mother's identity from the national ID register (GDI).
    const sex = await request(INST).patch(`/moi/registrations/${id}`).send({ gender: 'M' });
    expect(sex.status).toBe(422);
    expect(sex.body).toMatchObject({ error: 'FIELD_OWNED_BY_MOH', details: { field: 'gender', owner: 'MOH' } });
    const mother = await request(INST).patch(`/moi/registrations/${id}`).send({ mother: { dob: '2014-01-01' } });
    expect(mother.status).toBe(422);
    expect(mother.body).toMatchObject({ error: 'FIELD_OWNED_BY_GDI' });
    const bad = await request(INST).patch(`/moi/registrations/${id}`).send({ lastNameEn: 'KHAN' });
    expect(bad.status).toBe(422);
    expect(bad.body.details.issues.map((i: { code: string }) => i.code)).toContain('NAME_ROMANISATION_MISMATCH');
    const after = await request(INST).get(`/moi/registrations/${id}`).expect(200);
    expect(after.body).toMatchObject({ status: 'SUBMITTED', fields: { gender: 'F', lastNameEn: 'CHAN', firstNameEn: 'SOPHEA' } });
  });
});

describeMvp('MVP scope: the family book is switched off (FEATURE_FAMILY_BOOK=false)', () => {
  it('MOI registers a birth without calling the commune police; its services and routes do not exist', async () => {
    const health = (await request(INST).get('/health').expect(200)).body;
    expect(health.features).toMatchObject({ familyBook: false });
    expect(health.modules).not.toContain('commune-police');
    expect((await request(GW).get('/health').expect(200)).body.features).toMatchObject({ familyBook: false });
    const registry = (await request(GW).get('/registry').expect(200)).body;
    expect(registry.members.map((m: { code: string }) => m.code)).not.toContain('COMMUNE_POLICE');
    expect(JSON.stringify([registry.services, registry.acl])).not.toMatch(/COMMUNE_POLICE|family-book/);

    // The birth is registered as before; MOI does not call family-book-member-add.
    const c = await registerBirth(BIRTH_E, NID.E_MOTHER, NAMES_E);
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
    const c = await registerBirth(BIRTH_E, NID.E_MOTHER, NAMES_E);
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
    const c = await registerBirth(S.births.B, NID.B_MOTHER, { ...S.childNames.B, firstNameKh: 'រតនា', firstNameEn: 'RATANA' });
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

describe('Confirmed Flow 1: getting a birth certificate', () => {
  type FeedRow = { service: string; clientMember: string; providerMember: string; status: string; fieldsSent: string[] };
  const feed = async () => (await request(GW).get('/exchange/feed').query({ limit: 500 }).expect(200)).body as FeedRow[];
  const signals = async (commune: string) =>
    (await request(INST).get('/moi/birth-signals').query({ commune }).expect(200)).body as Array<{ noticeRef: string; daysSinceBirth: number; remind: boolean; late: boolean; reminderChannel: string | null }>;
  const DALIN_2: ChildNames = { lastNameKh: 'ហេង', firstNameKh: 'ចន្ទ្រា', lastNameEn: 'HENG', firstNameEn: 'CHANTREA' };

  it('the hospital sends MoI only a birth signal (ref, residence commune, birth date); MoI keeps it as an unclaimed notice', async () => {
    const n = await hospitalNotice(S.births.B);
    expect(n).toMatchObject({ signalled: true, reference: expect.stringMatching(/^BN-[0-9A-Z]{8}$/) });
    expect(n.notification).not.toHaveProperty('moiDraft');
    const row = (await feed()).find((r) => r.service === 'MOI/CIVIL_REGISTRY/sendBirthSignal' && r.status === 'OK');
    expect(row).toMatchObject({ clientMember: 'MOH', providerMember: 'MOI' });
    expect([...row!.fieldsSent].sort()).toEqual(['birthDate', 'noticeRef', 'residenceCommuneCode']);
    expect((await signals(WAT_PHNOM)).map((x) => x.noticeRef)).toContain(n.reference);
    // Nothing reaches the commune inbox until a parent submits; a signal with a name or an ID number is refused.
    const inbox = (await request(INST).get('/moi/registrations').query({ commune: WAT_PHNOM }).expect(200)).body as Array<{ notificationRef: string | null }>;
    expect(inbox.some((r) => r.notificationRef === n.reference)).toBe(false);
    const withNid = await request(GW).post(route('MOI', 'CIVIL_REGISTRY', 'sendBirthSignal')).set(as('MOH', 'BIRTH_NOTIFY')).send({ noticeRef: 'BN-ZZZZ0001', residenceCommuneCode: WAT_PHNOM, birthDate: todayIct(), motherNid: NID.B_MOTHER });
    expect([400, 422]).toContain(withNid.status);
    // MoH can no longer push a draft, and nobody but MOH sends birth signals.
    expect((await request(GW).post(route('MOI', 'CIVIL_REGISTRY', 'createDraft')).set(as('MOH', 'BIRTH_NOTIFY')).send({})).status).toBeGreaterThanOrEqual(403);
    expect((await request(GW).post(route('MOI', 'CIVIL_REGISTRY', 'sendBirthSignal')).set(as('PORTAL', 'CITIZEN_SERVICES')).send({})).status).toBe(403);
  });

  it('happy path (seeded BN-RDY00001): preview with MOH and GDI data read-only → name → confirm → approved with no second confirmation', async () => {
    const ref = 'BN-RDY00001';
    expect((await signals(TONLE_BASAK)).find((x) => x.noticeRef === ref)).toMatchObject({ remind: false, late: false });
    // Only a parent named on the notice can open it.
    const stranger = await request(INST).post('/portal/me/birth-requests').set(await portalLogin(NID.STRANGER)).send({ noticeRef: ref });
    expect(stranger.status).toBe(404);
    const auth = await portalLogin(NID.C_MOTHER);
    const preview = (await request(INST).post('/portal/me/birth-requests').set(auth).send({ noticeRef: ref }).expect(200)).body;
    const regId = preview.registrationId as string;
    expect(preview).toMatchObject({
      status: 'DRAFT_UNSUBMITTED',
      noticeRef: ref,
      notice: { source: 'MOH', live: true, childGender: 'F', birthWeightGrams: 3100, placeOfDelivery: { hospitalId: 'H-PP-001' } },
      parents: { mother: { source: 'GDI', found: true, idNumber: NID.C_MOTHER }, father: { source: 'GDI', found: true, idNumber: NID.C_FATHER } },
      child: { lastNameKh: '', firstNameKh: '', lastNameEn: '', firstNameEn: '' },
      commune: { code: TONLE_BASAK },
      canSubmit: false,
    });
    // Starting again (or the father opening it) gives the same request.
    expect((await request(INST).post('/portal/me/birth-requests').set(auth).send({ noticeRef: ref.toLowerCase() }).expect(200)).body.registrationId).toBe(regId);
    expect((await request(INST).get(`/portal/me/birth-requests/${regId}`).set(await portalLogin(NID.C_FATHER)).expect(200)).body.registrationId).toBe(regId);

    // The parent cannot change hospital or identity data: the answer names the owner.
    for (const [body, owner] of [
      [{ gender: 'M' }, 'FIELD_OWNED_BY_MOH'],
      [{ birthWeightGrams: 2000 }, 'FIELD_OWNED_BY_MOH'],
      [{ birthAt: new Date().toISOString() }, 'FIELD_OWNED_BY_MOH'],
      [{ mother: { lastNameKh: 'x' } }, 'FIELD_OWNED_BY_GDI'],
    ] as const) {
      const res = await request(INST).patch(`/portal/me/birth-requests/${regId}`).set(auth).send(body);
      expect(res.status).toBe(422);
      expect(res.body.error).toBe(owner);
    }
    // Not submittable without the child's name.
    const early = await request(INST).post(`/portal/me/birth-requests/${regId}/submit`).set(auth).send({ assertion: await assertionFor(NID.C_MOTHER) });
    expect(early.status).toBe(422);

    await request(INST).patch(`/portal/me/birth-requests/${regId}`).set(auth).send(DALIN_2).expect(200);
    const assertion = await assertionFor(NID.C_MOTHER);
    // Someone else's CamDigiKey cannot confirm for her.
    const other = await request(INST).post(`/portal/me/birth-requests/${regId}/submit`).set(auth).send({ assertion: await assertionFor(NID.C_FATHER) });
    expect(other.status).toBe(403);
    const sub = (await request(INST).post(`/portal/me/birth-requests/${regId}/submit`).set(auth).send({ assertion }).expect(200)).body;
    expect(sub).toMatchObject({ status: 'SUBMITTED', confirmation: { method: 'CAMDIGIKEY', confirmedAt: expect.any(String) }, canEdit: false });
    // The same confirmation cannot be used twice; the submitted request is no longer editable.
    expect((await request(INST).post(`/portal/me/birth-requests/${regId}/reconfirm`).set(auth).send({ assertion })).status).toBe(409);
    expect((await request(INST).patch(`/portal/me/birth-requests/${regId}`).set(auth).send({ firstNameEn: 'X' })).status).toBe(409);
    // The unclaimed notice is now claimed, and MOH knows.
    expect((await signals(TONLE_BASAK)).map((x) => x.noticeRef)).not.toContain(ref);

    const clerk = (await request(INST).get(`/moi/registrations/${regId}`).expect(200)).body;
    expect(clerk.lockedFields).toEqual(expect.arrayContaining(['gender', 'dob', 'birthAt', 'mother', 'father']));
    expect(clerk.autoChecks.map((c: { code: string; status: string }) => `${c.code}:${c.status}`)).toEqual([
      'NOTICE_VALID_AT_MOH:PASS',
      'IDS_VALID_AT_GDI:PASS',
      'WITHIN_30_DAYS:PASS',
      'NO_DUPLICATE:PASS',
      'MARRIAGE_RECORD:SKIPPED',
    ]);
    const ok = (await request(INST).post(`/moi/registrations/${regId}/approve`).expect(200)).body;
    expect(isValidKidc(ok.kidc)).toBe(true);
    expect(ok.qrToken).toEqual(expect.any(String));

    const mine = (await request(INST).get(`/portal/me/birth-requests/${regId}`).set(auth).expect(200)).body;
    expect(mine).toMatchObject({ status: 'CONFIRMED', kidc: ok.kidc, qrToken: expect.any(String), reconfirmation: null, clerkChanges: [] });
    const notes = (await request(INST).get('/portal/me/notifications').set(auth).expect(200)).body.notifications as Array<{ kind: string; link: string }>;
    expect(notes.find((x) => x.kind === 'BIRTH_REGISTERED')).toMatchObject({ link: `/portal?request=${regId}` });
    const moh = (await request(INST).get('/moh/notifications').expect(200)).body as Array<{ reference: string; status: string }>;
    expect(moh.find((x) => x.reference === ref)?.status).toBe('REGISTERED');

    // The gateway lane: MoI pulled the notice from MOH and the parents from GDI, and told MOH the status.
    const lane = (await feed()).filter((r) => r.status === 'OK').map((r) => `${r.clientMember}→${r.service}`);
    for (const step of ['MOI→MOH/BIRTH_NOTIFY/getBirthNotice', 'MOI→GDI/ID_REGISTRY/getParentIdentity', 'MOI→MOH/BIRTH_NOTIFY/setBirthNoticeStatus', 'PORTAL→MOI/CIVIL_REGISTRY/submitBirthRequest']) {
      expect(lane).toContain(step);
    }
  });

  it('a clerk change goes back to the parent once, with the old → new diff; the re-confirmation registers it', async () => {
    const { regId, auth } = await startRequest(S.births.B, NID.B_MOTHER);
    await fillAndSubmit(regId, auth, NID.B_MOTHER, S.childNames.B);
    const edited = (await request(INST).patch(`/moi/registrations/${regId}`).send({ firstNameEn: 'SOPHA' }).expect(200)).body;
    expect(edited).toMatchObject({ status: 'AWAITING_RECONFIRMATION', clerkChanges: [{ field: 'firstNameEn', old: 'SOPHEA', new: 'SOPHA' }] });
    // Nothing is registered behind the parent's back.
    const approve = await request(INST).post(`/moi/registrations/${regId}/approve`);
    expect(approve.status).toBe(409);
    expect(approve.body.error).toBe('AWAITING_RECONFIRMATION');

    const notes = (await request(INST).get('/portal/me/notifications').set(auth).expect(200)).body.notifications as Array<{ kind: string; link: string }>;
    expect(notes.find((x) => x.kind === 'BIRTH_REQUEST_RECONFIRM')).toMatchObject({ link: `/portal?request=${regId}` });
    for (const personal of ['SOPH', NID.B_MOTHER]) expect(JSON.stringify(notes)).not.toContain(personal); // a kind and a link only
    const shown = (await request(INST).get(`/portal/me/birth-requests/${regId}`).set(auth).expect(200)).body;
    expect(shown).toMatchObject({ status: 'AWAITING_RECONFIRMATION', clerkChanges: [{ field: 'firstNameEn', old: 'SOPHEA', new: 'SOPHA' }] });

    const done = (await request(INST).post(`/portal/me/birth-requests/${regId}/reconfirm`).set(auth).send({ assertion: await assertionFor(NID.B_MOTHER) }).expect(200)).body;
    expect(done).toMatchObject({ status: 'CONFIRMED', reconfirmation: { method: 'CAMDIGIKEY' }, kidc: expect.any(String) });
    const cert = (await request(INST).get(`/moi/clerk/records/${done.kidc}/certificate`).expect(200)).body;
    expect(cert.record).toMatchObject({ firstNameEn: 'SOPHA', lastNameEn: 'CHAN' });
    // Once is enough: no second re-confirmation.
    expect((await request(INST).post(`/portal/me/birth-requests/${regId}/reconfirm`).set(auth).send({ assertion: await assertionFor(NID.B_MOTHER) })).status).toBe(409);
  });

  it('hospital data is corrected by the hospital (seeded BN-FIX00303, born 03:15 instead of 13:15): report → MOH corrects → the preview re-pulls it', async () => {
    const ref = 'BN-FIX00303';
    const auth = await portalLogin(NID.D_MOTHER);
    const start = (await request(INST).post('/portal/me/birth-requests').set(auth).send({ noticeRef: ref }).expect(200)).body;
    const regId = start.registrationId as string;
    expect(start.notice).toMatchObject({ version: 1, birthAt: expect.stringContaining('T20:15:00') }); // 03:15 ICT = 20:15Z the day before
    await request(INST).patch(`/portal/me/birth-requests/${regId}`).set(auth).send({ lastNameKh: 'ពេជ្រ', firstNameKh: 'ស្រីនិច', lastNameEn: 'PICH', firstNameEn: 'SREYNICH' }).expect(200);

    // រាយការណ៍កំហុស: a correction request at MOH (via CamDX); the parent cannot submit until the hospital answers.
    const report = await request(INST).post(`/portal/me/birth-requests/${regId}/report-mistake`).set(auth).send({ field: 'birthAt', note: 'The baby was born at 13:15, not 03:15' }).expect(201);
    expect(report.body).toMatchObject({ field: 'birthAt', status: 'OPEN' });
    const waiting = (await request(INST).get(`/portal/me/birth-requests/${regId}`).set(auth).expect(200)).body;
    expect(waiting).toMatchObject({ canSubmit: false, notice: { corrections: [expect.objectContaining({ field: 'birthAt', status: 'OPEN' })] } });
    const blocked = await request(INST).post(`/portal/me/birth-requests/${regId}/submit`).set(auth).send({ assertion: await assertionFor(NID.D_MOTHER) });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error).toBe('HOSPITAL_CORRECTION_OPEN');

    const panel = (await request(INST).get('/moh/correction-requests').expect(200)).body as Array<{ id: string; noticeRef: string; status: string; currentValue: string }>;
    const cr = panel.find((x) => x.noticeRef === ref && x.status === 'OPEN')!;
    expect(cr).toBeDefined();
    const fixedAt = new Date(Date.parse(start.notice.birthAt) + 10 * 3_600_000).toISOString();
    await request(INST).post(`/moh/correction-requests/${cr.id}/resolve`).send({ value: fixedAt }).expect(200);

    const after = (await request(INST).get(`/portal/me/birth-requests/${regId}`).set(auth).expect(200)).body;
    expect(after.notice).toMatchObject({ version: 2, birthAt: fixedAt, corrections: [expect.objectContaining({ status: 'CORRECTED' })] });
    expect(after.canSubmit).toBe(true);
    await request(INST).post(`/portal/me/birth-requests/${regId}/submit`).set(auth).send({ assertion: await assertionFor(NID.D_MOTHER) }).expect(200);
    // The clerk cannot change it either.
    expect((await request(INST).patch(`/moi/registrations/${regId}`).send({ dob: '2026-01-01' })).body.error).toBe('FIELD_OWNED_BY_MOH');
    const ok = (await request(INST).post(`/moi/registrations/${regId}/approve`).expect(200)).body;
    expect(isValidKidc(ok.kidc)).toBe(true);
    const lane = (await feed()).filter((r) => r.status === 'OK').map((r) => `${r.clientMember}→${r.service}`);
    expect(lane).toContain('PORTAL→MOH/BIRTH_NOTIFY/reportBirthNoticeMistake');
  });

  it('commune office: the clerk opens the same form for the parent at the counter; the informant confirms with a thumbprint', async () => {
    const n = await hospitalNotice(BIRTH_E);
    const start = (await request(INST).post('/moi/registrations/office-requests').send({ informantNid: NID.E_MOTHER, noticeRef: n.reference }).expect(201)).body;
    const regId = start.registrationId as string;
    expect(start).toMatchObject({ channel: 'COMMUNE_OFFICE', status: 'DRAFT_UNSUBMITTED', notice: { source: 'MOH' } });
    expect((await request(INST).patch(`/moi/registrations/office-requests/${regId}`).send({ gender: 'M' })).body.error).toBe('FIELD_OWNED_BY_MOH');
    await request(INST).patch(`/moi/registrations/office-requests/${regId}`).send({ ...NAMES_E, firstNameKh: 'ស្រីពៅ', firstNameEn: 'SREYPOV' }).expect(200);
    expect((await request(INST).post(`/moi/registrations/office-requests/${regId}/submit`).send({})).status).toBe(400); // no thumbprint, no submission
    const sub = (await request(INST).post(`/moi/registrations/office-requests/${regId}/submit`).send({ thumbprint: true }).expect(200)).body;
    expect(sub).toMatchObject({ status: 'SUBMITTED', confirmation: { method: 'THUMBPRINT' } });
    const ok = (await request(INST).post(`/moi/registrations/${regId}/approve`).expect(200)).body;
    expect(isValidKidc(ok.kidc)).toBe(true);
  });

  it('commune office, parent with a phone: told in the portal, and re-confirms there with CamDigiKey (no second trip)', async () => {
    const auth = await portalLogin(NID.E_MOTHER); // she has a portal account
    const n = await hospitalNotice(BIRTH_E);
    const regId = (await request(INST).post('/moi/registrations/office-requests').send({ informantNid: NID.E_MOTHER, noticeRef: n.reference }).expect(201)).body.registrationId as string;
    await request(INST).patch(`/moi/registrations/office-requests/${regId}`).send({ ...NAMES_E, firstNameKh: 'ស្រីនីត', firstNameEn: 'SREYNIT' }).expect(200);
    await request(INST).post(`/moi/registrations/office-requests/${regId}/submit`).send({ thumbprint: true }).expect(200);
    // The office request is in her portal too.
    expect((await request(INST).get('/portal/me/birth-requests').set(auth).expect(200)).body.requests).toEqual(
      expect.arrayContaining([expect.objectContaining({ registrationId: regId, channel: 'COMMUNE_OFFICE' })]),
    );
    // The clerk changes the Latin spelling: she is told in the portal and re-confirms with CamDigiKey, from home.
    await request(INST).patch(`/moi/registrations/${regId}`).send({ firstNameEn: 'SREYNITH' }).expect(200);
    const notes = async () => ((await request(INST).get('/portal/me/notifications').set(auth).expect(200)).body.notifications as { kind: string; link: string }[]).filter((x) => x.link === `/portal?request=${regId}`);
    expect((await notes()).map((x) => x.kind)).toEqual(['BIRTH_REQUEST_RECONFIRM']);
    const done = (await request(INST).post(`/portal/me/birth-requests/${regId}/reconfirm`).set(auth).send({ assertion: await assertionFor(NID.E_MOTHER) }).expect(200)).body;
    expect(done).toMatchObject({ status: 'CONFIRMED', channel: 'COMMUNE_OFFICE', confirmation: { method: 'THUMBPRINT' }, reconfirmation: { method: 'CAMDIGIKEY' }, kidc: expect.any(String) });
    expect((await notes()).map((x) => x.kind).sort()).toEqual(['BIRTH_REGISTERED', 'BIRTH_REQUEST_RECONFIRM']);
  });

  it('commune office without the slip: the mother’s ID number + birth date + hospital find the notice, for a parent only', async () => {
    const n = await hospitalNotice(BIRTH_E);
    const birthDate = new Date(Date.parse(n.notification.birthAt) + 7 * 3_600_000).toISOString().slice(0, 10); // ICT date
    const match = { motherNid: NID.E_MOTHER, birthDate, hospitalId: BIRTH_E.hospitalId };
    // Someone who is not a parent on the notice gets nothing, even with the right details.
    expect((await request(INST).post('/moi/registrations/office-requests').send({ informantNid: NID.STRANGER, match })).status).toBe(404);
    // Another hospital: no notice.
    expect((await request(INST).post('/moi/registrations/office-requests').send({ informantNid: NID.E_MOTHER, match: { ...match, hospitalId: 'H-SR-001' } })).status).toBe(404);
    const start = (await request(INST).post('/moi/registrations/office-requests').send({ informantNid: NID.E_MOTHER, match }).expect(201)).body;
    expect(start).toMatchObject({ noticeRef: n.reference, channel: 'COMMUNE_OFFICE', status: 'DRAFT_UNSUBMITTED', notice: { source: 'MOH' } });
    // The same notice again (slip or no slip) is the same request.
    const again = (await request(INST).post('/moi/registrations/office-requests').send({ informantNid: NID.E_MOTHER, noticeRef: n.reference }).expect(201)).body;
    expect(again.registrationId).toBe(start.registrationId);
  });

  it('a notice unclaimed 20+ days is highlighted; រំលឹក reaches the mother in the portal, or via the village chief without an account', async () => {
    // Seeded BN-OLD00025 (mother E, who has a portal account by now): a portal notification with a link only.
    const ref = 'BN-OLD00025';
    expect((await signals(WAT_PHNOM)).find((x) => x.noticeRef === ref)).toMatchObject({ daysSinceBirth: 25, remind: true, late: false });
    const mother = await portalLogin(NID.E_MOTHER);
    expect((await request(INST).post(`/moi/birth-signals/${ref}/remind`).expect(200)).body).toMatchObject({ noticeRef: ref, channel: 'PORTAL' });
    const notes = (await request(INST).get('/portal/me/notifications').set(mother).expect(200)).body.notifications;
    expect(notes).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'BIRTH_NOTICE_REMINDER', link: `/portal?notice=${ref}` })]));
    expect((await signals(WAT_PHNOM)).find((x) => x.noticeRef === ref)).toMatchObject({ reminderChannel: 'PORTAL' });

    // A mother with no ID card in the register has no CamDigiKey, so no portal account: contact via the village chief.
    const noCard = '100000099';
    const n = await request(INST).post('/moh/notifications').send({ ...BIRTH_E, motherNid: noCard, fatherNid: undefined, birthDatetime: new Date(Date.now() - 22 * 86_400_000).toISOString() }).expect(201);
    expect((await signals(WAT_PHNOM)).find((x) => x.noticeRef === n.body.reference)).toMatchObject({ daysSinceBirth: 22, remind: true });
    expect((await request(INST).post(`/moi/birth-signals/${n.body.reference}/remind`).expect(200)).body.channel).toBe('VILLAGE_CHIEF');
    const lane = (await feed()).filter((r) => r.status === 'OK').map((r) => `${r.clientMember}→${r.service}`);
    expect(lane).toEqual(expect.arrayContaining(['MOI→MOH/BIRTH_NOTIFY/remindBirthNotice', 'MOH→PORTAL/CITIZEN_SERVICES/notifyCitizen']));
  });

  it('more than 30 days after the birth: late registration (the birth declaration rules), not the online request', async () => {
    const old = new Date(Date.now() - 35 * 86_400_000).toISOString();
    const n = await request(INST).post('/moh/notifications').send({ ...S.births.A, birthDatetime: old }).expect(201);
    expect((await signals(TONLE_BASAK)).find((x) => x.noticeRef === n.body.reference)).toMatchObject({ late: true, remind: true });
    const res = await request(INST).post('/portal/me/birth-requests').set(await portalLogin(NID.A_MOTHER)).send({ noticeRef: n.body.reference });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ error: 'LATE_REGISTRATION', details: { route: 'BIRTH_DECLARATION', daysSinceBirth: 35 } });
  });

  it('no slip: the mother’s ID number + birth date + hospital find the notice', async () => {
    const birthDatetime = bornAt(NID.A_MOTHER);
    const n = await request(INST).post('/moh/notifications').send({ ...S.births.A, birthDatetime }).expect(201);
    const auth = await portalLogin(NID.A_MOTHER);
    const birthDate = new Date(Date.parse(birthDatetime) + 7 * 3_600_000).toISOString().slice(0, 10);
    const found = (await request(INST).post('/portal/me/birth-requests').set(auth).send({ match: { motherNid: NID.A_MOTHER, birthDate, hospitalId: CALMETTE.id } }).expect(200)).body;
    expect(found.noticeRef).toBe(n.body.reference);
    const wrong = await request(INST).post('/portal/me/birth-requests').set(auth).send({ match: { motherNid: NID.A_MOTHER, birthDate, hospitalId: 'H-SR-001' } });
    expect(wrong.status).toBe(404);
  });

  it('requests reach MOI only through the citizen portal, with the ID number from the session', async () => {
    const byMoh = await request(GW).post(route('MOI', 'CIVIL_REGISTRY', 'startBirthRequest')).set(as('MOH', 'BIRTH_NOTIFY')).send({ requesterNid: NID.A_MOTHER, noticeRef: 'BN-RDY00001' });
    expect(byMoh.status).toBe(403);
    const byCdk = await request(GW).post(route('MOI', 'CIVIL_REGISTRY', 'startBirthRequest')).set(as('CAMDIGIKEY', 'IDENTITY')).send({ requesterNid: NID.A_MOTHER, noticeRef: 'BN-RDY00001' });
    expect(byCdk.status).toBe(403);
    const pullByPortal = await request(GW).get(route('MOH', 'BIRTH_NOTIFY', 'getBirthNotice', 'BN-RDY00001')).set(as('PORTAL', 'CITIZEN_SERVICES'));
    expect(pullByPortal.status).toBe(403);
    const gdiByPortal = await request(GW).get(route('GDI', 'ID_REGISTRY', 'getParentIdentity', NID.A_MOTHER)).set(as('PORTAL', 'CITIZEN_SERVICES'));
    expect(gdiByPortal.status).toBe(403);
    // The browser cannot name someone else: requesterNid is not a field the portal accepts.
    const named = await request(INST).post('/portal/me/birth-requests').set(await portalLogin(NID.STRANGER)).send({ noticeRef: 'BN-RDY00001', requesterNid: NID.C_MOTHER });
    expect(named.status).toBe(400);
    expect((await request(INST).post('/portal/me/birth-requests').send({ noticeRef: 'BN-RDY00001' })).status).toBe(401);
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

describe('Flow 2: enrolling at school from the school’s QR form', () => {
  const FORM = 'EF-S-PP-003'; // Tonle Basak Primary School (grades 1–6)
  const SCHOOL = 'S-PP-003';
  type FeedRow = { service: string; clientMember: string; status: string; fieldsSent: string[] };
  const feed = async () => (await request(GW).get('/exchange/feed').query({ limit: 500 }).expect(200)).body as FeedRow[];
  const lane = async () => (await feed()).filter((r) => r.status === 'OK').map((r) => `${r.clientMember}→${r.service}`);
  const motherC = CITIZENS.find((c) => c.nid === NID.C_MOTHER)!;
  const clerkList = async () => (await request(INST).get('/moeys/enrollment-applications').query({ school: SCHOOL }).expect(200)).body as {
    id: string;
    rootRecordId: string;
    status: string;
    contactPhone: string | null;
    preview: Record<string, unknown> | null;
    fieldsReceived: string[];
  }[];
  const notes = async (auth: { authorization: string }) => (await request(INST).get('/portal/me/notifications').set(auth).expect(200)).body.notifications as { kind: string; link: string }[];

  it('the form comes from the school over CamDX; the parent sees her children filled from MoI and which she may pick', async () => {
    const auth = await portalLogin(NID.C_MOTHER);
    const res = (await request(INST).get(`/portal/me/school-forms/${FORM}`).set(auth).expect(200)).body;
    expect(res.form).toMatchObject({ id: FORM, school: { id: SCHOOL, level: 'PRIMARY' }, grades: [1, 2, 3, 4, 5, 6], extraFields: ['contactPhone'], status: 'OPEN' });
    expect(res.form.fields).toEqual(expect.arrayContaining(['lastNameKh', 'dob', 'gender', 'mother.lastNameKh', 'father.firstNameEn']));
    const byKidc = new Map((res.children as { kidc: string }[]).map((c) => [c.kidc, c]));
    // Two children: DALIN (6 → grade 1) and DARA (8 → grade 3), each with the parents' names as on the record.
    expect(byKidc.get(S.C.kidc)).toMatchObject({ firstNameEn: 'DALIN', age: 6, eligibility: { selectable: true, reason: null, suggestedGrade: 1 } });
    expect(byKidc.get(S.C2.kidc)).toMatchObject({ firstNameEn: 'DARA', age: 8, eligibility: { selectable: true, suggestedGrade: 3 } });
    expect(byKidc.get(S.C.kidc)).toMatchObject({ mother: { lastNameKh: motherC.lastNameKh, firstNameEn: motherC.firstNameEn } });
    expect(JSON.stringify(res.children)).not.toMatch(/idNumber/);
    // Someone with no children on record sees the form, and no one to pick.
    expect((await request(INST).get(`/portal/me/school-forms/${FORM}`).set(await portalLogin(NID.STRANGER)).expect(200)).body.children).toEqual([]);
    expect(await lane()).toEqual(expect.arrayContaining(['PORTAL→MOEYS/SIS/getEnrollmentForm', 'PORTAL→MOI/CIVIL_REGISTRY/getChildren', 'PORTAL→MOEYS/SIS/listEnrollmentApplications']));
  });

  it('one tap: one consent per child; the school gets each record from MoI (ACL ∩ consent) and answers; the parent sees it', async () => {
    const auth = await portalLogin(NID.C_MOTHER);
    const sent = (
      await request(INST)
        .post(`/portal/me/school-forms/${FORM}/apply`)
        .set(auth)
        .send({ children: [{ kidc: S.C.kidc, grade: 1 }, { kidc: S.C2.kidc, grade: 3 }], contactPhone: '012345678' })
        .expect(201)
    ).body.applications as { id: string; rootRecordId: string; status: string }[];
    expect(sent.map((a) => [a.rootRecordId, a.status]).sort()).toEqual([[S.C2.kidc, 'SENT'], [S.C.kidc, 'SENT']].sort());

    // The school pulls each record itself, with the token of its consent: it arrives filled, names of the parents only.
    const arrived = await waitFor(async () => {
      const rows = (await clerkList()).filter((r) => sent.some((a) => a.id === r.id));
      return rows.length === 2 && rows.every((r) => r.status === 'RECEIVED') ? rows : null;
    });
    expect(arrived).toBeTruthy();
    const dalin = (arrived as Awaited<ReturnType<typeof clerkList>>).find((r) => r.rootRecordId === S.C.kidc)!;
    expect(dalin.preview).toMatchObject({ firstNameEn: 'DALIN', mother: { lastNameKh: motherC.lastNameKh } });
    expect(dalin.contactPhone).toBe('012345678');
    // Only what the form asked for (and the KIDC the school enrols the child under): ACL ∩ consent.
    expect(dalin.fieldsReceived.sort()).toEqual(['dob', 'father', 'firstNameEn', 'firstNameKh', 'gender', 'kidc', 'lastNameEn', 'lastNameKh', 'mother']);
    expect(JSON.stringify(dalin.preview)).not.toMatch(/idNumber|placeOfBirth/);
    expect(await lane()).toEqual(
      expect.arrayContaining(['PORTAL→MOEYS/SIS/submitEnrollmentApplication', 'MOEYS→PORTAL/CITIZEN_SERVICES/getConsentToken', 'MOEYS→MOI/CIVIL_REGISTRY/getRecord', 'MOEYS→PORTAL/CITIZEN_SERVICES/notifyCitizen']),
    );
    // The consents are hers to see (and withdraw): for MoEYS, purpose school enrolment.
    const inbox = (await request(INST).get('/portal/me/inbox').set(auth).expect(200)).body;
    const decisions = (inbox.recentDecisions as { requesterMember: string; purpose: string; status: string; subjectRootRecordId: string }[]).filter(
      (d) => d.requesterMember === 'MOEYS' && d.status === 'APPROVED' && d.purpose === 'SCHOOL_ENROLLMENT',
    );
    expect(decisions.map((d) => d.subjectRootRecordId)).toEqual(expect.arrayContaining([S.C.kidc, S.C2.kidc]));

    // The school accepts DALIN into 1A and refuses DARA; she is told in the portal and sees the answers.
    const dara = sent.find((a) => a.rootRecordId === S.C2.kidc)!;
    expect((await request(INST).post(`/moeys/enrollment-applications/${dalin.id}/accept`).send({ className: '1A' }).expect(200)).body).toMatchObject({ status: 'ACCEPTED', className: '1A' });
    expect((await request(INST).post(`/moeys/enrollment-applications/${dara.id}/refuse`).send({ reason: 'No place left in grade 3' }).expect(200)).body).toMatchObject({ status: 'REFUSED' });
    const students = (await request(INST).get('/moeys/students').query({ rootRecordId: S.C.kidc }).expect(200)).body as { schoolId: string; grade: number; className: string }[];
    expect(students).toEqual(expect.arrayContaining([expect.objectContaining({ schoolId: SCHOOL, grade: 1, className: '1A' })]));
    const mine = (await request(INST).get('/portal/me/school-applications').set(auth).expect(200)).body.applications as { id: string; status: string; className: string | null; refusedReason: string | null; child: { firstNameEn: string } }[];
    expect(mine.find((a) => a.id === dalin.id)).toMatchObject({ status: 'ACCEPTED', className: '1A', child: { firstNameEn: 'DALIN' } });
    expect(mine.find((a) => a.id === dara.id)).toMatchObject({ status: 'REFUSED', refusedReason: 'No place left in grade 3', child: { firstNameEn: 'DARA' } });
    const kinds = (await notes(auth)).filter((n) => n.link === `/portal?school=${dalin.id}` || n.link === `/portal?school=${dara.id}`).map((n) => n.kind);
    expect(kinds.sort()).toEqual(['SCHOOL_APPLICATION_ACCEPTED', 'SCHOOL_APPLICATION_RECEIVED', 'SCHOOL_APPLICATION_RECEIVED', 'SCHOOL_APPLICATION_REFUSED'].sort());

    // Now DALIN cannot be picked again at this school; DARA (refused) can apply again.
    const again = (await request(INST).get(`/portal/me/school-forms/${FORM}`).set(auth).expect(200)).body.children as { kidc: string; existing: string | null; eligibility: { selectable: boolean; reason: string | null } }[];
    expect(again.find((c) => c.kidc === S.C.kidc)).toMatchObject({ existing: 'ACCEPTED', eligibility: { selectable: false, reason: 'ALREADY_APPLIED' } });
    expect(again.find((c) => c.kidc === S.C2.kidc)).toMatchObject({ existing: 'REFUSED', eligibility: { selectable: true } });
    const twice = await request(INST).post(`/portal/me/school-forms/${FORM}/apply`).set(auth).send({ children: [{ kidc: S.C.kidc, grade: 1 }] });
    expect(twice.status).toBe(409);
    expect(twice.body.error).toBe('ALREADY_APPLIED');
  });

  it('only for your own children, only through the portal, and a school never sends a parent’s ID number', async () => {
    const stranger = await request(INST).post(`/portal/me/school-forms/${FORM}/apply`).set(await portalLogin(NID.STRANGER)).send({ children: [{ kidc: S.C2.kidc, grade: 3 }] });
    expect(stranger.status).toBe(403);
    expect(stranger.body.error).toBe('NOT_A_GUARDIAN');
    const badGrade = await request(INST).post(`/portal/me/school-forms/${FORM}/apply`).set(await portalLogin(NID.C_MOTHER)).send({ children: [{ kidc: S.C2.kidc, grade: 9 }] });
    expect(badGrade.status).toBe(422);
    // MoEYS services for parents: the citizen portal only.
    expect((await request(GW).get(route('MOEYS', 'SIS', 'getEnrollmentForm', FORM)).set(as('MOI', 'CIVIL_REGISTRY'))).status).toBe(403);
    expect((await request(INST).post('/moeys/parent/applications').send({ formId: FORM, children: [] })).status).toBe(403); // no gateway signature
    // A school notifies by child; naming a parent's ID number is refused.
    const byNid = await request(GW).post(route('PORTAL', 'CITIZEN_SERVICES', 'notifyCitizen')).set(MOEYS).send({ nids: [NID.C_MOTHER], kind: 'SCHOOL_APPLICATION_RECEIVED', link: '/portal' });
    expect(byNid.status).toBe(403);
  });
});

describe('Flow 3: a first national ID card, applied for in the citizen portal', () => {
  const OFFICE = 'GDI-PP-CKM';
  const HOME = VILLAGES['120101']!; // the current address the mother types (Tonle Basak)
  type FeedRow = { service: string; clientMember: string; status: string };
  const lane = async () => ((await request(GW).get('/exchange/feed').query({ limit: 500 }).expect(200)).body as FeedRow[]).filter((r) => r.status === 'OK').map((r) => `${r.clientMember}→${r.service}`);
  const cards = async (auth: { authorization: string }) => (await request(INST).get('/portal/me/id-cards').set(auth).expect(200)).body;
  const notes = async (auth: { authorization: string }) => ((await request(INST).get('/portal/me/notifications').set(auth).expect(200)).body.notifications as { kind: string; link: string }[]).map((n) => n.kind);

  it('from 15 the portal offers it; one confirm = the consent; GDI pulls the record; the office issues the card with the typed address', async () => {
    const mother = await portalLogin(NID.A_MOTHER);
    const before = await cards(mother);
    expect(before.form.offices.map((o: { id: string }) => o.id)).toContain(OFFICE);
    const teen = (before.children as { kidc: string; age: number; eligibility: { selectable: boolean; reason: string | null } }[]).find((c) => c.kidc === S.A2.kidc);
    expect(teen).toMatchObject({ age: 15, eligibility: { selectable: true, reason: null } });
    // Younger children are listed, not selectable.
    expect((before.children as { age: number; eligibility: { reason: string | null } }[]).filter((c) => c.age < 15).every((c) => c.eligibility.reason === 'TOO_YOUNG')).toBe(true);

    const sent = (await request(INST).post('/portal/me/id-cards').set(mother).send({ kidc: S.A2.kidc, officeId: OFFICE, residenceVillageCode: HOME }).expect(201)).body;
    expect(sent).toMatchObject({ rootRecordId: S.A2.kidc, status: 'SENT', origin: 'PORTAL', office: { id: OFFICE } });

    // GDI collects the consent and pulls the record from MoI itself: the teen can come to the office.
    const ready = await waitFor(async () => {
      const a = ((await cards(mother)).applications as { rootRecordId: string; status: string }[]).find((x) => x.rootRecordId === S.A2.kidc);
      return a?.status === 'READY_FOR_COUNTER' ? a : null;
    });
    expect(ready).toBeTruthy();
    expect(await notes(mother)).toContain('ID_APPLICATION_READY');
    expect(await lane()).toEqual(
      expect.arrayContaining(['PORTAL→GDI/ID_REGISTRY/getIdApplicationForm', 'PORTAL→GDI/ID_REGISTRY/submitIdApplication', 'GDI→MOI/CIVIL_REGISTRY/getRecord', 'GDI→PORTAL/CITIZEN_SERVICES/notifyCitizen']),
    );

    // At the counter: photo, fingerprints, height. The register gives the number and prints the address the mother typed.
    const app = ((await request(INST).get('/gdi/id-applications').query({ rootRecordId: S.A2.kidc }).expect(200)).body as { id: string; status: string; officeId: string; residenceVillageCode: string }[])[0]!;
    expect(app).toMatchObject({ status: 'AWAITING_BIOMETRICS', officeId: OFFICE, residenceVillageCode: HOME });
    const issued = (await request(INST).post(`/gdi/id-applications/${app.id}/issue`).send({ heightCm: 158 }).expect(201)).body.application;
    expect(issued.nid).toMatch(/^\d{9}$/);
    expect(issued.card.address.code).toBe(HOME);

    const after = await cards(mother);
    expect((after.applications as { rootRecordId: string; status: string; nid: string }[]).find((x) => x.rootRecordId === S.A2.kidc)).toMatchObject({ status: 'ISSUED', nid: issued.nid });
    expect((after.children as { kidc: string; eligibility: { reason: string } }[]).find((c) => c.kidc === S.A2.kidc)?.eligibility.reason).toBe('HAS_CARD');
    expect(await notes(mother)).toContain('ID_CARD_ISSUED');
    const twice = await request(INST).post('/portal/me/id-cards').set(mother).send({ kidc: S.A2.kidc, officeId: OFFICE, residenceVillageCode: HOME });
    expect(twice.status).toBe(409);
    expect(twice.body.error).toBe('HAS_CARD');
  });

  it('only a parent, only from 15, only through the portal; GDI notifies by child', async () => {
    const stranger = await request(INST).post('/portal/me/id-cards').set(await portalLogin(NID.STRANGER)).send({ kidc: S.A2.kidc, officeId: OFFICE, residenceVillageCode: HOME });
    expect(stranger.status).toBe(403);
    expect(stranger.body.error).toBe('NOT_A_GUARDIAN');
    const young = await request(INST).post('/portal/me/id-cards').set(await portalLogin(NID.C_MOTHER)).send({ kidc: S.C.kidc, officeId: OFFICE, residenceVillageCode: HOME });
    expect(young.status).toBe(422);
    expect(young.body.error).toBe('TOO_YOUNG');
    expect((await request(GW).post(route('GDI', 'ID_REGISTRY', 'submitIdApplication')).set(MOEYS).send({})).status).toBe(403);
    expect((await request(INST).post('/gdi/parent/applications').send({})).status).toBe(403); // no gateway signature
    const byNid = await request(GW).post(route('PORTAL', 'CITIZEN_SERVICES', 'notifyCitizen')).set(as('GDI', 'ID_REGISTRY')).send({ nids: [NID.A_MOTHER], kind: 'ID_CARD_ISSUED', link: '/portal' });
    expect(byNid.status).toBe(403);
  });
});

describe('Flow 4: a passport, applied for in the portal by the adult themself', () => {
  const OFFICE = 'PP-PNH';
  type FeedRow = { service: string; clientMember: string; status: string };
  const lane = async () => ((await request(GW).get('/exchange/feed').query({ limit: 500 }).expect(200)).body as FeedRow[]).filter((r) => r.status === 'OK').map((r) => `${r.clientMember}→${r.service}`);
  const passport = async (auth: { authorization: string }) => (await request(INST).get('/portal/me/passport').set(auth).expect(200)).body;
  const kinds = async (auth: { authorization: string }) => ((await request(INST).get('/portal/me/notifications').set(auth).expect(200)).body.notifications as { kind: string }[]).map((n) => n.kind);

  it('an adult applies once; the office pulls the record from MoI; at the counter the passport is issued; only the person is told', async () => {
    const mother = await portalLogin(NID.E_MOTHER); // his mother has a portal account too: she must not hear about his passport
    const me = await portalLogin(NID.E_SON);
    const before = await passport(me);
    expect(before.form.offices.map((o: { id: string }) => o.id)).toContain(OFFICE);
    expect(before.me).toMatchObject({ nid: NID.E_SON, rootRecordId: S.E2.kidc, card: { nid: NID.E_SON, lastNameEn: 'TEP', firstNameEn: 'CHANTHA' } });
    expect(before.me.age).toBeGreaterThanOrEqual(18);
    expect(before.eligibility).toEqual({ selectable: true, reason: null });

    const sent = (await request(INST).post('/portal/me/passport').set(me).send({ officeId: OFFICE }).expect(201)).body;
    expect(sent).toMatchObject({ rootRecordId: S.E2.kidc, status: 'SENT', origin: 'PORTAL', office: { id: OFFICE } });
    const ready = await waitFor(async () => ((await passport(me)).applications[0]?.status === 'READY_FOR_COUNTER' ? true : null));
    expect(ready).toBe(true);
    expect(await lane()).toEqual(expect.arrayContaining(['PORTAL→PASSPORT/PASSPORT_REGISTRY/submitPassportApplication', 'PASSPORT→MOI/CIVIL_REGISTRY/getRecord', 'PASSPORT→PORTAL/CITIZEN_SERVICES/notifyCitizen']));

    // The office has the record (its ACL: no parents' ID numbers) and his own ID number, verified by CamDigiKey.
    const app = ((await request(INST).get('/passport/office/applications').expect(200)).body as { id: string; rootRecordId: string; nidNumber: string; prefilled: Record<string, unknown> }[]).find((a) => a.rootRecordId === S.E2.kidc)!;
    expect(app.nidNumber).toBe(NID.E_SON);
    expect(app.prefilled).toMatchObject({ lastNameEn: 'TEP', firstNameEn: 'CHANTHA', mother: { lastNameEn: 'NOU' } });
    expect(JSON.stringify(app.prefilled)).not.toMatch(/idNumber/);

    const issued = (await request(INST).post(`/passport/office/applications/${app.id}/issue`).expect(200)).body;
    expect(issued.passportNumber).toMatch(/^N\d{7}$/);
    expect(Number(issued.expiresAt.slice(0, 4)) - Number(todayIct().slice(0, 4))).toBe(10);
    const after = await passport(me);
    expect(after.applications[0]).toMatchObject({ status: 'ISSUED', passportNumber: issued.passportNumber });
    expect(after.eligibility.reason).toBe('HAS_PASSPORT');
    const again = await request(INST).post('/portal/me/passport').set(me).send({ officeId: OFFICE });
    expect(again.status).toBe(409);
    expect(again.body.error).toBe('HAS_PASSPORT');

    expect(await kinds(me)).toEqual(expect.arrayContaining(['PASSPORT_APPLICATION_READY', 'PASSPORT_ISSUED']));
    expect((await kinds(mother)).filter((k) => k.startsWith('PASSPORT_'))).toEqual([]);
  });

  it('a correction after the card and passport were issued: both differ from the record, the person is told (not the parents)', async () => {
    const mother = await portalLogin(NID.E_MOTHER);
    const me = await portalLogin(NID.E_SON);
    const corr = await request(INST)
      .post(`/moi/records/${S.E2.kidc}/corrections`)
      .send({ type: 'NAME_LATIN_SPELLING', changes: { firstNameEn: 'CHANTHEA' }, reason: 'Latin spelling as in the family book', requestedBy: 'clerk' })
      .expect(201);
    expect(corr.body.changedFields).toEqual(['firstNameEn']);
    // The card is not reprinted: it still shows CHANTHA, and now says it differs from the record.
    const card = (await request(INST).get('/portal/me/id-card').set(me).expect(200)).body.card;
    expect(card).toMatchObject({ firstNameEn: 'CHANTHA', outdatedFields: ['firstNameEn'] });
    const flagged = await waitFor(async () => ((await passport(me)).applications[0]?.outdatedFields ?? []).includes('firstNameEn') || null);
    expect(flagged).toBe(true);
    expect(await kinds(me)).toEqual(expect.arrayContaining(['PASSPORT_REPLACEMENT_NEEDED']));
    expect((await request(INST).get('/portal/me/notifications').set(me).expect(200)).body.notifications.map((n: { kind: string }) => n.kind)).toContain('ID_CARD_REPLACEMENT_NEEDED');
    const hers = ((await request(INST).get('/portal/me/notifications').set(mother).expect(200)).body.notifications as { kind: string }[]).map((n) => n.kind);
    expect(hers.filter((k) => k.endsWith('_REPLACEMENT_NEEDED'))).toEqual([]);
  });

  it('no digital birth record → not yet; only through the portal; the passport office notifies by person only', async () => {
    // LIM SOPHAL has an ID card but no digital birth record: the commune first registers her paper certificate.
    const adult = await portalLogin(NID.C_MOTHER);
    expect((await passport(adult)).eligibility).toEqual({ selectable: false, reason: 'NO_BIRTH_RECORD' });
    const refused = await request(INST).post('/portal/me/passport').set(adult).send({ officeId: OFFICE });
    expect(refused.status).toBe(422);
    expect(refused.body.error).toBe('NO_BIRTH_RECORD');
    expect((await request(GW).post(route('PASSPORT', 'PASSPORT_REGISTRY', 'submitPassportApplication')).set(MOEYS).send({})).status).toBe(403);
    expect((await request(INST).post('/passport/citizen/applications').send({})).status).toBe(403); // no gateway signature
    const byNid = await request(GW).post(route('PORTAL', 'CITIZEN_SERVICES', 'notifyCitizen')).set(as('PASSPORT', 'PASSPORT_REGISTRY')).send({ nids: [NID.E_SON], kind: 'PASSPORT_ISSUED', link: '/portal' });
    expect(byNid.status).toBe(403);
  });
});

describe('Flow 5: a correction requested in the citizen portal', () => {
  type FeedRow = { service: string; clientMember: string; status: string };
  type Req = { id: string; rootRecordId: string; status: string; appliedVersion: number | null };
  type Person = { kidc: string; role: string | null; eligibility: { selectable: boolean; reason: string | null }; current: Record<string, unknown> };
  const lane = async () => ((await request(GW).get('/exchange/feed').query({ limit: 500 }).expect(200)).body as FeedRow[]).filter((r) => r.status === 'OK').map((r) => `${r.clientMember}→${r.service}`);
  const view = async (auth: { authorization: string }) => (await request(INST).get('/portal/me/corrections').set(auth).expect(200)).body as { types: string[]; people: Person[]; requests: Req[] };
  const kinds = async (auth: { authorization: string }) => ((await request(INST).get('/portal/me/notifications').set(auth).expect(200)).body.notifications as { kind: string }[]).map((n) => n.kind);
  const FIX = { type: 'NAME_LATIN_SPELLING', changes: { firstNameEn: 'SOVANN' }, reason: 'The hospital notice says SOVANN' };
  const MOI_AS_PORTAL = (service: string) => request(GW).post(route('MOI', 'CIVIL_REGISTRY', service)).set(as('PORTAL', 'CITIZEN_SERVICES'));

  it('a parent asks and checks it first; the clerk asks for documents, then applies it: a new version, both parents told', async () => {
    const { kidc } = await registerBirth(S.births.A, NID.A_MOTHER, { ...S.childNames.A, firstNameEn: 'SOVAN' });
    const mother = await portalLogin(NID.A_MOTHER);
    const father = await portalLogin(NID.A_FATHER);
    const before = await view(mother);
    expect([...before.types].sort()).toEqual(['DATE_OF_BIRTH', 'NAME_KH_SPELLING', 'NAME_LATIN_SPELLING', 'PLACE_OF_BIRTH']);
    expect(before.people.find((p) => p.kidc === kidc)).toMatchObject({ role: 'GUARDIAN', eligibility: { selectable: true, reason: null }, current: { lastNameEn: 'KEO', firstNameEn: 'SOVAN' } });

    // Check first: old → new with the commune's own rules; nothing is stored or applied.
    const checked = (await request(INST).post('/portal/me/corrections/preview').set(mother).send({ kidc, ...FIX }).expect(200)).body;
    expect(checked).toEqual({ version: 2, correctionType: 'NAME_LATIN_SPELLING', changedFields: ['firstNameEn'], before: { firstNameEn: 'SOVAN' }, after: { firstNameEn: 'SOVANN' } });
    expect((await request(INST).get(`/moi/records/${kidc}/corrections`).expect(200)).body.currentVersion).toBe(1);

    const sent = (await request(INST).post('/portal/me/corrections').set(mother).send({ kidc, ...FIX }).expect(201)).body;
    expect(sent).toMatchObject({ rootRecordId: kidc, status: 'PENDING', requesterRole: 'GUARDIAN', baseVersion: 1, changedFields: ['firstNameEn'] });
    // One open request per record, whichever parent asks.
    const again = await request(INST).post('/portal/me/corrections').set(father).send({ kidc, ...FIX });
    expect([again.status, again.body.error]).toEqual([409, 'ALREADY_REQUESTED']);
    expect((await view(father)).people.find((p) => p.kidc === kidc)!.eligibility.reason).toBe('ALREADY_REQUESTED');

    // The clerk sees who asked (ID verified by CamDigiKey at portal sign-in), old → new and the family's reason.
    const inbox = ((await request(INST).get('/moi/clerk/correction-requests').expect(200)).body.requests as (Req & Record<string, unknown>)[]).find((r) => r.id === sent.id);
    expect(inbox).toMatchObject({ reason: FIX.reason, currentVersion: 1, person: { firstNameEn: 'SOVAN' }, requester: { nid: NID.A_MOTHER, role: 'GUARDIAN' }, before: { firstNameEn: 'SOVAN' }, after: { firstNameEn: 'SOVANN' } });

    const asked = (await request(INST).post(`/moi/clerk/correction-requests/${sent.id}/ask-documents`).send({ clerk: 'CLERK-01', note: 'Bring the hospital birth notice' }).expect(200)).body;
    expect(asked).toMatchObject({ status: 'DOCUMENTS_REQUESTED', clerkNote: 'Bring the hospital birth notice' });
    expect((await request(INST).get(`/moi/records/${kidc}/corrections`).expect(200)).body.currentVersion).toBe(1); // nothing applied yet

    const applied = (await request(INST).post(`/moi/clerk/correction-requests/${sent.id}/approve`).send({ clerk: 'CLERK-01' }).expect(200)).body;
    expect(applied.request).toMatchObject({ status: 'APPLIED', appliedVersion: 2 });
    expect(applied.result).toMatchObject({ version: 2, legalBasis: 'ADMINISTRATIVE', changedFields: ['firstNameEn'], after: { firstNameEn: 'SOVANN' } });
    const twice = await request(INST).post(`/moi/clerk/correction-requests/${sent.id}/approve`).send({ clerk: 'CLERK-01' });
    expect([twice.status, twice.body.error]).toEqual([409, 'ALREADY_DECIDED']);
    // An ordinary correction: the revision says who applied it and that the family asked in the portal.
    const hist = (await request(INST).get(`/moi/records/${kidc}/corrections`).expect(200)).body;
    expect(hist.revisions.at(-1)).toMatchObject({ version: 2, correctionType: 'NAME_LATIN_SPELLING', requestedBy: 'CLERK-01', reason: expect.stringContaining('citizen portal') });

    const after = await view(mother);
    expect(after.requests.find((r) => r.id === sent.id)).toMatchObject({ status: 'APPLIED', appliedVersion: 2 });
    expect(after.people.find((p) => p.kidc === kidc)).toMatchObject({ current: { firstNameEn: 'SOVANN' }, eligibility: { selectable: true } });
    // A baby: both parents decide, both are told (a kind and a link only).
    for (const auth of [mother, father]) expect(await kinds(auth)).toEqual(expect.arrayContaining(['CORRECTION_DOCUMENTS_REQUESTED', 'CORRECTION_APPLIED']));
    expect(await lane()).toEqual(
      expect.arrayContaining([
        'PORTAL→MOI/CIVIL_REGISTRY/listCorrectionRequests',
        'PORTAL→MOI/CIVIL_REGISTRY/previewCorrectionRequest',
        'PORTAL→MOI/CIVIL_REGISTRY/requestCorrection',
        'MOI→PORTAL/CITIZEN_SERVICES/notifyCitizen',
      ]),
    );
  });

  it('beyond a clerical fix, another kind of correction, or not the one who decides: refused; the clerk may refuse too', async () => {
    const { kidc } = await registerBirth(S.births.B, NID.B_MOTHER, { ...S.childNames.B, firstNameKh: 'សុភ័ក្រ', firstNameEn: 'SOPHEAK' });
    const mother = await portalLogin(NID.B_MOTHER);
    const ask = (auth: { authorization: string }, body: object, path = '') => request(INST).post(`/portal/me/corrections${path}`).set(auth).send({ kidc, reason: 'Wrong on the certificate', ...body });

    const court = await ask(mother, { type: 'NAME_LATIN_SPELLING', changes: { lastNameEn: 'SAO', firstNameEn: 'VICHEKA' } }, '/preview');
    expect([court.status, court.body.error]).toEqual([422, 'COURT_ORDER_REQUIRED']);
    const notHere = await ask(mother, { type: 'GENDER', changes: { gender: 'M' } });
    expect(notHere.status).toBe(400); // not a portal correction: made at the commune office
    const stranger = await ask(await portalLogin(NID.STRANGER), { type: 'NAME_LATIN_SPELLING', changes: { firstNameEn: 'SOPHEAKK' } });
    expect([stranger.status, stranger.body.error]).toEqual([403, 'NOT_A_GUARDIAN']);

    // MoI checks it again itself: the type, and that the ID number is a parent on the record.
    const body = { rootRecordId: kidc, reason: 'x', requesterRole: 'GUARDIAN' };
    const gender = await MOI_AS_PORTAL('requestCorrection').send({ ...body, type: 'GENDER', changes: { gender: 'M' }, requesterNid: NID.B_MOTHER });
    expect([gender.status, gender.body.error]).toEqual([422, 'NOT_IN_PORTAL']);
    const notParent = await MOI_AS_PORTAL('requestCorrection').send({ ...body, type: 'NAME_LATIN_SPELLING', changes: { firstNameEn: 'SOPHEAKK' }, requesterNid: NID.STRANGER });
    expect([notParent.status, notParent.body.error]).toEqual([403, 'NOT_A_GUARDIAN']);
    // Only the portal, only through CamDX.
    expect((await request(GW).post(route('MOI', 'CIVIL_REGISTRY', 'requestCorrection')).set(MOEYS).send({})).status).toBe(403);
    expect((await request(INST).post('/moi/correction-requests').send({})).status).toBe(403);

    const sent = (await ask(mother, { type: 'NAME_LATIN_SPELLING', changes: { firstNameEn: 'SOPHEAKK' } }).expect(201)).body;
    const noNote = await request(INST).post(`/moi/clerk/correction-requests/${sent.id}/refuse`).send({ clerk: 'CLERK-01' });
    expect(noNote.status).toBe(400);
    const refused = (await request(INST).post(`/moi/clerk/correction-requests/${sent.id}/refuse`).send({ clerk: 'CLERK-01', note: 'The certificate matches the hospital notice' }).expect(200)).body;
    expect(refused).toMatchObject({ status: 'REFUSED', clerkNote: 'The certificate matches the hospital notice' });
    expect((await request(INST).get(`/moi/records/${kidc}/corrections`).expect(200)).body.currentVersion).toBe(1);
    expect(await kinds(mother)).toContain('CORRECTION_REFUSED');
    expect((await view(mother)).people.find((p) => p.kidc === kidc)!.eligibility).toEqual({ selectable: true, reason: null }); // may ask again
  });

  it('from 15 with a portal account the young person asks themself, not the parent', async () => {
    const son = await portalLogin(NID.E_SON);
    const mother = await portalLogin(NID.E_MOTHER);
    const his = (await view(mother)).people.find((p) => p.kidc === S.E2.kidc)!;
    expect(his.eligibility.reason).toBe('SUBJECT_MUST_APPROVE');
    const byMother = await request(INST).post('/portal/me/corrections').set(mother).send({ kidc: S.E2.kidc, type: 'NAME_LATIN_SPELLING', changes: { firstNameEn: 'CHANTHA' }, reason: 'x' });
    expect([byMother.status, byMother.body.error]).toEqual([403, 'SUBJECT_MUST_APPROVE']);

    const me = (await view(son)).people.find((p) => p.kidc === S.E2.kidc)!;
    expect(me).toMatchObject({ role: 'SUBJECT', eligibility: { selectable: true } });
    const checked = (await request(INST).post('/portal/me/corrections/preview').set(son).send({ kidc: S.E2.kidc, type: 'NAME_LATIN_SPELLING', changes: { firstNameEn: 'CHANTHA' }, reason: 'As on my ID card' }).expect(200)).body;
    expect(checked).toMatchObject({ changedFields: ['firstNameEn'], before: { firstNameEn: 'CHANTHEA' }, after: { firstNameEn: 'CHANTHA' } });
    // MoI: as SUBJECT, the ID number must be the one on the card linked to the record.
    const wrong = await MOI_AS_PORTAL('previewCorrectionRequest').send({ rootRecordId: S.E2.kidc, type: 'NAME_LATIN_SPELLING', changes: { firstNameEn: 'CHANTHA' }, reason: 'x', requesterNid: NID.E_MOTHER, requesterRole: 'SUBJECT' });
    expect(wrong.status).toBe(403);
  });
});
