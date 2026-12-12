/**
 * Root Record — end-to-end demo over HTTP (both apps must be running, DB freshly seeded):
 *   pnpm db:reset && pnpm start   (other terminal)   pnpm demo
 *
 * hospital notice + birth signal → request with the slip → preview (MOH + GDI) → name → confirm with CamDigiKey →
 * the commune approves → certificate + QR verify → clerk change → re-confirmation → hospital correction → reminder →
 * commune office (thumbprint) → school enrolment with parent consent (bound to its
 * purpose, and withdrawn afterwards) →
 * ID application at 15 (no ID card yet, so a parent consents) → first ID card issued (register assigns the number) →
 * the teen opens CamDigiKey with the card, signs in to the portal and decides from then on → correction propagates →
 * CamDigiKey KYC (mirrored API) →
 * audit log + minimisation report (down to parent fields).
 * The family book (future plan) is checked only when the servers run with FEATURE_FAMILY_BOOK=true (`pnpm test:future`).
 * Every expectation is checked; the script exits 1 if any check fails.
 */
import {
  CAMDIGIKEY_KYC,
  ConsentClaims,
  H,
  MEMBER_SUBSYSTEM,
  MemberCode,
  PARENT_NAME_PATHS,
  RECORD_PATHS,
  decodeJwtUnsafe,
  formatClientId,
  isValidKidc,
  loadRootEnv,
  optionalEnv,
  pathCovers,
  requireEnv,
} from '@rr/shared';
import { CITIZENS, FIRST_CARD_D, HOSPITALS, NID, scenarios } from '../apps/institutions/prisma/fixtures';
import { HttpResult, http, waitFor } from './lib/http';

loadRootEnv();
const GW = optionalEnv('GATEWAY_URL', 'http://localhost:4000');
const INST = optionalEnv('INSTITUTIONS_URL', 'http://localhost:4100');
const S = scenarios();

// ── pretty printing ───────────────────────────────────────────────────────
const C = { dim: '\x1b[2m', bold: '\x1b[1m', green: '\x1b[32m', red: '\x1b[31m', cyan: '\x1b[36m', yellow: '\x1b[33m', reset: '\x1b[0m' };
let stepNo = 0;
let passed = 0;
const failures: string[] = [];

function section(title: string): void {
  console.log(`\n${C.bold}${C.cyan}━━━ ${title} ${'━'.repeat(Math.max(0, 90 - title.length))}${C.reset}`);
}
function step(title: string): void {
  stepNo++;
  console.log(`\n${C.bold}[${String(stepNo).padStart(2, '0')}] ${title}${C.reset}`);
}
function info(label: string, value: unknown): void {
  const v = typeof value === 'string' ? value : JSON.stringify(value);
  console.log(`     ${C.dim}${label}:${C.reset} ${v}`);
}
function check(label: string, cond: boolean, detail?: unknown): void {
  if (cond) {
    passed++;
    console.log(`     ${C.green}✔${C.reset} ${label}`);
  } else {
    failures.push(label);
    console.log(`     ${C.red}✘ ${label}${C.reset}${detail === undefined ? '' : ` ${C.dim}${JSON.stringify(detail).slice(0, 400)}${C.reset}`}`);
  }
}
function expectStatus(res: HttpResult, status: number, label: string): void {
  check(`${label} → HTTP ${res.status}`, res.status === status, res.status === status ? undefined : res.body);
}
const errOf = (r: HttpResult) => (r.body as { error?: string })?.error;
const short = (s: string, n = 28) => (s.length > n ? `${s.slice(0, n)}…` : s);

// ── API helpers ───────────────────────────────────────────────────────────
type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/**
 * Login with CamDigiKey into the citizen portal: CamDigiKey checks the ID card holder (eKYC) and signs a short
 * identity assertion; the portal exchanges it once for its own session. Returns the portal session token.
 */
async function login(identity: { nid: string }): Promise<string> {
  const r = await http<Any>('POST', `${INST}/camdigikey/login`, identity);
  if (r.status !== 200) throw new Error(`login failed ${JSON.stringify(r.body)}`);
  const a = await http<Any>('POST', `${INST}/camdigikey/me/identity-assertion`, undefined, { authorization: `Bearer ${r.body.sessionToken}` });
  if (a.status !== 200) throw new Error(`identity assertion failed ${JSON.stringify(a.body)}`);
  const p = await http<Any>('POST', `${INST}/portal/sessions`, { assertion: a.body.identityAssertion });
  if (p.status !== 201) throw new Error(`portal session failed ${JSON.stringify(p.body)}`);
  return p.body.sessionToken as string;
}

/** Acting as an institution backend: its CamDX identity + member key. */
const asMember = (m: string) => ({
  'x-road-client': formatClientId(m, MEMBER_SUBSYSTEM[m as MemberCode]),
  authorization: `Bearer ${requireEnv(`MEMBER_KEY_${m}`)}`,
});

/** Institutions ask for consent THROUGH the gateway (the requester is the calling member). */
async function requestConsent(requesterMember: string, purpose: string, fields: string[], subject: string): Promise<string> {
  const r = await http<Any>('POST', `${GW}/r1/CAMBODIA/GOV/PORTAL/CITIZEN_SERVICES/createConsentRequest`, { purpose, fields, subjectRootRecordId: subject }, asMember(requesterMember));
  if (r.status !== 201) throw new Error(`consent request failed ${JSON.stringify(r.body)}`);
  return r.body.id as string;
}

/** After approval the requester collects its token (once); the phone of the citizen never holds it. */
async function collect(requesterMember: string, requestId: string): Promise<string> {
  const r = await http<Any>('GET', `${GW}/r1/CAMBODIA/GOV/PORTAL/CITIZEN_SERVICES/getConsentToken/${requestId}`, undefined, asMember(requesterMember));
  if (r.status !== 200) throw new Error(`token collection failed ${JSON.stringify(r.body)}`);
  return r.body.consentToken as string;
}

/** A fresh CamDigiKey identity assertion for the portal: the informant's confirmation when submitting (single use). */
async function cdkAssertion(nid: string): Promise<string> {
  const r = await http<Any>('POST', `${INST}/camdigikey/login`, { nid });
  const a = await http<Any>('POST', `${INST}/camdigikey/me/identity-assertion`, undefined, { authorization: `Bearer ${r.body.sessionToken}` });
  return a.body.identityAssertion as string;
}

/** The citizen portal's birth-request calls, for the signed-in parent. */
const portalReq = (session: string) => {
  const auth = { authorization: `Bearer ${session}` };
  return {
    start: (body: Any) => http<Any>('POST', `${INST}/portal/me/birth-requests`, body, auth),
    get: (id: string) => http<Any>('GET', `${INST}/portal/me/birth-requests/${id}`, undefined, auth),
    names: (id: string, body: Any) => http<Any>('PATCH', `${INST}/portal/me/birth-requests/${id}`, body, auth),
    report: (id: string, body: Any) => http<Any>('POST', `${INST}/portal/me/birth-requests/${id}/report-mistake`, body, auth),
    submit: async (id: string, nid: string) => http<Any>('POST', `${INST}/portal/me/birth-requests/${id}/submit`, { assertion: await cdkAssertion(nid) }, auth),
    reconfirm: async (id: string, nid: string) => http<Any>('POST', `${INST}/portal/me/birth-requests/${id}/reconfirm`, { assertion: await cdkAssertion(nid) }, auth),
    notifications: () => http<Any>('GET', `${INST}/portal/me/notifications`, undefined, auth),
  };
};

/** The gateway lane: OK messages as "CLIENT→PROVIDER/SUBSYSTEM/service". */
async function lane(): Promise<string[]> {
  const feed = await http<Any[]>('GET', `${GW}/exchange/feed?limit=500`);
  return (feed.body ?? []).filter((r: Any) => r.status === 'OK').map((r: Any) => `${r.clientMember}→${r.service}`);
}

function approve(requestId: string, session: string) {
  return http<Any>('POST', `${INST}/portal/consent-requests/${requestId}/approve`, {}, { authorization: `Bearer ${session}` });
}

/** An institution reads the birth record through CamDX with a consent token. */
function readRecord(member: string, kidc: string, consentToken: string) {
  return http<Any>('GET', `${GW}/r1/CAMBODIA/GOV/MOI/CIVIL_REGISTRY/getRecord/${kidc}`, undefined, { ...asMember(member), [H.consent]: consentToken });
}

/** Wall-clock birth time = a few minutes ago (so DOB is today in Cambodia). */
const birthNow = () => new Date(Date.now() - 5 * 60_000).toISOString();
const nameEn = (p: Any) => `${p.lastNameEn} ${p.firstNameEn}`;
const nameKh = (p: Any) => `${p.lastNameKh} ${p.firstNameKh}`;
/** What a school asks for: the child's identity and the parents' names. */
const SCHOOL_FIELDS = ['lastNameKh', 'firstNameKh', 'lastNameEn', 'firstNameEn', 'dob', 'gender', ...PARENT_NAME_PATHS];
/** GDI asks for the whole birth record. */
const GDI_FIELDS = RECORD_PATHS.filter((f) => !f.includes('.') && f !== 'kidc');

async function main(): Promise<void> {
  section('0. Health & CamDX registry');
  step('Both services up; gateway ACL matrix');
  const [hg, hi] = await Promise.all([http(`GET`, `${GW}/health`), http('GET', `${INST}/health`)]);
  check('gateway healthy', hg.status === 200);
  check('institutions healthy', hi.status === 200);
  // The family book is a prototype outside the MVP: its checks run only when the servers have it on.
  const FAMILY_BOOK = (hi.body as Any)?.features?.familyBook === true;
  info('family book (FEATURE_FAMILY_BOOK)', FAMILY_BOOK ? 'on: future-plan checks included' : 'off (MVP)');
  const registry = (await http<Any>('GET', `${GW}/registry`)).body;
  if (!FAMILY_BOOK) {
    check('MVP: the CamDX registry has no commune police member and no family-book service', !JSON.stringify(registry).match(/COMMUNE_POLICE|family-book/));
  }
  for (const a of registry.acl as Any[]) {
    info(`ACL ${a.client.padEnd(36)} → ${a.service}`, `${a.allowedFields.join(', ') || '(no personal data)'}${a.minSubjectAge ? `  [subject ≥ ${a.minSubjectAge}]` : ''}`);
  }

  // ══ Scenario A ══════════════════════════════════════════════════════════
  section('A. Confirmed Flow 1: hospital notice → request with the slip → name → confirm → the commune approves');
  step('MOH: the hospital saves the notice (it stays at MoH) and gives the mother a slip (ref + QR); MoI gets only a birth signal');
  const nA = await http<Any>('POST', `${INST}/moh/notifications`, { ...S.births.A, birthDatetime: birthNow() });
  expectStatus(nA, 201, 'POST /moh/notifications');
  const refA = nA.body.reference as string;
  info('MOH notice', `${nA.body.notification.id} status=${nA.body.notification.status} slip=${refA}`);
  check('notice RECORDED at MoH, with the slip reference', nA.body.notification.status === 'RECORDED' && /^BN-[0-9A-Z]{8}$/.test(refA), nA.body);
  check('no moiDraft: the hospital pushes no draft to MOI', !('moiDraft' in nA.body), Object.keys(nA.body));
  const homeA = S.births.A.parentsResidence;
  const signalsA = await http<Any[]>('GET', `${INST}/moi/birth-signals?commune=${homeA.communeCode}`);
  check('MoI keeps it as an unclaimed notice for the parents’ commune', (signalsA.body ?? []).some((x: Any) => x.noticeRef === refA), signalsA.body);
  const sig = ((await http<Any[]>('GET', `${GW}/exchange/feed?limit=200`)).body ?? []).find((r: Any) => r.service === 'MOI/CIVIL_REGISTRY/sendBirthSignal' && r.status === 'OK');
  info('birth signal fields (CamDX log, names only)', sig?.fieldsSent);
  check('the birth signal carries no names and no ID numbers (noticeRef, residenceCommuneCode, birthDate)', [...(sig?.fieldsSent ?? [])].sort().join() === 'birthDate,noticeRef,residenceCommuneCode', sig);
  const inboxBefore = await http<Any[]>('GET', `${INST}/moi/registrations?commune=${homeA.communeCode}`);
  check('nothing in the commune inbox until a parent submits', !(inboxBefore.body ?? []).some((r: Any) => r.notificationRef === refA));
  const push = await http('POST', `${GW}/r1/CAMBODIA/GOV/MOI/CIVIL_REGISTRY/createDraft`, {}, asMember('MOH'));
  check('MOH cannot push a draft to MOI through CamDX (no such service)', push.status === 404 && errOf(push) === 'SERVICE_NOT_FOUND', push.body);

  step('Requests that must fail: a stranger uses the slip; a browser, MOH and CamDigiKey try to bypass the portal');
  const strangerS = await login({ nid: NID.STRANGER });
  const strangerAsks = await portalReq(strangerS).start({ noticeRef: refA });
  check('stranger: 404 NO_BIRTH_NOTICE (the notice does not name them)', strangerAsks.status === 404 && errOf(strangerAsks) === 'NO_BIRTH_NOTICE', strangerAsks.body);
  const direct = await http('POST', `${INST}/moi/birth-requests`, { requesterNid: NID.A_MOTHER, noticeRef: refA });
  check('direct MOI request refused (GATEWAY_SIGNATURE_REQUIRED)', direct.status === 403 && errOf(direct) === 'GATEWAY_SIGNATURE_REQUIRED', direct.body);
  const mohAsks = await http('POST', `${GW}/r1/CAMBODIA/GOV/MOI/CIVIL_REGISTRY/startBirthRequest`, { requesterNid: NID.A_MOTHER, noticeRef: refA }, asMember('MOH'));
  check('only the citizen portal starts a request for a parent (MOH → 403)', mohAsks.status === 403, mohAsks.body);
  const cdkAsks = await http('POST', `${GW}/r1/CAMBODIA/GOV/MOI/CIVIL_REGISTRY/startBirthRequest`, { requesterNid: NID.A_MOTHER, noticeRef: refA }, asMember('CAMDIGIKEY'));
  check('CamDigiKey is eKYC only: it cannot start one either (403 ACCESS_DENIED)', cdkAsks.status === 403 && errOf(cdkAsks) === 'ACCESS_DENIED', cdkAsks.body);
  const injected = await portalReq(strangerS).start({ noticeRef: refA, requesterNid: NID.A_MOTHER });
  check('the browser cannot name the requester (400: not a field the portal accepts)', injected.status === 400, injected.body);

  step('Mother signs in with CamDigiKey and enters the slip ref → MoI pulls the notice from MOH and the parents from GDI (preview, read-only)');
  const motherA = await login({ nid: NID.A_MOTHER });
  const pA = portalReq(motherA);
  const startA = await pA.start({ noticeRef: refA });
  expectStatus(startA, 200, 'POST /portal/me/birth-requests');
  const previewA = startA.body as Any;
  const regA = previewA.registrationId as string;
  info('from MOH ✓ (read-only)', { sex: previewA.notice?.childGender, birthAt: previewA.notice?.birthAt, weight: previewA.notice?.birthWeightGrams, delivered: previewA.notice?.placeOfDelivery?.hospitalNameKh });
  info('from GDI ✓ (read-only)', { mother: previewA.parents?.mother && nameEn(previewA.parents.mother), father: previewA.parents?.father && nameEn(previewA.parents.father) });
  check('the parent’s own draft (DRAFT_UNSUBMITTED, kept in MOI DB)', previewA.status === 'DRAFT_UNSUBMITTED' && previewA.canEdit === true && previewA.canSubmit === false, previewA);
  check('hospital data shown as MOH, parents as GDI', previewA.notice?.source === 'MOH' && previewA.notice.birthWeightGrams === S.births.A.birthWeightGrams && previewA.parents?.mother?.source === 'GDI' && previewA.parents.mother.found === true, previewA.parents);
  const hospitalA = HOSPITALS.find((h) => h.id === S.births.A.hospitalId)!;
  check(
    "routed to the commune of the parents' residence (ទន្លេបាសាក់), not the hospital's (វត្តភ្នំ)",
    previewA.commune?.code === homeA.communeCode && previewA.commune.code !== hospitalA.placeCode.slice(0, 6),
    previewA.commune,
  );
  const againA = await pA.start({ noticeRef: refA });
  check('starting again returns the same request', againA.body?.registrationId === regA, againA.body);

  step('The parent tries to change hospital and identity data → refused with the owner; she enters the child’s name');
  const sexA = await pA.names(regA, { gender: 'F' });
  check('sex: 422 FIELD_OWNED_BY_MOH (use “រាយការណ៍កំហុស”)', sexA.status === 422 && errOf(sexA) === 'FIELD_OWNED_BY_MOH', sexA.body);
  const momA = await pA.names(regA, { mother: { lastNameKh: 'x' } });
  check('mother’s identity: 422 FIELD_OWNED_BY_GDI', momA.status === 422 && errOf(momA) === 'FIELD_OWNED_BY_GDI', momA.body);
  const namedA = await pA.names(regA, S.childNames.A);
  expectStatus(namedA, 200, 'PATCH names (Khmer + Latin)');
  check('full preview: no issues, ready to submit', namedA.body.issues?.length === 0 && namedA.body.canSubmit === true, namedA.body.issues);

  step('Submit = the informant’s confirmation with CamDigiKey (confirmedAt, method CAMDIGIKEY)');
  const subA = await pA.submit(regA, NID.A_MOTHER);
  expectStatus(subA, 200, 'POST submit');
  check('SUBMITTED with the CamDigiKey confirmation', subA.body.status === 'SUBMITTED' && subA.body.confirmation?.method === 'CAMDIGIKEY' && !!subA.body.confirmation.confirmedAt, subA.body.confirmation);
  const mohA = await http<Any>('GET', `${INST}/moh/notifications/${nA.body.notification.id}`);
  check('MOH notice CLAIMED (setBirthNoticeStatus over CamDX)', mohA.body.status === 'CLAIMED', mohA.body.status);
  const signalsA2 = await http<Any[]>('GET', `${INST}/moi/birth-signals?commune=${homeA.communeCode}`);
  check('no longer an unclaimed notice', !(signalsA2.body ?? []).some((x: Any) => x.noticeRef === refA));

  step('Commune: automatic checks, then the clerk approves → registered directly (no second confirmation)');
  const clerkA = await http<Any>('GET', `${INST}/moi/registrations/${regA}`);
  for (const c of (clerkA.body.autoChecks ?? []) as Any[]) info(`check ${c.status}`, `${c.code} — ${c.detail}`);
  check('auto checks: notice valid at MOH, IDs valid at GDI, 30 days, no duplicate (marriage lookup skipped)', (clerkA.body.autoChecks as Any[]).every((c: Any) => c.status !== 'FAIL'), clerkA.body.autoChecks);
  check('MOH fields and GDI parents locked for the clerk', ['gender', 'dob', 'birthAt', 'mother', 'father'].every((f) => (clerkA.body.lockedFields as string[]).includes(f)), clerkA.body.lockedFields);
  check(
    "place of birth = residence at birth = the parents' residence (MoI handbook), not the hospital's village",
    clerkA.body.fields.placeOfBirthCode === homeA.villageCode && clerkA.body.fields.residenceVillageCode === homeA.villageCode && clerkA.body.fields.communeCode === homeA.communeCode,
    clerkA.body.fields,
  );
  check('MOH keeps the place of delivery (ទីកន្លែងសម្រាល = the hospital village)', nA.body.notification.placeOfDeliveryCode === hospitalA.placeCode, nA.body.notification);
  check('birth weight and hospital name NOT on the birth record', !('birthWeightGrams' in clerkA.body.fields) && !JSON.stringify(clerkA.body.fields).includes(nA.body.notification.hospitalName));
  const cA = await http<Any>('POST', `${INST}/moi/registrations/${regA}/approve`);
  expectStatus(cA, 200, 'POST approve');
  const ridA = cA.body.kidc as string;
  info('KIDC', ridA);
  info('QR token', short(cA.body.qrToken ?? '', 60));
  check('KIDC (prototype): 1 + 8 random digits + Mod 11 check digit', isValidKidc(ridA ?? '') && ridA.startsWith('1'), ridA);
  const linked = await waitFor(async () => {
    const n = await http<Any>('GET', `${INST}/moh/notifications/${nA.body.notification.id}`);
    return n.body.status === 'REGISTERED' && n.body.rootRecordId === ridA ? n.body : null;
  });
  check('MoI told MOH through the gateway: notice REGISTERED with the KIDC', !!linked, linked);
  const mineA = await pA.get(regA);
  check('the portal shows it registered, with the certificate QR', mineA.body.status === 'CONFIRMED' && mineA.body.kidc === ridA && !!mineA.body.qrToken, mineA.body);
  const laneA = await lane();
  for (const l of ['MOH→MOI/CIVIL_REGISTRY/sendBirthSignal', 'MOI→MOH/BIRTH_NOTIFY/getBirthNotice', 'MOI→GDI/ID_REGISTRY/getParentIdentity', 'MOI→MOH/BIRTH_NOTIFY/setBirthNoticeStatus']) {
    check(`gateway lane: ${l}`, laneA.includes(l));
  }

  step('Certificate copy (សេចក្តីចម្លងសំបុត្រកំណើត) — the layout of the official form');
  const certA = await http<Any>('GET', `${INST}/moi/clerk/records/${ridA}/certificate`);
  expectStatus(certA, 200, 'GET certificate');
  const recA = certA.body.record;
  info('register', `book ${recA.registerBookNo}, certificate no. ${recA.certificateNo}, ${recA.registeredAt.slice(0, 10)}, at ${recA.issuedAtPlace}`);
  info('signed by', `${certA.body.registrar.titleKh} ${certA.body.registrar.name} (${certA.body.registrar.titleEn})`);
  info('child', `${nameKh(recA)} / ${nameEn(recA)}, ${recA.gender}, ${recA.dob}, ${recA.nationality}`);
  info('date of birth as printed', certA.body.dobKh);
  info('father | mother', `${nameKh(recA.father)} (${recA.father.dob}) | ${nameKh(recA.mother)} (${recA.mother.dob})`);
  check(
    'certificate has register book, certificate no., both parents with place of birth, residence at birth',
    /^\d{2}\/\d{4}$/.test(recA.registerBookNo) && /^\d{4}$/.test(recA.certificateNo) && !!recA.mother?.placeOfBirth?.province && !!recA.father?.placeOfBirth?.province && !!recA.residenceAtBirth?.commune,
    recA,
  );
  check(
    'certificate date of birth: "ថ្ងៃ… ទី… ខែ… ឆ្នាំ…" in Khmer numerals, no lunar date',
    /^ថ្ងៃ\S+ ទី[០-៩]{1,2} ខែ\S+ ឆ្នាំ[០-៩]{4}$/.test(certA.body.dobKh) && !certA.body.dobKh.includes(recA.lunarDob),
    certA.body.dobKh,
  );
  check('signer title from the commune type: សង្កាត់ → ចៅសង្កាត់', certA.body.registrar.titleKh === 'ចៅសង្កាត់', certA.body.registrar);
  check(
    "issued by the parents' sangkat; place of birth and residence at birth print the same address",
    certA.body.issuingCommune.code === homeA.communeCode &&
      recA.placeOfBirth.code === homeA.villageCode &&
      ['code', 'village', 'commune', 'district', 'province'].every((k) => recA.placeOfBirth[k] === recA.residenceAtBirth[k]),
    { issuingCommune: certA.body.issuingCommune, placeOfBirth: recA.placeOfBirth, residenceAtBirth: recA.residenceAtBirth },
  );
  check('hospital never on the certificate (name or village)', ![hospitalA.name, hospitalA.nameKh, hospitalA.placeCode].some((x) => JSON.stringify(certA.body).includes(x)));

  step('Public QR verification (like verify.gov.kh)');
  const vA = await http<Any>('GET', `${INST}/moi/verify/${cA.body.qrToken}`);
  info('answer', vA.body);
  check(
    'status=valid with certificate no., child name (Kh + Latin), issue date, issuing commune only',
    vA.body.status === 'valid' && Object.keys(vA.body).sort().join() === 'certificateNo,childNameEn,childNameKh,issueDate,issuingCommune,status',
    vA.body,
  );
  check(
    "verify answer has no KIDC and no parents' data",
    ![ridA, NID.A_MOTHER, NID.A_FATHER, recA.mother.lastNameEn, recA.mother.firstNameKh, recA.father.firstNameEn].some((x) => JSON.stringify(vA.body).includes(x)),
  );
  // Forgery: rewrite the issue date inside the QR payload but keep MOI's signature.
  const [qrBody, qrSig] = (cA.body.qrToken as string).split('.') as [string, string];
  const forgedPayload = { ...JSON.parse(Buffer.from(qrBody, 'base64url').toString('utf8')), d: '2001-01-01' };
  const forged = `${Buffer.from(JSON.stringify(forgedPayload)).toString('base64url')}.${qrSig}`;
  const vBad = await http<Any>('GET', `${INST}/moi/verify/${forged}`);
  info('forged token (issue date changed to 2001-01-01)', vBad.body);
  check('forged QR → status=invalid', vBad.body.status === 'invalid' && vBad.body.reason === 'SIGNATURE_INVALID');
  // Re-encoding the signature's last char (padding bits only) is also refused.
  const lastCh = qrSig.slice(-1);
  const reencoded = `${qrBody}.${qrSig.slice(0, -1)}${lastCh === 'A' ? 'B' : 'A'}`;
  const vRe = await http<Any>('GET', `${INST}/moi/verify/${reencoded}`);
  check('non-canonical signature encoding → status=invalid', vRe.body.status === 'invalid');

  if (FAMILY_BOOK) {
    step('Family book: MOI told the commune police over CamDX (family-book-member-add) right after issuing the record');
    const fbA = cA.body.familyBook as Any;
    info('family book', fbA);
    check(
      "child added to the parents' family book FB-120101-0035 as កូន (line 3)",
      fbA?.status === 'ADDED' && fbA.familyBookNo === 'FB-120101-0035' && fbA.seq === 3 && fbA.relationship === 'កូន',
      fbA,
    );
    const bookA = await http<Any>('GET', `${INST}/commune-police/office/family-books/FB-120101-0035`);
    const lineA = (bookA.body.members as Any[] | undefined)?.find((m: Any) => m.kidc === ridA);
    check(
      'the line came from MOI, with the birth record (certificate no., version 1) as evidence',
      lineA?.source === 'MOI' && lineA.evidence?.recordRef?.certificateNo === recA.certificateNo && lineA.evidence?.recordRef?.version === 1,
      lineA,
    );
    const fbMsg = ((await http<Any[]>('GET', `${GW}/exchange/requests/${fbA?.gatewayRequestId}`)).body ?? []).find((r: Any) => r.service?.endsWith('/family-book-member-add'));
    const fieldsA = [...new Set(((fbMsg?.fieldsSent ?? []) as string[]).map((x) => x.split('.')[0]))].sort();
    info('fields MOI sent', fieldsA.join(', '));
    check(
      "minimal: KIDC, name, sex, date of birth, parents' IDs, record ref (no informant, no occupation, no place of birth)",
      fieldsA.join() === 'dob,fatherNid,firstNameEn,firstNameKh,gender,kidc,lastNameEn,lastNameKh,motherNid,recordRef',
      fieldsA,
    );
  } else {
    check('MVP: MOI did not call the commune police (familyBook: null)', (cA.body as Any).familyBook === null, (cA.body as Any).familyBook);
  }

  // ══ Scenario B ══════════════════════════════════════════════════════════
  section('B. A name that breaks a rule is refused; a clerk change goes back to the parent once');
  step('Mother B starts the request with her slip and types the Latin family name inconsistently ("ចាន់" vs "KHAN")');
  const nB = await http<Any>('POST', `${INST}/moh/notifications`, { ...S.births.B, birthDatetime: birthNow() });
  const sessionB = await login({ nid: NID.B_MOTHER });
  const pB = portalReq(sessionB);
  const regB = (await pB.start({ noticeRef: nB.body.reference })).body.registrationId as string;
  const badB = await pB.names(regB, { ...S.childNames.B, lastNameEn: 'KHAN' });
  for (const i of (badB.body.details?.issues ?? []) as Any[]) info(`issue ${i.severity}`, `${i.code} — ${i.message}`);
  check('422 NAME_ROMANISATION_MISMATCH, nothing saved', badB.status === 422 && badB.body.details?.issues?.some((i: Any) => i.code === 'NAME_ROMANISATION_MISMATCH'), badB.body);
  const okB = await pB.names(regB, S.childNames.B);
  check('fixed: saved clean', okB.status === 200 && okB.body.issues.length === 0, okB.body.issues);
  const subB = await pB.submit(regB, NID.B_MOTHER);
  check('submitted with CamDigiKey', subB.status === 200 && subB.body.status === 'SUBMITTED', subB.body);

  step('Clerk: sex comes from MOH (refused); the clerk corrects the Latin spelling SOPHEA → SOPHA');
  const sexB = await http<Any>('PATCH', `${INST}/moi/registrations/${regB}`, { gender: 'M' });
  check('sex: 422 FIELD_OWNED_BY_MOH (only the hospital corrects its notice)', sexB.status === 422 && errOf(sexB) === 'FIELD_OWNED_BY_MOH', sexB.body);
  const editB = await http<Any>('PATCH', `${INST}/moi/registrations/${regB}`, { firstNameEn: 'SOPHA' });
  info('clerk changes', editB.body.clerkChanges);
  check('AWAITING_RECONFIRMATION with the diff (old → new)', editB.body.status === 'AWAITING_RECONFIRMATION' && editB.body.clerkChanges?.[0]?.old === 'SOPHEA' && editB.body.clerkChanges[0].new === 'SOPHA', editB.body);
  const apB = await http('POST', `${INST}/moi/registrations/${regB}/approve`);
  check('cannot approve while the parent has not re-confirmed (409)', apB.status === 409 && errOf(apB) === 'AWAITING_RECONFIRMATION', apB.body);

  step('Mother gets a portal notification (kind + link only), sees the diff and re-confirms once → registered');
  const notesB = (await pB.notifications()).body.notifications as Any[];
  check('notification BIRTH_REQUEST_RECONFIRM with a link, no personal data', notesB.some((n: Any) => n.kind === 'BIRTH_REQUEST_RECONFIRM' && n.link === `/portal?request=${regB}`) && !JSON.stringify(notesB).includes('SOPH'), notesB);
  const rcB = await pB.reconfirm(regB, NID.B_MOTHER);
  expectStatus(rcB, 200, 'POST reconfirm');
  check('CONFIRMED after one re-confirmation, KIDC issued', rcB.body.status === 'CONFIRMED' && isValidKidc(rcB.body.kidc ?? '') && rcB.body.reconfirmation?.method === 'CAMDIGIKEY', rcB.body);
  const certB = await http<Any>('GET', `${INST}/moi/clerk/records/${rcB.body.kidc}/certificate`);
  check('the certificate reads CHAN SOPHA', nameEn(certB.body.record ?? {}) === 'CHAN SOPHA', certB.body.record);
  if (FAMILY_BOOK) {
    const tasksB = await http<Any[]>('GET', `${INST}/commune-police/office/tasks?status=OPEN`);
    check('the mother holds no family book → task “ត្រូវបង្កើតសៀវភៅគ្រួសារ” at the police post', (tasksB.body ?? []).some((x: Any) => x.child?.kidc === rcB.body.kidc && x.status === 'OPEN'), tasksB.body);
  }

  section('B2. Hospital data is corrected by the hospital (seeded BN-FIX00303: born 03:15, really 13:15)');
  step('Mother D opens the request: the birth time is wrong; she cannot edit it, she clicks “រាយការណ៍កំហុស”');
  const sessionFix = await login({ nid: NID.D_MOTHER });
  const pFix = portalReq(sessionFix);
  const startFix = (await pFix.start({ noticeRef: 'BN-FIX00303' })).body as Any;
  const regFix = startFix.registrationId as string;
  info('birth time from MOH', startFix.notice?.birthAt);
  await pFix.names(regFix, { lastNameKh: 'ពេជ្រ', firstNameKh: 'ស្រីនិច', lastNameEn: 'PICH', firstNameEn: 'SREYNICH' });
  const repFix = await pFix.report(regFix, { field: 'birthAt', note: 'The baby was born at 13:15, not 03:15' });
  check('a correction request at MOH (PORTAL → reportBirthNoticeMistake)', repFix.status === 201 && repFix.body.status === 'OPEN', repFix.body);
  const blockedFix = await pFix.submit(regFix, NID.D_MOTHER);
  check('submit waits for the hospital (409 HOSPITAL_CORRECTION_OPEN)', blockedFix.status === 409 && errOf(blockedFix) === 'HOSPITAL_CORRECTION_OPEN', blockedFix.body);
  step('MOH panel “សំណើកែតម្រូវ”: the hospital corrects its notice (version 2) → the preview re-pulls it');
  const crFix = ((await http<Any[]>('GET', `${INST}/moh/correction-requests`)).body ?? []).find((x: Any) => x.noticeRef === 'BN-FIX00303' && x.status === 'OPEN');
  const fixedAt = new Date(Date.parse(startFix.notice.birthAt) + 10 * 3_600_000).toISOString();
  const resFix = await http<Any>('POST', `${INST}/moh/correction-requests/${crFix?.id}/resolve`, { value: fixedAt });
  check('corrected by the hospital', resFix.status === 200 && resFix.body.status === 'CORRECTED', resFix.body);
  const afterFix = (await pFix.get(regFix)).body as Any;
  check('the preview shows the new time, notice version 2', afterFix.notice?.birthAt === fixedAt && afterFix.notice.version === 2 && afterFix.canSubmit === true, afterFix.notice);
  const subFix = await pFix.submit(regFix, NID.D_MOTHER);
  const apFix = await http<Any>('POST', `${INST}/moi/registrations/${regFix}/approve`);
  check('submitted and approved: registered with the corrected time', subFix.status === 200 && apFix.status === 200 && isValidKidc(apFix.body.kidc ?? ''), apFix.body);

  section('B3. Unclaimed notices and the commune office');
  step('Seeded BN-OLD00025: unclaimed 25 days → highlighted with “រំលឹក”');
  const oldN = ((await http<Any[]>('GET', `${INST}/moi/birth-signals?commune=120202`)).body ?? []).find((x: Any) => x.noticeRef === 'BN-OLD00025');
  info('unclaimed', oldN);
  check('25 days: remind = true (20+), not yet late (30+)', oldN?.daysSinceBirth === 25 && oldN.remind === true && oldN.late === false, oldN);
  const remind = await http<Any>('POST', `${INST}/moi/birth-signals/BN-OLD00025/remind`);
  check('MOH reminds the mother (portal notification, or contact via the village chief)', remind.status === 200 && ['PORTAL', 'VILLAGE_CHIEF'].includes(remind.body.channel), remind.body);
  info('channel', remind.body.channel);
  step('The commune office: the clerk opens the same form for mother E at the counter; she confirms with a thumbprint');
  const officeStart = await http<Any>('POST', `${INST}/moi/registrations/office-requests`, { informantNid: NID.E_MOTHER, noticeRef: 'BN-OLD00025' });
  check('same form, channel COMMUNE_OFFICE', officeStart.status === 201 && officeStart.body.channel === 'COMMUNE_OFFICE', officeStart.body);
  const regE = officeStart.body.registrationId as string;
  await http('PATCH', `${INST}/moi/registrations/office-requests/${regE}`, { lastNameKh: 'ទេព', firstNameKh: 'សុខា', lastNameEn: 'TEP', firstNameEn: 'SOKHA' });
  const thumb = await http<Any>('POST', `${INST}/moi/registrations/office-requests/${regE}/submit`, { thumbprint: true });
  check('SUBMITTED with method THUMBPRINT', thumb.status === 200 && thumb.body.confirmation?.method === 'THUMBPRINT', thumb.body);
  const apE = await http<Any>('POST', `${INST}/moi/registrations/${regE}/approve`);
  check('approved → KIDC', apE.status === 200 && isValidKidc(apE.body.kidc ?? ''), apE.body);

  // ══ Scenario C ══════════════════════════════════════════════════════════
  section(`C. School enrolment (${nameEn(S.C)}, ${S.C.kidc}, born ${S.C.dob})`);
  step('Isolation probe: MOEYS calls MOI /moi/records directly, bypassing CamDX');
  const p1 = await http<Any>('GET', `${INST}/moeys/_probe/direct-moi/${S.C.kidc}`);
  info('attempt', p1.body.attempted);
  info('result', `HTTP ${p1.body.status} ${JSON.stringify(p1.body.body)}`);
  check('direct call refused: 403 GATEWAY_SIGNATURE_REQUIRED', p1.body.status === 403 && p1.body.body.error === 'GATEWAY_SIGNATURE_REQUIRED');

  step('Consent probe: MOEYS calls the gateway for the record with NO consent token');
  const p2 = await http<Any>('GET', `${INST}/moeys/_probe/no-consent/${S.C.kidc}`);
  info('result', `HTTP ${p2.body.status} ${JSON.stringify(p2.body.body)}`);
  check('gateway refused: 403 CONSENT_REQUIRED', p2.body.status === 403 && p2.body.body.error === 'CONSENT_REQUIRED');

  step('MOEYS asks the citizen portal for consent (over-asks: whole parents incl. ID numbers + placeOfBirth)');
  const crC = await requestConsent('MOEYS', 'SCHOOL_ENROLLMENT', [...SCHOOL_FIELDS.filter((f) => !f.includes('.')), 'mother', 'father', 'placeOfBirth'], S.C.kidc);
  info('consent request', crC);

  step('A stranger (SAM VEASNA, not on the birth record) tries to approve');
  const aBad = await approve(crC, await login({ nid: NID.STRANGER }));
  check('403 NOT_A_GUARDIAN', aBad.status === 403 && errOf(aBad) === 'NOT_A_GUARDIAN', aBad.body);

  step('Mother (LIM SOPHAL — proven by the birth record) approves');
  const aC = await approve(crC, await login({ nid: NID.C_MOTHER }));
  expectStatus(aC, 200, 'approve');
  check('the phone does not receive the token', !('consentToken' in aC.body));
  const tokenC = await collect('MOEYS', crC);
  const claimsC = decodeJwtUnsafe<ConsentClaims>(tokenC)!;
  const again = await http<Any>('GET', `${GW}/r1/CAMBODIA/GOV/PORTAL/CITIZEN_SERVICES/getConsentToken/${crC}`, undefined, asMember('MOEYS'));
  check('token can be collected only once (410)', again.status === 410, again.body);
  info('consent token claims', { aud: claimsC.aud, sub: claimsC.sub, purpose: claimsC.purpose, fields: claimsC.fields, approver: claimsC.approver, ttlMin: (claimsC.exp - claimsC.iat) / 60 });

  step('School enrols the child — no manual typing of names/DOB/gender/parents');
  const eC = await http<Any>('POST', `${INST}/moeys/enrollments`, { schoolId: 'S-PP-001', rootRecordId: S.C.kidc, consentToken: tokenC, grade: 1 });
  expectStatus(eC, 201, 'POST /moeys/enrollments');
  info('student', `${nameKh(eC.body.student)} / ${nameEn(eC.body.student)}, ${eC.body.student.gender}, ${eC.body.student.dob}`);
  info('parents as the school sees them', { mother: eC.body.student.mother, father: eC.body.student.father });
  info('fields received', eC.body.fieldsReceived);
  check('placeOfBirth stripped by gateway (ACL ∩ consent)', !eC.body.fieldsReceived.includes('placeOfBirth'));
  check(
    'parents narrowed to names: no ID number, DOB or place of birth of either parent',
    ['mother', 'father'].every((p) => eC.body.student[p] && Object.keys(eC.body.student[p]).sort().join() === 'firstNameEn,firstNameKh,lastNameEn,lastNameKh'),
    { mother: eC.body.student.mother, father: eC.body.student.father },
  );

  step('The same consent token replayed by GDI (wrong requester)');
  const replay = await http<Any>('POST', `${INST}/gdi/id-applications`, { rootRecordId: S.C.kidc, consentToken: tokenC });
  info('result', replay.body);
  check('403 CONSENT_INVALID (WRONG_REQUESTER)', replay.status === 403 && errOf(replay) === 'CONSENT_INVALID');

  step('A token is bound to its purpose: the mother approves a request for "MARKETING", the school tries to read with it');
  const crMkt = await requestConsent('MOEYS', 'MARKETING', ['lastNameKh'], S.C.kidc);
  await approve(crMkt, await login({ nid: NID.C_MOTHER }));
  const wrongPurpose = await readRecord('MOEYS', S.C.kidc, await collect('MOEYS', crMkt));
  info('result', wrongPurpose.body);
  check('403 CONSENT_INVALID (WRONG_PURPOSE): the ACL accepts only SCHOOL_ENROLLMENT', wrongPurpose.status === 403 && String(wrongPurpose.body.message).includes('WRONG_PURPOSE'), wrongPurpose.body);

  step('The mother withdraws her consent in the citizen portal (the token has not expired)');
  const beforeRevoke = await readRecord('MOEYS', S.C.kidc, tokenC);
  check('before: the school can still read with its token', beforeRevoke.status === 200, beforeRevoke.body);
  const stranger = await http<Any>('POST', `${INST}/portal/consent-requests/${crC}/revoke`, {}, { authorization: `Bearer ${await login({ nid: NID.STRANGER })}` });
  check('a stranger cannot withdraw it (403 NOT_A_GUARDIAN)', stranger.status === 403 && errOf(stranger) === 'NOT_A_GUARDIAN', stranger.body);
  const revoked = await http<Any>('POST', `${INST}/portal/consent-requests/${crC}/revoke`, {}, { authorization: `Bearer ${await login({ nid: NID.C_MOTHER })}` });
  check('withdrawn → REVOKED', revoked.status === 200 && revoked.body.status === 'REVOKED', revoked.body);
  const afterRevoke = await readRecord('MOEYS', S.C.kidc, tokenC);
  info('result', afterRevoke.body);
  check('after: CamDX refuses the same, unexpired token (403 CONSENT_REVOKED)', afterRevoke.status === 403 && errOf(afterRevoke) === 'CONSENT_REVOKED', afterRevoke.body);
  check('the token had not expired', claimsC.exp * 1000 > Date.now());

  // ══ Scenario D ══════════════════════════════════════════════════════════
  section(`D. First national ID at 15 (${nameEn(S.D)}, ${S.D.kidc}, born ${S.D.dob})`);
  step('No ID card yet → no CamDigiKey account, so no portal sign-in (an account is opened with a national ID card)');
  const noAccount = await http<Any>('POST', `${INST}/camdigikey/login`, { rootRecordId: S.D.kidc });
  check('login with the birth record number is refused (400)', noAccount.status === 400, noAccount.body);
  const crD = await requestConsent('GDI', 'NATIONAL_ID_APPLICATION', GDI_FIELDS, S.D.kidc);
  const ruleD = (await http<Any>('GET', `${INST}/portal/consent-requests/${crD}`)).body.approverRule;
  info('approver rule', ruleD);
  check('rule GUARDIAN: a parent decides until the teen signs in to the portal', ruleD === 'GUARDIAN');

  step('A stranger cannot approve; the father (PICH SAMBATH) approves for his 15-year-old');
  const aStranger = await approve(crD, await login({ nid: NID.STRANGER }));
  check('403 NOT_A_GUARDIAN', aStranger.status === 403 && errOf(aStranger) === 'NOT_A_GUARDIAN', aStranger.body);
  info('message', (aStranger.body as Any).message);
  const aD = await approve(crD, await login({ nid: NID.D_FATHER }));
  expectStatus(aD, 200, 'approve');
  check('approved as GUARDIAN', aD.body.approverRole === 'GUARDIAN', aD.body);

  step('GDI: ID application pre-filled from the birth record (incl. both parents)');
  const gD = await http<Any>('POST', `${INST}/gdi/id-applications`, { rootRecordId: S.D.kidc, consentToken: await collect('GDI', crD) });
  expectStatus(gD, 201, 'POST /gdi/id-applications');
  info('status', gD.body.application.status);
  info('pre-filled', gD.body.application.prefilled);
  check('status AWAITING_BIOMETRICS', gD.body.application.status === 'AWAITING_BIOMETRICS');
  check('GDI received the parents in full (ID numbers included)', !!gD.body.application.prefilled.mother?.idNumber && !!gD.body.application.prefilled.father?.idNumber, gD.body.application.prefilled);

  step('Photo and fingerprints taken → GDI issues the card; the national ID register (MOI) assigns the number via CamDX');
  const iD = await http<Any>('POST', `${INST}/gdi/id-applications/${gD.body.application.id}/issue`, FIRST_CARD_D);
  expectStatus(iD, 201, 'POST /gdi/id-applications/:id/issue');
  const cardD = iD.body.application?.card as Any;
  info('card', cardD && { nid: cardD.nid, name: `${nameKh(cardD)} / ${nameEn(cardD)}`, heightCm: cardD.heightCm, valid: `${cardD.issuedDate} → ${cardD.expiredDate}` });
  if (cardD) for (const line of cardD.mrz as string[]) info('MRZ', line);
  check('status ISSUED with a 9-digit national ID number', iD.body.application?.status === 'ISSUED' && /^\d{9}$/.test(cardD?.nid ?? ''), iD.body);
  check('card filled from the root record (names, sex, date of birth)', !!cardD && nameEn(cardD) === nameEn(S.D) && cardD.gender === S.D.gender && cardD.dob === S.D.dob, cardD);
  const twice = await http<Any>('POST', `${INST}/gdi/id-applications/${gD.body.application.id}/issue`, FIRST_CARD_D);
  check('a second issue is refused (409 — one card per person)', twice.status === 409, twice.body);

  step('With the new card the teen opens CamDigiKey: the card details are checked against the ID card table (national_id.issued)');
  const cardDetails = cardD
    ? { idNumber: cardD.nid, ...Object.fromEntries(['firstNameKh', 'lastNameKh', 'firstNameEn', 'lastNameEn', 'gender', 'dob', 'issuedDate', 'expiredDate'].map((k) => [k, cardD[k]])) }
    : {};
  const kycD = await waitFor(async () => {
    const r = await http<Any>('POST', `${GW}/r1/CAMBODIA/GOV/${CAMDIGIKEY_KYC.member}/${CAMDIGIKEY_KYC.subsystem}/info-v2.1`, cardDetails, asMember('GDI'));
    return r.body?.data?.score === 100 ? r.body : null;
  });
  check('KYC info-v2.1 knows the new card → score 100', kycD?.data?.score === 100, kycD);
  const typo = await http<Any>('POST', `${INST}/camdigikey/register`, { ...cardDetails, dob: '2000-01-01' });
  check('a wrong date of birth → 422 IDENTITY_NOT_VERIFIED [dob]', typo.status === 422 && errOf(typo) === 'IDENTITY_NOT_VERIFIED' && typo.body.details?.incorrectFields?.join() === 'dob', typo.body);
  const regD = await http<Any>('POST', `${INST}/camdigikey/register`, cardDetails);
  expectStatus(regD, 201, 'POST /camdigikey/register');
  info('account', regD.body.user && { id: regD.body.user.id, nid: regD.body.user.nid, rootRecordId: regD.body.user.rootRecordId, kind: regD.body.user.kind });
  check('account linked to his birth record', regD.body.user?.rootRecordId === S.D.kidc, regD.body);
  const sessD = regD.body.sessionToken as string;
  const myCard = await http<Any>('GET', `${INST}/camdigikey/me/id-card`, undefined, { authorization: `Bearer ${sessD}` });
  check('digital ID card read from the register via CamDX (getIdCard)', myCard.status === 200 && myCard.body.card?.nid === cardD?.nid, myCard.body);
  const twiceD = await http<Any>('POST', `${INST}/camdigikey/register`, cardDetails);
  check('the same card cannot open a second account (409)', twiceD.status === 409, twiceD.body);

  step('Registered at CamDigiKey but not yet in the portal: a parent still decides');
  const crWait = await requestConsent('PASSPORT', 'PASSPORT_APPLICATION', ['lastNameKh'], S.D.kidc);
  const ruleWait = (await http<Any>('GET', `${INST}/portal/consent-requests/${crWait}`)).body.approverRule;
  check('rule still GUARDIAN: the teen has not signed in to the portal yet', ruleWait === 'GUARDIAN', ruleWait);

  step('Now only the teen decides (after signing in to the portal): passport office (18+) asks; the father is refused, the teen approves, the gateway refuses');
  // He signs in to the citizen portal with CamDigiKey: from now on only he decides about his own record.
  const teenPortal = await login({ nid: cardD?.nid ?? '' });
  const crP = await requestConsent('PASSPORT', 'PASSPORT_APPLICATION', ['lastNameKh', 'firstNameKh', 'lastNameEn', 'firstNameEn', 'dob', 'gender'], S.D.kidc);
  const pDad = await approve(crP, await login({ nid: NID.D_FATHER }));
  check('father → 403 SUBJECT_MUST_APPROVE', pDad.status === 403 && errOf(pDad) === 'SUBJECT_MUST_APPROVE', pDad.body);
  const pTeen = await approve(crP, teenPortal);
  check('teen approves as SUBJECT', pTeen.status === 200 && pTeen.body.approverRole === 'SUBJECT', pTeen.body);
  const pD = await http<Any>('POST', `${INST}/passport/applications`, { rootRecordId: S.D.kidc, consentToken: await collect('PASSPORT', crP) });
  info('result', pD.body);
  check('403 SUBJECT_TOO_YOUNG — nothing released to PASSPORT', pD.status === 403 && errOf(pD) === 'SUBJECT_TOO_YOUNG');

  // ══ Scenario E ══════════════════════════════════════════════════════════
  section(`E. Correction made once: holders told (field names only), they pull (${nameEn(S.E)} → TEP CHANMONY, ${S.E.kidc})`);
  step('Setup: the 16-year-old has no ID card (so no CamDigiKey); her mother consents to a high school and to GDI (both now hold a copy)');
  const crE1 = await requestConsent('MOEYS', 'SCHOOL_ENROLLMENT', SCHOOL_FIELDS, S.E.kidc);
  const sessE = await login({ nid: NID.E_MOTHER });
  await approve(crE1, sessE);
  const tE1 = await collect('MOEYS', crE1);
  const eE = await http<Any>('POST', `${INST}/moeys/enrollments`, { schoolId: 'S-PP-002', rootRecordId: S.E.kidc, consentToken: tE1, grade: 10 });
  expectStatus(eE, 201, 'school enrolment');
  const crE2 = await requestConsent('GDI', 'NATIONAL_ID_APPLICATION', GDI_FIELDS, S.E.kidc);
  await approve(crE2, sessE);
  const tE2 = await collect('GDI', crE2);
  const gE = await http<Any>('POST', `${INST}/gdi/id-applications`, { rootRecordId: S.E.kidc, consentToken: tE2 });
  expectStatus(gE, 201, 'GDI application');
  info('school copy', nameEn(eE.body.student));
  info('GDI copy', nameEn(gE.body.application.prefilled));

  step('Commune clerk: NAME_LATIN_SPELLING correction (once)');
  const certE1 = await http<Any>('GET', `${INST}/moi/clerk/records/${S.E.kidc}/certificate`); // the copy the family holds (v1)
  info('copy signed by', `${certE1.body.registrar.titleKh} ${certE1.body.registrar.name}`);
  check('acting sangkat chief → ចៅសង្កាត់ស្តីទី on the certificate', certE1.body.registrar.titleKh === 'ចៅសង្កាត់ស្តីទី' && certE1.body.registrar.acting === true, certE1.body.registrar);
  const corr = await http<Any>('POST', `${INST}/moi/records/${S.E.kidc}/corrections`, {
    type: 'NAME_LATIN_SPELLING',
    changes: { firstNameEn: 'CHANMONY' },
    reason: 'Spelling error on the original certificate',
    requestedBy: 'CLERK-120202-01',
  });
  expectStatus(corr, 201, 'POST corrections');
  info('result', { version: corr.body.version, changedFields: corr.body.changedFields, before: corr.body.before, after: corr.body.after, eventId: corr.body.eventId });
  const vOld = await http<Any>('GET', `${INST}/moi/verify/${certE1.body.qrToken}`);
  const certE2 = await http<Any>('GET', `${INST}/moi/clerk/records/${S.E.kidc}/certificate`);
  const vNew = await http<Any>('GET', `${INST}/moi/verify/${certE2.body.qrToken}`);
  info('QR of the old copy / the reprint', `${vOld.body.status} / ${vNew.body.status}`);
  check('old printed copy → superseded; reprint (v2) → valid', vOld.body.status === 'superseded' && vNew.body.status === 'valid', { old: vOld.body, reprint: vNew.body });

  step('Outbox tells the holders (MOEYS, GDI) which fields changed — not PASSPORT; each holder pulls the values (getRecordUpdate)');
  const synced = await waitFor(async () => {
    const [st, ga] = await Promise.all([
      http<Any[]>('GET', `${INST}/moeys/students?rootRecordId=${S.E.kidc}`),
      http<Any[]>('GET', `${INST}/gdi/id-applications?rootRecordId=${S.E.kidc}`),
    ]);
    const s = st.body[0];
    const g = ga.body[0];
    return s?.firstNameEn === 'CHANMONY' && g?.prefilled?.firstNameEn === 'CHANMONY' ? { s, g } : null;
  });
  check('school student record updated', !!synced);
  check('GDI application updated', !!synced);
  if (synced) {
    info('MOEYS change log', synced.s.changes.map((c: Any) => `${c.field}: ${JSON.stringify(c.oldValue)} → ${JSON.stringify(c.newValue)} (${c.correctionType})`));
    info('GDI change log', synced.g.changeLog.map((c: Any) => `${c.field}: ${JSON.stringify(c.oldValue)} → ${JSON.stringify(c.newValue)} (${c.correctionType})`));
  }
  const auditE = (await http<Any[]>('GET', `${GW}/audit?subject=${S.E.kidc}`)).body;
  const deliveries = auditE.filter((a) => a.service.startsWith('EVENT record.corrected (delivery)'));
  info('notices', deliveries.map((d) => `${d.client} ${d.status} sent=${(d.fieldsSent as string[]).filter((f) => f.startsWith('data.')).join(',')}`));
  check('exactly MOEYS + GDI were told', deliveries.map((d) => d.client).sort().join() === 'GDI,MOEYS', deliveries);
  check(
    'the notice carries field names only: version, type, legal basis, changed field names — no values',
    deliveries.every((d) => d.fieldsReturned.length === 0 && (d.fieldsSent as string[]).filter((f) => f.startsWith('data.')).every((f) => /^data\.(version|correctionType|legalBasis|changedFields)/.test(f))),
    deliveries.map((d) => d.fieldsSent),
  );
  const pulls = auditE.filter((a) => a.service === 'MOI/CIVIL_REGISTRY/getRecordUpdate');
  info('pulls', pulls.map((p) => `${p.client} ${p.status} fields=${p.fieldsReturned.join(',')}`));
  check(
    'MOEYS and GDI pulled the value through CamDX, receiving only the corrected field (+ kidc)',
    pulls.map((p) => `${p.client.split('/')[2]}:${p.status}:${[...p.fieldsReturned].sort().join('+')}`).sort().join() === 'GDI:OK:firstNameEn+kidc,MOEYS:OK:firstNameEn+kidc',
    pulls,
  );
  const outsider = await http<Any>('GET', `${GW}/r1/CAMBODIA/GOV/MOI/CIVIL_REGISTRY/getRecordUpdate/${S.E.kidc}?since=0`, undefined, asMember('PASSPORT'));
  check('PASSPORT never held the record → cannot pull it (403 NOT_A_HOLDER)', outsider.status === 403 && errOf(outsider) === 'NOT_A_HOLDER', outsider.body);

  // ══ Scenario F ══════════════════════════════════════════════════════════
  section('F. A completely different name is not a correction');
  step('Clerk tries NAME_LATIN_SPELLING "TEP CHANMONY" → "SAO VICHEKA"');
  const f1 = await http<Any>('POST', `${INST}/moi/records/${S.E.kidc}/corrections`, {
    type: 'NAME_LATIN_SPELLING',
    changes: { lastNameEn: 'SAO', firstNameEn: 'VICHEKA' },
    reason: 'Family wants a new name',
    requestedBy: 'CLERK-120202-01',
  });
  info('result', f1.body);
  check('422 COURT_ORDER_REQUIRED', f1.status === 422 && errOf(f1) === 'COURT_ORDER_REQUIRED');
  step('Clerk tries a change of name (NAME_CHANGE) without a court decision number');
  const f2 = await http<Any>('POST', `${INST}/moi/records/${S.E.kidc}/corrections`, {
    type: 'NAME_CHANGE',
    changes: { lastNameEn: 'SAO', firstNameEn: 'VICHEKA' },
    reason: 'Family wants a new name',
    requestedBy: 'CLERK-120202-01',
  });
  info('result', f2.body);
  check('422 COURT_ORDER_REQUIRED', f2.status === 422 && errOf(f2) === 'COURT_ORDER_REQUIRED');
  const hist = await http<Any>('GET', `${INST}/moi/records/${S.E.kidc}/corrections`);
  check('record still at version 2 (only the spelling fix applied)', hist.body.currentVersion === 2, hist.body.currentVersion);

  step('The court decided (decision ១២៣/២០២៦): the clerk enters its number with the new name, Khmer and Latin');
  const f3 = await http<Any>('POST', `${INST}/moi/records/${S.E.kidc}/corrections`, {
    type: 'NAME_CHANGE',
    changes: { lastNameKh: 'សៅ', firstNameKh: 'វិច្ឆិកា', lastNameEn: 'SAO', firstNameEn: 'VICHEKA' },
    courtDecisionNo: '១២៣/២០២៦',
    reason: 'Court decision',
    requestedBy: 'CLERK-120202-01',
  });
  info('result', { version: f3.body.version, legalBasis: f3.body.legalBasis, courtDecisionNo: f3.body.courtDecisionNo, changedFields: f3.body.changedFields });
  check('applied as v3, by court decision ១២៣/២០២៦', f3.status === 201 && f3.body.version === 3 && f3.body.legalBasis === 'COURT_DECISION' && f3.body.courtDecisionNo === '១២៣/២០២៦', f3.body);
  const histF = await http<Any>('GET', `${INST}/moi/records/${S.E.kidc}/corrections`);
  check('the decision number is kept with the revision', histF.body.revisions.at(-1)?.courtDecisionNo === '១២៣/២០២៦', histF.body.revisions.at(-1));
  const renamed = await waitFor(async () => {
    const st = await http<Any[]>('GET', `${INST}/moeys/students?rootRecordId=${S.E.kidc}`);
    return st.body[0]?.lastNameEn === 'SAO' ? st.body[0] : null;
  });
  check('the school pulled the new name like any correction', !!renamed, renamed);

  // ══ CamDigiKey KYC (mirrors the published API) ═══════════════════════════
  section(`G. CamDigiKey KYC — /r1/CAMBODIA/GOV/${CAMDIGIKEY_KYC.member}/${CAMDIGIKEY_KYC.subsystem}/{endpoint}`);
  const kycUrl = (endpoint: string) => `${GW}/r1/CAMBODIA/GOV/${CAMDIGIKEY_KYC.member}/${CAMDIGIKEY_KYC.subsystem}/${endpoint}`;
  const mum = CITIZENS.find((c) => c.nid === NID.A_MOTHER)!;
  const card = {
    idNumber: mum.nid,
    firstNameKh: mum.firstNameKh,
    lastNameKh: mum.lastNameKh,
    firstNameEn: mum.firstNameEn,
    lastNameEn: mum.lastNameEn,
    gender: mum.gender,
    dob: mum.dob,
    issuedDate: mum.issuedDate,
    expiredDate: mum.expiredDate,
  };
  step("MOH checks a mother's ID card details with info-v2.1 (all fields match)");
  const k1 = await http<Any>('POST', kycUrl('info-v2.1'), card, asMember('MOH'));
  info('response', k1.body);
  check('error 0, score 100, incorrectFields []', k1.status === 200 && k1.body.error === 0 && k1.body.data?.score === 100 && k1.body.data.incorrectFields.length === 0, k1.body);
  step('Same card with a wrong date of birth and Latin family name (ocr-idcard-v2.1)');
  const k2 = await http<Any>('POST', kycUrl('ocr-idcard-v2.1'), { ...card, dob: '1999-01-01', lastNameEn: 'SOKH' }, asMember('MOH'));
  info('response', k2.body);
  check('incorrectFields lists lastNameEn and dob; score < 100', k2.body.error === 0 && k2.body.data?.incorrectFields.sort().join() === 'dob,lastNameEn' && k2.body.data.score < 100, k2.body);
  step('Unknown ID number; and a school (not on the KYC ACL) tries the API');
  const k3 = await http<Any>('POST', kycUrl('info-face-v2.1'), { ...card, idNumber: '999999999' }, asMember('GDI'));
  check('unknown ID → error ≠ 0, data null', k3.body.error !== 0 && k3.body.data === null, k3.body);
  const k4 = await http<Any>('POST', kycUrl('info-v2.1'), card, asMember('MOEYS'));
  check('MOEYS → 403 ACCESS_DENIED at the gateway', k4.status === 403 && errOf(k4) === 'ACCESS_DENIED', k4.body);

  // ══ Scenario H (Flow 2) ═════════════════════════════════════════════════
  section(`H. Flow 2: enrolling at school from the school's QR form (${nameEn(S.C)} and ${nameEn(S.C2)}, Tonle Basak Primary School)`);
  const FORM_H = 'EF-S-PP-003';
  step("The school's QR opens its form in the citizen portal: the form comes from MoEYS over CamDX; the children from MoI");
  const motherH = await login({ nid: NID.C_MOTHER });
  const pH = { authorization: `Bearer ${motherH}` };
  const formH = await http<Any>('GET', `${INST}/portal/me/school-forms/${FORM_H}`, undefined, pH);
  info('form', formH.body.form && { id: formH.body.form.id, school: formH.body.form.school.name, year: formH.body.form.schoolYear, fields: formH.body.form.fields });
  const kidsH = (formH.body.children ?? []) as Any[];
  info('children', kidsH.map((c) => `${c.lastNameEn} ${c.firstNameEn} (${c.age}) → grade ${c.eligibility.suggestedGrade}${c.eligibility.selectable ? '' : ` · ${c.eligibility.reason}`}`));
  check('two children, filled from MoI with the parents’ names (no ID numbers)', kidsH.length === 2 && kidsH.every((c) => c.mother?.lastNameKh && c.eligibility.selectable) && !JSON.stringify(kidsH).includes('idNumber'), formH.body);
  step('She ticks both and confirms once: one consent per child, for this school and these fields');
  const applyH = await http<Any>('POST', `${INST}/portal/me/school-forms/${FORM_H}/apply`, { children: kidsH.map((c) => ({ kidc: c.kidc, grade: c.eligibility.suggestedGrade })), contactPhone: '012345678' }, pH);
  check('sent to the school (SENT ×2)', applyH.status === 201 && applyH.body.applications?.length === 2 && applyH.body.applications.every((a: Any) => a.status === 'SENT'), applyH.body);
  step('The school collects each consent and pulls the record from MoI itself (ACL ∩ consent)');
  const receivedH = await waitFor(async () => {
    const list = (await http<Any[]>('GET', `${INST}/moeys/enrollment-applications?school=S-PP-003`)).body ?? [];
    const mine = list.filter((a) => applyH.body.applications?.some((x: Any) => x.id === a.id));
    return mine.length === 2 && mine.every((a) => a.status === 'RECEIVED') ? mine : null;
  });
  info('received', receivedH?.map((a: Any) => `${a.preview?.lastNameEn} ${a.preview?.firstNameEn}: ${a.fieldsReceived.join(', ')}`));
  check('both received, filled, no ID numbers', !!receivedH && receivedH.every((a: Any) => a.preview?.firstNameEn && !JSON.stringify(a.preview).includes('idNumber')), receivedH);
  step('The school accepts one and refuses the other; the mother sees both answers in the portal');
  const [firstH, secondH] = receivedH ?? [];
  const accH = await http<Any>('POST', `${INST}/moeys/enrollment-applications/${firstH?.id}/accept`, { className: `${firstH?.grade}A` });
  const refH = await http<Any>('POST', `${INST}/moeys/enrollment-applications/${secondH?.id}/refuse`, { reason: 'No place left in this grade' });
  check('accepted and refused', accH.status === 200 && accH.body.status === 'ACCEPTED' && refH.status === 200 && refH.body.status === 'REFUSED', { accH: accH.body, refH: refH.body });
  const mineH = ((await http<Any>('GET', `${INST}/portal/me/school-applications`, undefined, pH)).body.applications ?? []) as Any[];
  info('My school applications', mineH.map((a) => `${a.child?.firstNameEn}: ${a.status}${a.className ? ` ${a.className}` : ''}${a.refusedReason ? ` (${a.refusedReason})` : ''}`));
  check('the portal shows ACCEPTED and REFUSED (fetched from MoEYS, not stored)', mineH.some((a) => a.id === firstH?.id && a.status === 'ACCEPTED') && mineH.some((a) => a.id === secondH?.id && a.status === 'REFUSED'), mineH);
  const notesH = ((await http<Any>('GET', `${INST}/portal/me/notifications`, undefined, pH)).body.notifications ?? []) as Any[];
  check('notified in the portal (kind + link only)', notesH.some((n) => n.kind === 'SCHOOL_APPLICATION_ACCEPTED') && notesH.some((n) => n.kind === 'SCHOOL_APPLICATION_REFUSED'), notesH);
  step('Only for her own children: a stranger cannot apply for them');
  const strangerH = await http<Any>('POST', `${INST}/portal/me/school-forms/${FORM_H}/apply`, { children: [{ kidc: S.C2.kidc, grade: 3 }] }, { authorization: `Bearer ${await login({ nid: NID.STRANGER })}` });
  check('stranger → 403 NOT_A_GUARDIAN', strangerH.status === 403 && errOf(strangerH) === 'NOT_A_GUARDIAN', strangerH.body);

  // ══ Flow 3 ══════════════════════════════════════════════════════════════
  section(`I. Flow 3: a first national ID card applied for in the portal (${nameEn(S.A2)}, ${S.A2.kidc}, 15)`);
  step('Her mother signs in: the portal shows that her daughter, now 15, can get her first card');
  const motherI = { authorization: `Bearer ${await login({ nid: NID.A_MOTHER })}` };
  const cardsI = (await http<Any>('GET', `${INST}/portal/me/id-cards`, undefined, motherI)).body;
  const teenI = (cardsI.children ?? []).find((c: Any) => c.kidc === S.A2.kidc);
  info('children', (cardsI.children ?? []).map((c: Any) => `${c.lastNameEn} ${c.firstNameEn} (${c.age}): ${c.eligibility.selectable ? 'can apply' : c.eligibility.reason}`));
  check('the 15-year-old can apply; younger children cannot (TOO_YOUNG)', teenI?.eligibility.selectable === true && (cardsI.children ?? []).filter((c: Any) => c.age < 15).every((c: Any) => c.eligibility.reason === 'TOO_YOUNG'), cardsI.children);
  step('She picks the ID office and types the current address, and confirms once (the consent for GDI)');
  const homeI = '12010103';
  const sentI = await http<Any>('POST', `${INST}/portal/me/id-cards`, { kidc: S.A2.kidc, officeId: 'GDI-PP-CKM', residenceVillageCode: homeI }, motherI);
  check('sent to the ID office (SENT)', sentI.status === 201 && sentI.body.status === 'SENT', sentI.body);
  step('GDI collects the consent and pulls the record from MoI itself: the teen can come to the office');
  const readyI = await waitFor(async () => {
    const a = ((await http<Any>('GET', `${INST}/portal/me/id-cards`, undefined, motherI)).body.applications ?? []).find((x: Any) => x.rootRecordId === S.A2.kidc);
    return a?.status === 'READY_FOR_COUNTER' ? a : null;
  });
  check('READY_FOR_COUNTER, and the mother is notified (kind + link)', !!readyI && ((await http<Any>('GET', `${INST}/portal/me/notifications`, undefined, motherI)).body.notifications ?? []).some((n: Any) => n.kind === 'ID_APPLICATION_READY'), readyI);
  step('At the counter: photo, fingerprints, height → the register gives the number and prints the typed address');
  const appI = ((await http<Any[]>('GET', `${INST}/gdi/id-applications?rootRecordId=${S.A2.kidc}`)).body ?? [])[0];
  const issuedI = await http<Any>('POST', `${INST}/gdi/id-applications/${appI?.id}/issue`, { heightCm: 158 });
  info('card', issuedI.body.application?.card && { nid: issuedI.body.application.card.nid, address: issuedI.body.application.card.address });
  check('card issued, address = the one the mother typed', issuedI.status === 201 && /^\d{9}$/.test(issuedI.body.application?.nid ?? '') && issuedI.body.application?.card?.address?.code === homeI, issuedI.body);
  const afterI = (await http<Any>('GET', `${INST}/portal/me/id-cards`, undefined, motherI)).body;
  check('the portal shows ISSUED with the number; the teen cannot be applied for again (HAS_CARD)', (afterI.applications ?? []).some((a: Any) => a.rootRecordId === S.A2.kidc && a.status === 'ISSUED') && (afterI.children ?? []).find((c: Any) => c.kidc === S.A2.kidc)?.eligibility.reason === 'HAS_CARD', afterI);

  // ══ Flow 4 ══════════════════════════════════════════════════════════════
  section(`J. Flow 4: a passport, applied for in the portal by the adult (${nameEn(S.E2)}, ${S.E2.kidc}, 20)`);
  step('He signs in: his details come from his ID card; his ID number was verified by CamDigiKey; he may apply');
  const motherJ = { authorization: `Bearer ${await login({ nid: NID.E_MOTHER })}` };
  const meJ = { authorization: `Bearer ${await login({ nid: NID.E_SON })}` };
  const viewJ = (await http<Any>('GET', `${INST}/portal/me/passport`, undefined, meJ)).body;
  info('me', viewJ.me && { nid: viewJ.me.nid, age: viewJ.me.age, card: viewJ.me.card && `${viewJ.me.card.lastNameEn} ${viewJ.me.card.firstNameEn}` });
  check('an adult with a birth record may apply', viewJ.eligibility?.selectable === true && viewJ.me?.rootRecordId === S.E2.kidc, viewJ);
  step('He picks the passport office and confirms once (his own consent)');
  const sentJ = await http<Any>('POST', `${INST}/portal/me/passport`, { officeId: 'PP-PNH' }, meJ);
  check('sent to the passport office (SENT)', sentJ.status === 201 && sentJ.body.status === 'SENT', sentJ.body);
  step('The passport office collects the consent and pulls the record from MoI (CamDX checks 18+)');
  const readyJ = await waitFor(async () => {
    const a = ((await http<Any>('GET', `${INST}/portal/me/passport`, undefined, meJ)).body.applications ?? [])[0];
    return a?.status === 'READY_FOR_COUNTER' ? a : null;
  });
  const officeJ = ((await http<Any[]>('GET', `${INST}/passport/office/applications`)).body ?? []).find((a: Any) => a.rootRecordId === S.E2.kidc);
  info('at the office', officeJ && { nid: officeJ.nidNumber, name: `${officeJ.prefilled?.lastNameEn} ${officeJ.prefilled?.firstNameEn}`, fields: Object.keys(officeJ.prefilled ?? {}) });
  check('READY_FOR_COUNTER, filled from MoI, ID verified, no parents’ ID numbers', !!readyJ && officeJ?.nidNumber === NID.E_SON && !JSON.stringify(officeJ?.prefilled ?? {}).includes('idNumber'), officeJ);
  step('At the counter: photo, fingerprints → the passport (valid 10 years)');
  const issuedJ = await http<Any>('POST', `${INST}/passport/office/applications/${officeJ?.id}/issue`);
  info('passport', issuedJ.body && { number: issuedJ.body.passportNumber, expires: issuedJ.body.expiresAt });
  check('passport issued', issuedJ.status === 200 && /^N\d{7}$/.test(issuedJ.body.passportNumber ?? ''), issuedJ.body);
  const kindsJ = async (auth: Any) => ((await http<Any>('GET', `${INST}/portal/me/notifications`, undefined, auth)).body.notifications ?? []).map((n: Any) => n.kind).filter((k: string) => k.startsWith('PASSPORT_'));
  const mineJ = await kindsJ(meJ);
  const hersJ = await kindsJ(motherJ);
  info('notifications', { his: mineJ, hisMother: hersJ });
  check('he is told; his mother is not (an adult decides for himself)', mineJ.includes('PASSPORT_ISSUED') && hersJ.length === 0, { mineJ, hersJ });

  step('Later the commune corrects his Latin given name: his card and passport now differ from the record (replacement needed)');
  const corrJ = await http<Any>('POST', `${INST}/moi/records/${S.E2.kidc}/corrections`, { type: 'NAME_LATIN_SPELLING', changes: { firstNameEn: 'CHANTHEA' }, reason: 'Latin spelling as in the family book', requestedBy: 'clerk' });
  const cardJ = (await http<Any>('GET', `${INST}/portal/me/id-card`, undefined, meJ)).body.card;
  const passFlagJ = await waitFor(async () => (((await http<Any>('GET', `${INST}/portal/me/passport`, undefined, meJ)).body.applications ?? [])[0]?.outdatedFields ?? []).includes('firstNameEn') || null);
  info('after the correction', { card: cardJ && { printed: cardJ.firstNameEn, outdatedFields: cardJ.outdatedFields }, passportFlagged: !!passFlagJ });
  check('card still printed CHANTHA, marked as differing; passport marked too', corrJ.status === 201 && cardJ?.firstNameEn === 'CHANTHA' && (cardJ?.outdatedFields ?? []).includes('firstNameEn') && !!passFlagJ, { corr: corrJ.body, cardJ });
  const replJ = ((await http<Any>('GET', `${INST}/portal/me/notifications`, undefined, meJ)).body.notifications ?? []).map((n: Any) => n.kind);
  const replMotherJ = ((await http<Any>('GET', `${INST}/portal/me/notifications`, undefined, motherJ)).body.notifications ?? []).map((n: Any) => n.kind).filter((k: string) => k.endsWith('_REPLACEMENT_NEEDED'));
  check('he is told to replace both; his mother is not', replJ.includes('ID_CARD_REPLACEMENT_NEEDED') && replJ.includes('PASSPORT_REPLACEMENT_NEEDED') && replMotherJ.length === 0, { replJ, replMotherJ });

  section(`K. Flow 5: a correction asked for in the portal; the commune clerk decides (${ridA}, born in section A)`);
  step('The mother sees her baby’s record with the details she may ask to correct (she decides for him)');
  const motherK = { authorization: `Bearer ${await login({ nid: NID.A_MOTHER })}` };
  const viewK = (await http<Any>('GET', `${INST}/portal/me/corrections`, undefined, motherK)).body;
  const babyK = (viewK.people ?? []).find((p: Any) => p.kidc === ridA);
  info('what the portal offers', { types: viewK.types, baby: babyK && { name: nameEn(babyK.current), role: babyK.role, eligibility: babyK.eligibility } });
  check('a parent may ask (role GUARDIAN); only the four clerical kinds', babyK?.role === 'GUARDIAN' && babyK?.eligibility?.selectable === true && (viewK.types ?? []).length === 4, babyK);
  step('A new name is not a clerical fix: the portal check says a court must order it');
  const courtK = await http<Any>('POST', `${INST}/portal/me/corrections/preview`, { kidc: ridA, type: 'NAME_LATIN_SPELLING', changes: { lastNameEn: 'SAO', firstNameEn: 'VICHEKA' }, reason: 'x' }, motherK);
  check('422 COURT_ORDER_REQUIRED (nothing sent to the commune)', courtK.status === 422 && errOf(courtK) === 'COURT_ORDER_REQUIRED', courtK.body);
  step('She checks a spelling fix (old → new), then sends it to the commune');
  const fixK = { kidc: ridA, type: 'NAME_LATIN_SPELLING', changes: { firstNameEn: 'SOVAN' }, reason: 'Spelled SOVAN in the family book' };
  const checkK = await http<Any>('POST', `${INST}/portal/me/corrections/preview`, fixK, motherK);
  info('check', checkK.body);
  check('clerical: firstNameEn SOVANN → SOVAN, version 2', checkK.status === 200 && checkK.body.after?.firstNameEn === 'SOVAN' && checkK.body.version === 2, checkK.body);
  const sentK = await http<Any>('POST', `${INST}/portal/me/corrections`, fixK, motherK);
  check('sent: PENDING at the commune, nothing applied yet', sentK.status === 201 && sentK.body.status === 'PENDING', sentK.body);
  const directK = await http('POST', `${GW}/r1/CAMBODIA/GOV/MOI/CIVIL_REGISTRY/requestCorrection`, fixK, asMember('MOEYS'));
  check('only the citizen portal may ask MoI for it (MOEYS → 403)', directK.status === 403, directK.body);
  step('Commune clerk: sees who asked (ID verified by CamDigiKey), old → new and why; applies it');
  const inboxK = ((await http<Any>('GET', `${INST}/moi/clerk/correction-requests`)).body.requests ?? []).find((r: Any) => r.id === sentK.body.id);
  info('clerk sees', inboxK && { by: `${inboxK.requester.nameEn} (${inboxK.requester.role}) ${inboxK.requester.nid}`, change: [inboxK.before.firstNameEn, inboxK.after.firstNameEn], reason: inboxK.reason });
  check('the request names the parent and her role', inboxK?.requester?.nid === NID.A_MOTHER && inboxK?.requester?.role === 'GUARDIAN', inboxK);
  const appliedK = await http<Any>('POST', `${INST}/moi/clerk/correction-requests/${sentK.body.id}/approve`, { clerk: 'CLERK-120101-01' });
  check('applied: an ordinary administrative correction, version 2', appliedK.status === 200 && appliedK.body.request?.status === 'APPLIED' && appliedK.body.result?.legalBasis === 'ADMINISTRATIVE' && appliedK.body.result?.version === 2, appliedK.body);
  const kindsK = ((await http<Any>('GET', `${INST}/portal/me/notifications`, undefined, motherK)).body.notifications ?? []).map((n: Any) => n.kind);
  const afterK = ((await http<Any>('GET', `${INST}/portal/me/corrections`, undefined, motherK)).body.requests ?? []).find((r: Any) => r.id === sentK.body.id);
  check('the mother is told and sees it corrected', kindsK.includes('CORRECTION_APPLIED') && afterK?.status === 'APPLIED' && afterK?.appliedVersion === 2, { kindsK, afterK });
  const laneK = await lane();
  check(
    'CamDX: portal → MoI (check, request, list), MoI → portal (notify)',
    ['PORTAL→MOI/CIVIL_REGISTRY/previewCorrectionRequest', 'PORTAL→MOI/CIVIL_REGISTRY/requestCorrection', 'PORTAL→MOI/CIVIL_REGISTRY/listCorrectionRequests', 'MOI→PORTAL/CITIZEN_SERVICES/notifyCitizen'].every((x) => laneK.includes(x)),
  );

  // ══ Audit ═══════════════════════════════════════════════════════════════
  for (const r of [S.C, S.D]) {
    section(`Audit log (family view) — ${r.key}: ${nameEn(r)} ${r.kidc}`);
    const rows = (await http<Any[]>('GET', `${GW}/audit?subject=${r.kidc}`)).body;
    console.log(`     ${'time(UTC)'.padEnd(10)}${'client'.padEnd(28)}${'service'.padEnd(14)}${'status'.padEnd(26)}${'purpose'.padEnd(25)}${'consent'.padEnd(10)}fields returned`);
    for (const a of rows) {
      const client = a.client.replace('CAMBODIA/GOV/', '');
      const status = `${a.status}${a.detail && a.status !== 'OK' ? ` ${a.detail}` : ''}`;
      console.log(
        `     ${a.createdAt.slice(11, 19).padEnd(10)}${client.padEnd(28)}${a.service.replace('MOI/CIVIL_REGISTRY/', '').padEnd(14)}${status.padEnd(26)}${(a.purpose ?? '-').padEnd(25)}${(a.consentId ? a.consentId.slice(0, 8) : '-').padEnd(10)}${a.fieldsReturned.join(', ') || '-'}`,
      );
    }
    check(`${r.key}: every access is audited (${rows.length} rows)`, rows.length > 0);
  }
  const consentsD = (await http<Any[]>('GET', `${INST}/portal/consents?subject=${S.D.kidc}`)).body;
  info(`Portal consents for D`, consentsD.map((c) => `${c.requesterMember}/${c.purpose}: ${c.status} by ${c.approverRole ?? '-'}`));

  // ══ Field minimisation report ═══════════════════════════════════════════
  section('Field minimisation — what each institution actually received (all audit rows)');
  const all = (await http<Any[]>('GET', `${GW}/audit?limit=1000`)).body;
  const aclByMember = new Map<string, Set<string>>();
  for (const a of registry.acl as Any[]) {
    const member = a.client.split('/')[2];
    aclByMember.set(member, new Set([...(aclByMember.get(member) ?? []), ...a.allowedFields]));
  }
  const received = new Map<string, Set<string>>();
  for (const a of all) {
    if (!['OK', 'DELIVERED'].includes(a.status) || a.fieldsReturned.length === 0) continue;
    const member = a.client.includes('/') ? a.client.split('/')[2] : a.client;
    received.set(member, new Set([...(received.get(member) ?? []), ...a.fieldsReturned]));
  }
  for (const member of ['MOH', 'CAMDIGIKEY', 'PORTAL', 'MOEYS', 'GDI', 'PASSPORT']) {
    const got = [...(received.get(member) ?? [])];
    const acl = aclByMember.get(member) ?? new Set<string>();
    const within = got.every((f) => [...acl].some((a) => pathCovers(a, f)));
    console.log(`     ${member.padEnd(11)} received: ${got.join(', ') || '(no personal data)'}`);
    check(`${member}: received ⊆ ACL`, within, { got, acl: [...acl] });
  }
  const moeysGot = [...(received.get('MOEYS') ?? [])];
  const forbidden = ['placeOfBirth', 'lunarDob', 'residenceAtBirth', 'mother.idNumber', 'father.idNumber', 'mother.dob', 'father.dob'];
  check('MOEYS never received placeOfBirth / lunarDob / residence / parent ID numbers or DOBs', !moeysGot.some((f) => forbidden.some((x) => pathCovers(f, x) || pathCovers(x, f))), moeysGot);
  // Flow 4: the passport office received records only for the adult who applied, never for the 15-year-old (D).
  const passportSubjects = new Set(
    all.filter((a: Any) => ['OK', 'DELIVERED'].includes(a.status) && a.fieldsReturned.length > 0 && String(a.client).split('/')[2] === 'PASSPORT').map((a: Any) => a.subjectRootRecordId),
  );
  check(`PASSPORT received only the adult's record (${S.E2.kidc}), never the 15-year-old's`, passportSubjects.has(S.E2.kidc) && !passportSubjects.has(S.D.kidc), [...passportSubjects]);
  if (!FAMILY_BOOK) {
    const police = all.filter((a: Any) => a.providerMember === 'COMMUNE_POLICE' || String(a.service).includes('family-book'));
    check('MVP: no message to the commune police in the whole audit log', police.length === 0, police);
  }

  // ══ Tamper-evident audit log ════════════════════════════════════════════
  section('Audit hash chain — each entry hashes the one before it');
  const chain = (await http<Any>('GET', `${GW}/exchange/chain`)).body;
  info('chain', `${chain.entries} entries, head #${chain.headSeq} ${String(chain.headHash).slice(0, 16)}…`);
  check(`audit log is an intact hash chain (${chain.entries} entries)`, chain.intact === true && chain.entries >= all.length, chain);

  // ══ Summary ═════════════════════════════════════════════════════════════
  section('Summary');
  console.log(`     ${passed} checks passed, ${failures.length} failed  (${FAMILY_BOOK ? 'with the family book: FEATURE_FAMILY_BOOK=true' : 'MVP: family book off'})`);
  for (const f of failures) console.log(`     ${C.red}✘ ${f}${C.reset}`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((err) => {
  console.error(`${C.red}demo crashed:${C.reset}`, err);
  process.exit(1);
});
