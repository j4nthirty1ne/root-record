/**
 * Root Record — end-to-end demo over HTTP (both apps must be running, DB freshly seeded):
 *   pnpm db:reset && pnpm start   (other terminal)   pnpm demo
 *
 * birth → validation → parent confirm → certificate + QR verify → school enrolment with parent consent (bound to its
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
  return p.body.token as string;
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

/** Clerk sends to parents → portal inbox (event) → parent confirms in the citizen portal. */
async function sendAndConfirm(registrationId: string, parentNid: string): Promise<HttpResult<Any>> {
  const sent = await http<Any>('POST', `${INST}/moi/registrations/${registrationId}/send-to-parents`);
  if (sent.status !== 200) return sent;
  const session = await login({ nid: parentNid });
  await waitFor(async () => {
    const inbox = await http<Any>('GET', `${INST}/portal/me/inbox`, undefined, { authorization: `Bearer ${session}` });
    return (inbox.body.registrations as Any[]).some((r) => r.registrationId === registrationId);
  });
  return http<Any>('POST', `${INST}/portal/me/registrations/${registrationId}/confirm`, undefined, { authorization: `Bearer ${session}` });
}

/**
 * Citizen portal: the parent (signed in with CamDigiKey) asks for the birth certificate → MoI pulls the
 * notice from MoH over CamDX and creates the commune's draft. Returns the draft made from `notificationId`.
 */
async function requestInPortal(parentNid: string, notificationId: string) {
  const session = await login({ nid: parentNid });
  const res = await http<Any>('POST', `${INST}/portal/me/birth-requests`, undefined, { authorization: `Bearer ${session}` });
  const req = res.status === 200 ? ((res.body.requests as Any[]).find((r) => r.notificationRef === notificationId) ?? null) : null;
  const draft = req ? (await http<Any>('GET', `${INST}/moi/registrations/${req.registrationId}`)).body : null;
  return { res, req, draft, session };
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
  section('A. Clean birth today → registers with no warnings');
  step('MOH: the hospital saves the birth notice (kept at MoH: nothing is pushed to the commune)');
  const nA = await http<Any>('POST', `${INST}/moh/notifications`, { ...S.births.A, birthDatetime: birthNow() });
  expectStatus(nA, 201, 'POST /moh/notifications');
  const noticeA = nA.body.notification.id as string;
  info('MOH notification', `${noticeA} status=${nA.body.notification.status} reference=${nA.body.reference}`);
  check('notice RECORDED at MoH, with a reference for the parents', nA.body.notification.status === 'RECORDED' && /^BN-[0-9A-F]{8}$/.test(nA.body.reference), nA.body);
  check('no moiDraft: the hospital no longer sends anything to MOI', !('moiDraft' in nA.body), Object.keys(nA.body));
  const inboxBefore = await http<Any[]>('GET', `${INST}/moi/registrations?commune=${S.births.A.parentsResidence.communeCode}`);
  check('the commune has no draft for it yet', !(inboxBefore.body ?? []).some((r: Any) => r.notificationRef === noticeA));
  const push = await http('POST', `${GW}/r1/CAMBODIA/GOV/MOI/CIVIL_REGISTRY/createDraft`, {}, asMember('MOH'));
  check('MOH cannot push a draft to MOI through CamDX any more (no such service)', push.status === 404 && errOf(push) === 'SERVICE_NOT_FOUND', push.body);

  step('Requests that must fail: a stranger asks; a browser, MOH and CamDigiKey try to bypass the portal');
  const strangerAsks = await requestInPortal(NID.STRANGER, noticeA);
  check('stranger: 404 NO_BIRTH_NOTICE (no notice names them)', strangerAsks.res.status === 404 && errOf(strangerAsks.res) === 'NO_BIRTH_NOTICE', strangerAsks.res.body);
  const direct = await http('POST', `${INST}/moi/registrations/requests`, { requesterNid: NID.A_MOTHER });
  check('direct MOI request refused (GATEWAY_SIGNATURE_REQUIRED)', direct.status === 403 && errOf(direct) === 'GATEWAY_SIGNATURE_REQUIRED', direct.body);
  const mohAsks = await http('POST', `${GW}/r1/CAMBODIA/GOV/MOI/CIVIL_REGISTRY/requestBirthRegistration`, { requesterNid: NID.A_MOTHER }, asMember('MOH'));
  check('only the citizen portal may ask on behalf of a parent (MOH → 403)', mohAsks.status === 403, mohAsks.body);
  const cdkAsks = await http('POST', `${GW}/r1/CAMBODIA/GOV/MOI/CIVIL_REGISTRY/requestBirthRegistration`, { requesterNid: NID.A_MOTHER }, asMember('CAMDIGIKEY'));
  check('CamDigiKey is identity only: it cannot ask either (403 ACCESS_DENIED)', cdkAsks.status === 403 && errOf(cdkAsks) === 'ACCESS_DENIED', cdkAsks.body);
  const injected = await http('POST', `${INST}/portal/me/birth-requests`, { requesterNid: NID.A_MOTHER }, { authorization: `Bearer ${strangerAsks.session}` });
  check('the browser cannot name the requester: its requesterNid is ignored, the stranger asks as themself (404)', injected.status === 404 && errOf(injected) === 'NO_BIRTH_NOTICE', injected.body);

  step('Mother signs in with CamDigiKey and asks in the citizen portal → CamDX → MOI pulls the notice from MoH (findBirthNotices)');
  const askA = await requestInPortal(NID.A_MOTHER, noticeA);
  expectStatus(askA.res, 200, 'POST /portal/me/birth-requests');
  const draftA = askA.draft as Any;
  check('the request returns the draft made from this notice', !!draftA, askA.res.body);
  check('draft records who asked and how (MOTHER, PORTAL)', draftA?.request?.requestedBy === 'MOTHER' && draftA.request.channel === 'PORTAL' && draftA.request.requestedByNid === NID.A_MOTHER, draftA?.request);
  const pulledA = await http<Any>('GET', `${INST}/moh/notifications/${noticeA}`);
  check('MoH marks the notice PULLED_BY_MOI', pulledA.body.status === 'PULLED_BY_MOI' && !!pulledA.body.pulledAt, pulledA.body);
  const askA2 = await requestInPortal(NID.A_MOTHER, noticeA);
  check('asking again returns the same draft (no duplicate)', askA2.req?.registrationId === askA.req?.registrationId, askA2.res.body);
  info('MOI draft', `${draftA.registrationId} child=${nameKh(draftA.fields)} / ${nameEn(draftA.fields)} gender=${draftA.fields.gender} dob=${draftA.fields.dob}`);
  info('parents (filled from the national ID register)', `mother=${nameEn(draftA.fields.mother)} ${draftA.fields.mother.dob}, father=${draftA.fields.father ? nameEn(draftA.fields.father) : '-'}`);
  info('place of birth', draftA.placeOfBirth);
  info('residence at birth (from the mother)', draftA.residenceAtBirth);
  info('lunar DOB (auto)', draftA.fields.lunarDob);
  check('draft has no issues (no warnings, no errors)', draftA.issues.length === 0, draftA.issues);
  const homeA = S.births.A.parentsResidence;
  const hospitalA = HOSPITALS.find((h) => h.id === S.births.A.hospitalId)!;
  info('addressed to', `${draftA.commune.nameKh} (${draftA.commune.code}) — the parents' residence; delivered at ${hospitalA.nameKh}, village ${hospitalA.placeCode}`);
  check(
    "notice delivered to the commune of the parents' residence (ទន្លេបាសាក់), not the hospital's (វត្តភ្នំ)",
    draftA.commune.code === homeA.communeCode && draftA.commune.code !== hospitalA.placeCode.slice(0, 6),
    draftA.commune,
  );
  check(
    "place of birth = residence at birth = the parents' residence (MoI handbook), not the hospital's village",
    draftA.fields.placeOfBirthCode === homeA.villageCode && draftA.fields.residenceVillageCode === homeA.villageCode && draftA.fields.communeCode === homeA.communeCode,
    { placeOfBirth: draftA.placeOfBirth, residenceAtBirth: draftA.residenceAtBirth, hospitalVillage: hospitalA.placeCode },
  );
  check('MOH keeps the place of delivery (ទីកន្លែងសម្រាល = the hospital village)', nA.body.notification.placeOfDeliveryCode === hospitalA.placeCode, nA.body.notification);
  check('birth weight and hospital name NOT on the birth record', !('birthWeightGrams' in draftA.fields) && !JSON.stringify(draftA).includes(nA.body.notification.hospitalName));

  step('Registrar sends the draft to the parents (MOI → citizen portal event)');
  const sentA = await http<Any>('POST', `${INST}/moi/registrations/${draftA.registrationId}/send-to-parents`);
  check('status AWAITING_PARENT', sentA.status === 200 && sentA.body.status === 'AWAITING_PARENT', sentA.body);
  const motherA = await login({ nid: NID.A_MOTHER });
  const inboxA = await waitFor(async () => {
    const r = await http<Any>('GET', `${INST}/portal/me/inbox`, undefined, { authorization: `Bearer ${motherA}` });
    return (r.body.registrations as Any[]).find((x) => x.registrationId === draftA.registrationId) ?? null;
  });
  check('confirmation request arrived in the portal inbox of the mother', !!inboxA, inboxA);

  step('Someone who is not a parent tries to confirm; a browser tries to bypass the portal');
  const strangerS = await login({ nid: NID.STRANGER });
  const badConfirm = await http('POST', `${INST}/portal/me/registrations/${draftA.registrationId}/confirm`, undefined, { authorization: `Bearer ${strangerS}` });
  check('stranger rejected with NOT_A_PARENT', badConfirm.status === 403 && errOf(badConfirm) === 'NOT_A_PARENT', badConfirm.body);
  const bypass = await http('POST', `${INST}/moi/registrations/${draftA.registrationId}/parent-confirm`, { confirmedByNid: NID.A_MOTHER });
  check('direct MOI parent-confirm refused (GATEWAY_SIGNATURE_REQUIRED)', bypass.status === 403 && errOf(bypass) === 'GATEWAY_SIGNATURE_REQUIRED', bypass.body);

  step('Mother confirms in the citizen portal → CONFIRMED, KIDC + register entry + signed QR');
  const cA = await http<Any>('POST', `${INST}/portal/me/registrations/${draftA.registrationId}/confirm`, undefined, { authorization: `Bearer ${motherA}` });
  expectStatus(cA, 200, 'confirm');
  const ridA = cA.body.kidc as string;
  info('KIDC', ridA);
  info('QR token', short(cA.body.qrToken, 60));
  check('KIDC (prototype): 1 + 8 random digits + Mod 11 check digit', isValidKidc(ridA ?? '') && ridA.startsWith('1'), ridA);
  const linked = await waitFor(async () => {
    const n = await http<Any>('GET', `${INST}/moh/notifications/${nA.body.notification.id}`);
    return n.body.rootRecordId === ridA ? n.body : null;
  });
  check('record.created event delivered → MOH notification linked to the KIDC', !!linked, linked);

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
  section('B. Inconsistent data is caught by validation before saving');
  step('Hospital typed the Latin name inconsistently: Kh "ចាន់ សុភា" vs Latin "KHAN SOPHEA"; the mother asks in the portal');
  const nB = await http<Any>('POST', `${INST}/moh/notifications`, { ...S.births.B, proposedLastNameEn: 'KHAN', birthDatetime: birthNow() });
  const askB = await requestInPortal(NID.B_MOTHER, nB.body.notification.id);
  const draftB = askB.draft as Any;
  const portalB = askB.req as Any;
  check('the portal shows the name rule to the mother', portalB.issues.some((i: Any) => i.code === 'NAME_ROMANISATION_MISMATCH') && portalB.canEditNames === true, portalB);
  for (const i of draftB.issues as Any[]) info(`issue ${i.severity}`, `${i.code} (${i.errorType}) — ${i.message}`);
  check('draft flagged NAME_ROMANISATION_MISMATCH', draftB.issues.some((i: Any) => i.code === 'NAME_ROMANISATION_MISMATCH'));

  step('Registrar tries to send the flawed draft to the parents');
  const cB1 = await http('POST', `${INST}/moi/registrations/${draftB.registrationId}/send-to-parents`);
  check('blocked with VALIDATION_FAILED (parents are not asked)', cB1.status === 422 && errOf(cB1) === 'VALIDATION_FAILED', cB1.body);

  step('Clerk edit with a gender typo (M, hospital said F) — must NOT be saved');
  const pB1 = await http<Any>('PATCH', `${INST}/moi/registrations/${draftB.registrationId}`, { gender: 'M' });
  for (const i of (pB1.body.details?.issues ?? []) as Any[]) info(`issue ${i.severity}`, `${i.code} — ${i.message}`);
  check('422 VALIDATION_FAILED incl. GENDER_MISMATCH_HOSPITAL', pB1.status === 422 && pB1.body.details.issues.some((i: Any) => i.code === 'GENDER_MISMATCH_HOSPITAL'));
  const gB = await http<Any>('GET', `${INST}/moi/registrations/${draftB.registrationId}`);
  check('stored draft unchanged (gender still F)', gB.body.fields.gender === 'F', gB.body.fields);

  step('The mother fixes the Latin family name in the portal (same rules as the clerk) → saved clean; she confirms');
  const fixB = (body: Any, session = askB.session) =>
    http<Any>('PATCH', `${INST}/portal/me/birth-requests/${draftB.registrationId}`, body, { authorization: `Bearer ${session}` });
  const strangerFix = await fixB({ lastNameEn: 'CHAN' }, await login({ nid: NID.STRANGER }));
  check('a stranger cannot change the names (404)', strangerFix.status === 404, strangerFix.body);
  const pB2 = await fixB({ lastNameEn: 'chan' });
  expectStatus(pB2, 200, 'portal: lastNameEn=CHAN');
  check('no remaining issues; the names read CHAN', pB2.body.issues.length === 0 && pB2.body.lastNameEn === 'CHAN', pB2.body);
  const gB2 = await http<Any>('GET', `${INST}/moi/registrations/${draftB.registrationId}`);
  check('the clerk sees that the parent changed the names', !!gB2.body.request?.parentEditedAt && gB2.body.issues.length === 0, gB2.body.request);
  const cB2 = await sendAndConfirm(draftB.registrationId, NID.B_MOTHER);
  expectStatus(cB2, 200, 'send to parents + mother confirms');
  info('KIDC', cB2.body.kidc);
  const lateFix = await fixB({ lastNameEn: 'CHANN' });
  check('after it was sent, the names can no longer be changed in the portal (409 NOT_A_DRAFT)', lateFix.status === 409 && errOf(lateFix) === 'NOT_A_DRAFT', lateFix.body);
  if (FAMILY_BOOK) {
    const fbB = (cB2.body as Any).familyBook as Any;
    check('the mother holds no family book → task “ត្រូវបង្កើតសៀវភៅគ្រួសារ” at the police post, the birth still registered', fbB?.status === 'PENDING_TASK' && fbB.task?.titleKh === 'ត្រូវបង្កើតសៀវភៅគ្រួសារ', fbB);
    const tasksB = await http<Any[]>('GET', `${INST}/commune-police/office/tasks?status=OPEN`);
    check('the task is open for this child', (tasksB.body ?? []).some((x: Any) => x.child?.kidc === cB2.body.kidc && x.status === 'OPEN'), tasksB.body);
  }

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
  const crP = await requestConsent('PASSPORT', 'PASSPORT_APPLICATION', ['lastNameKh', 'firstNameKh', 'lastNameEn', 'firstNameEn', 'dob', 'gender'], S.D.kidc);
  const pDad = await approve(crP, await login({ nid: NID.D_FATHER }));
  check('father → 403 SUBJECT_MUST_APPROVE', pDad.status === 403 && errOf(pDad) === 'SUBJECT_MUST_APPROVE', pDad.body);
  const pTeen = await approve(crP, await login({ nid: cardD?.nid ?? '' }));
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
  check('PASSPORT received nothing (only under-age request was refused)', !received.has('PASSPORT'));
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
