/**
 * Root Record — end-to-end demo over HTTP (both apps must be running, DB freshly seeded):
 *   pnpm db:reset && pnpm start   (other terminal)   pnpm demo
 *
 * birth → validation → parent confirm → QR verify → school enrolment with parent consent →
 * ID application at 15 with teen consent → correction propagates → audit log + minimisation report.
 * Every expectation is checked; the script exits 1 if any check fails.
 */
import { ConsentClaims, MEMBER_SUBSYSTEM, MemberCode, decodeJwtUnsafe, formatClientId, loadRootEnv, optionalEnv, requireEnv } from '@rr/shared';
import { NID, scenarios } from '../apps/institutions/prisma/fixtures';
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

async function login(identity: { nid?: string; rootRecordId?: string }): Promise<string> {
  const r = await http<Any>('POST', `${INST}/camdigikey/login`, identity);
  if (r.status !== 200) throw new Error(`login failed ${JSON.stringify(r.body)}`);
  return r.body.sessionToken as string;
}

/** Acting as an institution backend: its CamDX identity + member key. */
const asMember = (m: string) => ({
  'x-road-client': formatClientId(m, MEMBER_SUBSYSTEM[m as MemberCode]),
  authorization: `Bearer ${requireEnv(`MEMBER_KEY_${m}`)}`,
});

/** Institutions ask for consent THROUGH the gateway (the requester is the calling member). */
async function requestConsent(requesterMember: string, purpose: string, fields: string[], subject: string): Promise<string> {
  const r = await http<Any>('POST', `${GW}/r1/CAMBODIA/GOV/CAMDIGIKEY/CONSENT/createConsentRequest`, { purpose, fields, subjectRootRecordId: subject }, asMember(requesterMember));
  if (r.status !== 201) throw new Error(`consent request failed ${JSON.stringify(r.body)}`);
  return r.body.id as string;
}

/** After approval the requester collects its token (once); the phone of the citizen never holds it. */
async function collect(requesterMember: string, requestId: string): Promise<string> {
  const r = await http<Any>('GET', `${GW}/r1/CAMBODIA/GOV/CAMDIGIKEY/CONSENT/getConsentToken/${requestId}`, undefined, asMember(requesterMember));
  if (r.status !== 200) throw new Error(`token collection failed ${JSON.stringify(r.body)}`);
  return r.body.consentToken as string;
}

/** Clerk sends to parents → CamDigiKey inbox (event) → parent confirms in the app. */
async function sendAndConfirm(registrationId: string, parentNid: string): Promise<HttpResult<Any>> {
  const sent = await http<Any>('POST', `${INST}/moi/registrations/${registrationId}/send-to-parents`);
  if (sent.status !== 200) return sent;
  const session = await login({ nid: parentNid });
  await waitFor(async () => {
    const inbox = await http<Any>('GET', `${INST}/camdigikey/me/inbox`, undefined, { authorization: `Bearer ${session}` });
    return (inbox.body.registrations as Any[]).some((r) => r.registrationId === registrationId);
  });
  return http<Any>('POST', `${INST}/camdigikey/me/registrations/${registrationId}/confirm`, undefined, { authorization: `Bearer ${session}` });
}

function approve(requestId: string, session: string) {
  return http<Any>('POST', `${INST}/camdigikey/consent-requests/${requestId}/approve`, {}, { authorization: `Bearer ${session}` });
}

/** Wall-clock birth time = a few minutes ago (so DOB is today in Cambodia). */
const birthNow = () => new Date(Date.now() - 5 * 60_000).toISOString();

async function main(): Promise<void> {
  section('0. Health & CamDX registry');
  step('Both services up; gateway ACL matrix');
  const [hg, hi] = await Promise.all([http(`GET`, `${GW}/health`), http('GET', `${INST}/health`)]);
  check('gateway healthy', hg.status === 200);
  check('institutions healthy', hi.status === 200);
  const registry = (await http<Any>('GET', `${GW}/registry`)).body;
  for (const a of registry.acl as Any[]) {
    info(`ACL ${a.client.padEnd(36)} → ${a.service}`, `${a.allowedFields.join(', ') || '(no personal data)'}${a.minSubjectAge ? `  [subject ≥ ${a.minSubjectAge}]` : ''}`);
  }

  // ══ Scenario A ══════════════════════════════════════════════════════════
  section('A. Clean birth today → registers with no warnings');
  step('MOH: hospital birth notification (→ MOI draft via gateway)');
  const nA = await http<Any>('POST', `${INST}/moh/notifications`, { ...S.births.A, birthDatetime: birthNow() });
  expectStatus(nA, 201, 'POST /moh/notifications');
  const draftA = nA.body.moiDraft;
  info('MOH notification', `${nA.body.notification.id} status=${nA.body.notification.status}`);
  info('MOI draft', `${draftA.registrationId} child=${draftA.fields.nameKh} / ${draftA.fields.nameLatin} sex=${draftA.fields.sex} dob=${draftA.fields.dateOfBirth}`);
  info('pre-filled registration commune (from mother NID)', `${draftA.fields.provinceCode}/${draftA.fields.districtCode}/${draftA.fields.communeCode}`);
  info('lunar DOB (auto)', draftA.fields.lunarDateOfBirth);
  check('draft has no issues (no warnings, no errors)', draftA.issues.length === 0, draftA.issues);
  check('birth weight NOT sent to MOI', !('birthWeightGrams' in draftA.fields));

  step('Registrar sends the draft to the parents (MOI → CamDigiKey event)');
  const sentA = await http<Any>('POST', `${INST}/moi/registrations/${draftA.registrationId}/send-to-parents`);
  check('status AWAITING_PARENT', sentA.status === 200 && sentA.body.status === 'AWAITING_PARENT', sentA.body);
  const motherA = await login({ nid: NID.A_MOTHER });
  const inboxA = await waitFor(async () => {
    const r = await http<Any>('GET', `${INST}/camdigikey/me/inbox`, undefined, { authorization: `Bearer ${motherA}` });
    return (r.body.registrations as Any[]).find((x) => x.registrationId === draftA.registrationId) ?? null;
  });
  check('confirmation request arrived in the CamDigiKey inbox of the mother', !!inboxA, inboxA);

  step('Someone who is not a parent tries to confirm; a browser tries to bypass CamDigiKey');
  const strangerS = await login({ nid: NID.STRANGER });
  const badConfirm = await http('POST', `${INST}/camdigikey/me/registrations/${draftA.registrationId}/confirm`, undefined, { authorization: `Bearer ${strangerS}` });
  check('stranger rejected with NOT_A_PARENT', badConfirm.status === 403 && errOf(badConfirm) === 'NOT_A_PARENT', badConfirm.body);
  const bypass = await http('POST', `${INST}/moi/registrations/${draftA.registrationId}/parent-confirm`, { confirmedByNid: NID.A_MOTHER });
  check('direct MOI parent-confirm refused (GATEWAY_SIGNATURE_REQUIRED)', bypass.status === 403 && errOf(bypass) === 'GATEWAY_SIGNATURE_REQUIRED', bypass.body);

  step('Mother confirms in CamDigiKey → CONFIRMED, rootRecordId + signed QR');
  const cA = await http<Any>('POST', `${INST}/camdigikey/me/registrations/${draftA.registrationId}/confirm`, undefined, { authorization: `Bearer ${motherA}` });
  expectStatus(cA, 200, 'confirm');
  const ridA = cA.body.rootRecordId as string;
  info('rootRecordId', ridA);
  info('QR token', short(cA.body.qrToken, 60));
  check('rootRecordId format KH-{commune}-{yyyy}-{seq6}', /^KH-120101-\d{4}-\d{6}$/.test(ridA), ridA);
  const linked = await waitFor(async () => {
    const n = await http<Any>('GET', `${INST}/moh/notifications/${nA.body.notification.id}`);
    return n.body.rootRecordId === ridA ? n.body : null;
  });
  check('record.created event delivered → MOH notification linked to rootRecordId', !!linked, linked);

  step('Public QR verification (like verify.gov.kh)');
  const vA = await http<Any>('GET', `${INST}/moi/verify/${cA.body.qrToken}`);
  info('answer', vA.body);
  check('valid=true with issuing commune + issue date only', vA.body.valid === true && Object.keys(vA.body).sort().join() === 'document,issueDate,issuingCommune,valid');
  // Forgery: rewrite the issue date inside the QR payload but keep MOI's signature.
  const [qrBody, qrSig] = (cA.body.qrToken as string).split('.') as [string, string];
  const forgedPayload = { ...JSON.parse(Buffer.from(qrBody, 'base64url').toString('utf8')), d: '2001-01-01' };
  const forged = `${Buffer.from(JSON.stringify(forgedPayload)).toString('base64url')}.${qrSig}`;
  const vBad = await http<Any>('GET', `${INST}/moi/verify/${forged}`);
  info('forged token (issue date changed to 2001-01-01)', vBad.body);
  check('forged QR → valid=false', vBad.body.valid === false && vBad.body.reason === 'SIGNATURE_INVALID');
  // Re-encoding the signature's last char (padding bits only) is also refused.
  const lastCh = qrSig.slice(-1);
  const reencoded = `${qrBody}.${qrSig.slice(0, -1)}${lastCh === 'A' ? 'B' : 'A'}`;
  const vRe = await http<Any>('GET', `${INST}/moi/verify/${reencoded}`);
  check('non-canonical signature encoding → valid=false', vRe.body.valid === false);

  // ══ Scenario B ══════════════════════════════════════════════════════════
  section('B. Inconsistent data is caught by validation before saving');
  step('Hospital typed the Latin name inconsistently: Kh "ចាន់ សុភា" vs Latin "KHAN SOPHEA"');
  const nB = await http<Any>('POST', `${INST}/moh/notifications`, { ...S.births.B, proposedNameLatin: 'KHAN SOPHEA', birthDatetime: birthNow() });
  const draftB = nB.body.moiDraft;
  for (const i of draftB.issues as Any[]) info(`issue ${i.severity}`, `${i.code} (${i.errorType}) — ${i.message}`);
  check('draft flagged NAME_ROMANISATION_MISMATCH', draftB.issues.some((i: Any) => i.code === 'NAME_ROMANISATION_MISMATCH'));

  step('Registrar tries to send the flawed draft to the parents');
  const cB1 = await http('POST', `${INST}/moi/registrations/${draftB.registrationId}/send-to-parents`);
  check('blocked with VALIDATION_FAILED (parents are not asked)', cB1.status === 422 && errOf(cB1) === 'VALIDATION_FAILED', cB1.body);

  step('Clerk edit with a sex typo (M, hospital said F) — must NOT be saved');
  const pB1 = await http<Any>('PATCH', `${INST}/moi/registrations/${draftB.registrationId}`, { sex: 'M' });
  for (const i of (pB1.body.details?.issues ?? []) as Any[]) info(`issue ${i.severity}`, `${i.code} — ${i.message}`);
  check('422 VALIDATION_FAILED incl. SEX_MISMATCH_HOSPITAL', pB1.status === 422 && pB1.body.details.issues.some((i: Any) => i.code === 'SEX_MISMATCH_HOSPITAL'));
  const gB = await http<Any>('GET', `${INST}/moi/registrations/${draftB.registrationId}`);
  check('stored draft unchanged (sex still F)', gB.body.fields.sex === 'F', gB.body.fields);

  step('Clerk fixes the Latin name → saved clean; mother confirms');
  const pB2 = await http<Any>('PATCH', `${INST}/moi/registrations/${draftB.registrationId}`, { nameLatin: 'chan sophea' });
  expectStatus(pB2, 200, 'PATCH nameLatin=CHAN SOPHEA');
  check('no remaining issues', pB2.body.issues.length === 0, pB2.body.issues);
  const cB2 = await sendAndConfirm(draftB.registrationId, NID.B_MOTHER);
  expectStatus(cB2, 200, 'send to parents + mother confirms');
  info('rootRecordId', cB2.body.rootRecordId);

  // ══ Scenario C ══════════════════════════════════════════════════════════
  section(`C. School enrolment (${S.C.nameLatin}, ${S.C.rootRecordId}, born ${S.C.dateOfBirth})`);
  step('Isolation probe: MOEYS calls MOI /moi/records directly, bypassing CamDX');
  const p1 = await http<Any>('GET', `${INST}/moeys/_probe/direct-moi/${S.C.rootRecordId}`);
  info('attempt', p1.body.attempted);
  info('result', `HTTP ${p1.body.status} ${JSON.stringify(p1.body.body)}`);
  check('direct call refused: 403 GATEWAY_SIGNATURE_REQUIRED', p1.body.status === 403 && p1.body.body.error === 'GATEWAY_SIGNATURE_REQUIRED');

  step('Consent probe: MOEYS calls the gateway for the record with NO consent token');
  const p2 = await http<Any>('GET', `${INST}/moeys/_probe/no-consent/${S.C.rootRecordId}`);
  info('result', `HTTP ${p2.body.status} ${JSON.stringify(p2.body.body)}`);
  check('gateway refused: 403 CONSENT_REQUIRED', p2.body.status === 403 && p2.body.body.error === 'CONSENT_REQUIRED');

  step('MOEYS asks CamDigiKey for consent (over-asks: also placeOfBirth + parentNids)');
  const crC = await requestConsent('MOEYS', 'SCHOOL_ENROLLMENT', ['nameKh', 'nameLatin', 'dateOfBirth', 'sex', 'parents', 'placeOfBirth', 'parentNids'], S.C.rootRecordId);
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
  const again = await http<Any>('GET', `${GW}/r1/CAMBODIA/GOV/CAMDIGIKEY/CONSENT/getConsentToken/${crC}`, undefined, asMember('MOEYS'));
  check('token can be collected only once (410)', again.status === 410, again.body);
  info('consent token claims', { aud: claimsC.aud, sub: claimsC.sub, purpose: claimsC.purpose, fields: claimsC.fields, approver: claimsC.approver, ttlMin: (claimsC.exp - claimsC.iat) / 60 });

  step('School enrols the child — no manual typing of name/DOB/sex');
  const eC = await http<Any>('POST', `${INST}/moeys/enrollments`, { schoolId: 'S-PP-001', rootRecordId: S.C.rootRecordId, consentToken: tokenC, grade: 1 });
  expectStatus(eC, 201, 'POST /moeys/enrollments');
  info('student', `${eC.body.student.nameKh} / ${eC.body.student.nameLatin}, ${eC.body.student.sex}, ${eC.body.student.dateOfBirth}`);
  info('fields received', eC.body.fieldsReceived);
  check('placeOfBirth and parentNids stripped by gateway (ACL ∩ consent)', !eC.body.fieldsReceived.includes('placeOfBirth') && !eC.body.fieldsReceived.includes('parentNids'));

  step('The same consent token replayed by GDI (wrong requester)');
  const replay = await http<Any>('POST', `${INST}/gdi/id-applications`, { rootRecordId: S.C.rootRecordId, consentToken: tokenC });
  info('result', replay.body);
  check('403 CONSENT_INVALID (WRONG_REQUESTER)', replay.status === 403 && errOf(replay) === 'CONSENT_INVALID');

  // ══ Scenario D ══════════════════════════════════════════════════════════
  section(`D. First national ID at 15 (${S.D.nameLatin}, ${S.D.rootRecordId}, born ${S.D.dateOfBirth})`);
  const gdiFields = ['nameKh', 'nameLatin', 'dateOfBirth', 'sex', 'lunarDateOfBirth', 'placeOfBirth', 'parents', 'parentNids', 'nationality'];
  const crD = await requestConsent('GDI', 'NATIONAL_ID_APPLICATION', gdiFields, S.D.rootRecordId);

  step('Father (PICH SAMBATH) tries to approve for his 15-year-old');
  const aDad = await approve(crD, await login({ nid: NID.D_FATHER }));
  check('403 SUBJECT_MUST_APPROVE', aDad.status === 403 && errOf(aDad) === 'SUBJECT_MUST_APPROVE', aDad.body);
  info('message', (aDad.body as Any).message);

  step('The teen logs in with their own CamDigiKey account and approves');
  const aD = await approve(crD, await login({ rootRecordId: S.D.rootRecordId }));
  expectStatus(aD, 200, 'approve');
  info('approverRole', aD.body.approverRole);

  step('GDI: ID application pre-filled from the root record');
  const gD = await http<Any>('POST', `${INST}/gdi/id-applications`, { rootRecordId: S.D.rootRecordId, consentToken: await collect('GDI', crD) });
  expectStatus(gD, 201, 'POST /gdi/id-applications');
  info('status', gD.body.application.status);
  info('pre-filled', gD.body.application.prefilled);
  check('status AWAITING_BIOMETRICS', gD.body.application.status === 'AWAITING_BIOMETRICS');

  step('Passport office tries the same teen (requires 18+) — teen consents, gateway refuses');
  const crP = await requestConsent('PASSPORT', 'PASSPORT_APPLICATION', ['nameKh', 'nameLatin', 'dateOfBirth', 'sex'], S.D.rootRecordId);
  await approve(crP, await login({ rootRecordId: S.D.rootRecordId }));
  const pD = await http<Any>('POST', `${INST}/passport/applications`, { rootRecordId: S.D.rootRecordId, consentToken: await collect('PASSPORT', crP) });
  info('result', pD.body);
  check('403 SUBJECT_TOO_YOUNG — nothing released to PASSPORT', pD.status === 403 && errOf(pD) === 'SUBJECT_TOO_YOUNG');

  // ══ Scenario E ══════════════════════════════════════════════════════════
  section(`E. Correction made once, pushed everywhere (${S.E.nameLatin} → TEP CHANMONY, ${S.E.rootRecordId})`);
  step('Setup: the 16-year-old consents to a high school and to GDI (both now hold a copy)');
  const crE1 = await requestConsent('MOEYS', 'SCHOOL_ENROLLMENT', ['nameKh', 'nameLatin', 'dateOfBirth', 'sex', 'parents'], S.E.rootRecordId);
  const sessE = await login({ rootRecordId: S.E.rootRecordId });
  await approve(crE1, sessE);
  const tE1 = await collect('MOEYS', crE1);
  const eE = await http<Any>('POST', `${INST}/moeys/enrollments`, { schoolId: 'S-PP-002', rootRecordId: S.E.rootRecordId, consentToken: tE1, grade: 10 });
  expectStatus(eE, 201, 'school enrolment');
  const crE2 = await requestConsent('GDI', 'NATIONAL_ID_APPLICATION', gdiFields, S.E.rootRecordId);
  await approve(crE2, sessE);
  const tE2 = await collect('GDI', crE2);
  const gE = await http<Any>('POST', `${INST}/gdi/id-applications`, { rootRecordId: S.E.rootRecordId, consentToken: tE2 });
  expectStatus(gE, 201, 'GDI application');
  info('school copy', eE.body.student.nameLatin);
  info('GDI copy', gE.body.application.prefilled.nameLatin);

  step('Commune clerk: NAME_LATIN_SPELLING correction (once)');
  const corr = await http<Any>('POST', `${INST}/moi/records/${S.E.rootRecordId}/corrections`, {
    type: 'NAME_LATIN_SPELLING',
    changes: { nameLatin: 'TEP CHANMONY' },
    reason: 'Spelling error on the original certificate',
    requestedBy: 'CLERK-120202-01',
  });
  expectStatus(corr, 201, 'POST corrections');
  info('result', { version: corr.body.version, changedFields: corr.body.changedFields, before: corr.body.before, after: corr.body.after, eventId: corr.body.eventId });

  step('Outbox delivers record.corrected to the holders (MOEYS, GDI) — not to PASSPORT');
  const synced = await waitFor(async () => {
    const [st, ga] = await Promise.all([
      http<Any[]>('GET', `${INST}/moeys/students?rootRecordId=${S.E.rootRecordId}`),
      http<Any[]>('GET', `${INST}/gdi/id-applications?rootRecordId=${S.E.rootRecordId}`),
    ]);
    const s = st.body[0];
    const g = ga.body[0];
    return s?.nameLatin === 'TEP CHANMONY' && g?.prefilled?.nameLatin === 'TEP CHANMONY' ? { s, g } : null;
  });
  check('school student record updated', !!synced);
  check('GDI application updated', !!synced);
  if (synced) {
    info('MOEYS change log', synced.s.changes.map((c: Any) => `${c.field}: ${JSON.stringify(c.oldValue)} → ${JSON.stringify(c.newValue)} (${c.correctionType})`));
    info('GDI change log', synced.g.changeLog.map((c: Any) => `${c.field}: ${JSON.stringify(c.oldValue)} → ${JSON.stringify(c.newValue)} (${c.correctionType})`));
  }
  const auditE = (await http<Any[]>('GET', `${GW}/audit?subject=${S.E.rootRecordId}`)).body;
  const deliveries = auditE.filter((a) => a.service.startsWith('EVENT record.corrected (delivery)'));
  info('deliveries', deliveries.map((d) => `${d.client} ${d.status} fields=${d.fieldsReturned.join(',')}`));
  check('exactly MOEYS + GDI received the push', deliveries.map((d) => d.client).sort().join() === 'GDI,MOEYS', deliveries);

  // ══ Scenario F ══════════════════════════════════════════════════════════
  section('F. A completely different name is not a correction');
  step('Clerk tries NAME_LATIN_SPELLING "TEP CHANMONY" → "SAO VICHEKA"');
  const f1 = await http<Any>('POST', `${INST}/moi/records/${S.E.rootRecordId}/corrections`, {
    type: 'NAME_LATIN_SPELLING',
    changes: { nameLatin: 'SAO VICHEKA' },
    reason: 'Family wants a new name',
    requestedBy: 'CLERK-120202-01',
  });
  info('result', f1.body);
  check('422 COURT_ORDER_REQUIRED', f1.status === 422 && errOf(f1) === 'COURT_ORDER_REQUIRED');
  step('Clerk tries a type outside the 9 (NAME_CHANGE)');
  const f2 = await http<Any>('POST', `${INST}/moi/records/${S.E.rootRecordId}/corrections`, {
    type: 'NAME_CHANGE',
    changes: { nameLatin: 'SAO VICHEKA' },
    reason: 'Family wants a new name',
    requestedBy: 'CLERK-120202-01',
  });
  info('result', f2.body);
  check('422 COURT_ORDER_REQUIRED', f2.status === 422 && errOf(f2) === 'COURT_ORDER_REQUIRED');
  const hist = await http<Any>('GET', `${INST}/moi/records/${S.E.rootRecordId}/corrections`);
  check('record still at version 2 (only the spelling fix applied)', hist.body.currentVersion === 2, hist.body.currentVersion);

  // ══ Audit ═══════════════════════════════════════════════════════════════
  for (const r of [S.C, S.D]) {
    section(`Audit log (family view) — ${r.key}: ${r.nameLatin} ${r.rootRecordId}`);
    const rows = (await http<Any[]>('GET', `${GW}/audit?subject=${r.rootRecordId}`)).body;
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
  const consentsD = (await http<Any[]>('GET', `${INST}/camdigikey/consents?subject=${S.D.rootRecordId}`)).body;
  info(`CamDigiKey consents for D`, consentsD.map((c) => `${c.requesterMember}/${c.purpose}: ${c.status} by ${c.approverRole ?? '-'}`));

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
  for (const member of ['MOH', 'CAMDIGIKEY', 'MOEYS', 'GDI', 'PASSPORT']) {
    const got = [...(received.get(member) ?? [])];
    const acl = aclByMember.get(member) ?? new Set<string>();
    const within = got.every((f) => acl.has(f));
    console.log(`     ${member.padEnd(11)} received: ${got.join(', ') || '(no personal data)'}`);
    check(`${member}: received ⊆ ACL`, within, { got, acl: [...acl] });
  }
  check('MOEYS never received placeOfBirth / parentNids / lunarDateOfBirth', !['placeOfBirth', 'parentNids', 'lunarDateOfBirth'].some((f) => received.get('MOEYS')?.has(f)));
  check('PASSPORT received nothing (only under-age request was refused)', !received.has('PASSPORT'));

  // ══ Summary ═════════════════════════════════════════════════════════════
  section('Summary');
  console.log(`     ${passed} checks passed, ${failures.length} failed`);
  for (const f of failures) console.log(`     ${C.red}✘ ${f}${C.reset}`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((err) => {
  console.error(`${C.red}demo crashed:${C.reset}`, err);
  process.exit(1);
});
