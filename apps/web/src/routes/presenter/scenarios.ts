import { ApiError, call, gw, inst, type I } from '../../api/client';
import type { Features } from '../../lib/features';
import { localDateTimeInput } from '../../lib/format';
import { camDigiKeyAssertion, portalSession, signInWithCamDigiKey } from '../../lib/portal';
import { sendRemote } from '../../lib/remote';
import { PRESETS, type PresetKey } from '../Hospital';

/** Mutable demo context (persisted in sessionStorage by the presenter). */
export interface DemoCtx {
  /** The slip reference of A1 (MoI holds only the birth signal until the mother starts the request in A1b). */
  noticeA?: string;
  regA?: string;
  ridA?: string;
  qrA?: string;
  regB?: string;
  /** B6: the seeded BN-FIX00303 request (hospital correction). */
  regFix?: string;
  arC?: string;
  crC?: string;
  arD?: string;
  crD?: string;
  arDc?: string;
  ids?: { C: string; D: string; E: string };
  /** PICH MAKARA's CamDigiKey account, opened with his new ID card in D5 (he then signs in to the portal with it). */
  teenD?: string;
  /** G: the commune-office request on the seeded BN-OLD00025, then the record and its QR. */
  regG?: string;
  ridG?: string;
  qrG?: string;
}

export type Panes = [string, string];

export interface StepResult {
  message: string;
  /** Pane URLs to switch to after the step (e.g. include an id created by the step). */
  panes?: Panes;
  /** The step demonstrates a refusal: an error here is the expected outcome. */
  expectedRejection?: boolean;
}

export interface Step {
  id: string;
  label: { en: string; km: string };
  say: { en: string; km: string };
  panes: (ctx: DemoCtx) => Panes;
  run?: (ctx: DemoCtx) => Promise<StepResult>;
  overlay?: { en: string; km: string };
  expectsRejection?: boolean;
  /** Not on the 3- and 5-minute paths: run it from its ▶, or with the "All" path. */
  optional?: boolean;
  /** Rough time on stage in seconds (saying the line + the step running), for the path estimates. */
  secs: number;
  /** Shown only with this prototype feature on (future plan, outside the MVP). */
  feature?: keyof Features;
  /** The MVP version of a step that the feature changes: shown only with the feature off. */
  withoutFeature?: keyof Features;
}

export interface Scenario {
  key: 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H';
  title: { en: string; km: string };
  /** Tab label next to the letter. */
  short: { en: string; km: string };
  steps: Step[];
}

const U = { motherA: 'U-100000001', motherB: 'U-100000003', motherC: 'U-100000004', motherD: 'U-100000006', stranger: 'U-100000010', fatherD: 'U-100000007', motherE: 'U-100000008' };

/** What the ID office records at the counter for PICH MAKARA (same as FIRST_CARD_D in the seed fixtures). */
const FIRST_CARD_D = { heightCm: 168, distinguishingMarks: 'ប្រជ្រុយ ០,២ស.ម ក្រោមត្រចៀកស្តាំ' };

// ── helpers ────────────────────────────────────────────────────────────────
/** A portal session for the demo user: signed in with CamDigiKey (identity only), then the portal's own session. */
const sessions = new Map<string, string>();
async function login(userId: string): Promise<string> {
  const cached = sessions.get(userId);
  if (cached) {
    try {
      await call(inst.GET('/portal/me', { params: { header: { authorization: `Bearer ${cached}` } } }));
      return cached;
    } catch {
      sessions.delete(userId);
    }
  }
  const s = await portalSession(userId);
  sessions.set(userId, s.token);
  return s.token;
}
export const forgetSessions = () => sessions.clear();

/** Decisions are taken in the citizen portal, which signs the consent; CamDigiKey takes no part. */
const approveAs = async (userId: string, consentRequestId: string) =>
  call(inst.POST('/portal/consent-requests/{id}/approve', { params: { path: { id: consentRequestId }, header: { authorization: `Bearer ${await login(userId)}` } } }));

const revokeAs = async (userId: string, consentRequestId: string) =>
  call(inst.POST('/portal/consent-requests/{id}/revoke', { params: { path: { id: consentRequestId }, header: { authorization: `Bearer ${await login(userId)}` } } }));

/** F2: what the court ordered (Khmer and Latin together) and its decision number. */
const COURT_NAME = { lastNameKh: 'សៅ', firstNameKh: 'វិច្ឆិកា', lastNameEn: 'SAO', firstNameEn: 'VICHEKA' };
const COURT_DECISION_NO = '១២៣/២០២៦';

async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, timeoutMs = 15_000): Promise<T> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new ApiError(0, 'TIMEOUT', 'Timed out waiting for the next update');
    await new Promise((r) => setTimeout(r, 400));
  }
}

/** Seeded record ids (computed by the seed relative to today). The teens cannot sign in yet: no ID card, so no CamDigiKey. */
export async function resolveIds(): Promise<NonNullable<DemoCtx['ids']>> {
  const recs = await call(inst.GET('/moi/clerk/records'));
  const find = (name: string) => recs.find((r) => `${r.lastNameEn} ${r.firstNameEn}`.startsWith(name))?.kidc ?? '';
  return { C: find('HENG DALIN'), D: find('PICH MAKARA'), E: find('TEP CHANMON') };
}

/** The card the ID office issued to PICH MAKARA in D4, as printed (what he types into CamDigiKey). */
async function issuedCardD(ctx: DemoCtx) {
  if (!ctx.arD) throw new ApiError(0, 'ORDER', 'Run D2 first');
  const ar = await call(inst.GET('/gdi/access-requests/{id}', { params: { path: { id: ctx.arD } } }));
  const card = ar.application?.card;
  if (!card) throw new ApiError(0, 'ORDER', 'Run D4 first');
  const { nid, lastNameKh, firstNameKh, lastNameEn, firstNameEn, gender, dob, issuedDate, expiredDate } = card;
  return { idNumber: nid, lastNameKh, firstNameKh, lastNameEn, firstNameEn, gender: gender as 'M' | 'F', dob, issuedDate, expiredDate };
}

/** The hospital saves the notice and prints the mother's slip (ref + QR); MoI gets only the birth signal. */
async function sendPreset(preset: PresetKey): Promise<{ notificationId: string; reference: string }> {
  const r = await sendRemote('hospital.sendPreset', { preset }, 'L');
  if (r.handled) {
    if (!r.ok) throw new ApiError(0, 'REMOTE', r.error ?? 'failed');
    return r.data as { notificationId: string; reference: string };
  }
  const p = PRESETS[preset];
  const res = await call(
    inst.POST('/moh/notifications', {
      body: {
        hospitalId: p.hospitalId,
        motherNid: p.motherNid,
        ...(p.fatherNid ? { fatherNid: p.fatherNid } : {}),
        childGender: p.childGender,
        birthDatetime: new Date(localDateTimeInput(5)).toISOString(),
        parentsResidence: p.parentsResidence,
        birthWeightGrams: p.birthWeightGrams,
      },
    }),
  );
  return { notificationId: res.notification.id, reference: res.reference };
}

const bearer = async (userId: string) => ({ header: { authorization: `Bearer ${await login(userId)}` } });

/**
 * The parent starts the request in the citizen portal with the slip's reference (right pane, or the portal API):
 * MoI pulls the notice from MOH and the parents from GDI. Returns the request (a DRAFT_UNSUBMITTED at MoI).
 */
async function requestInPortal(userId: string, noticeRef: string | undefined, pane: 'L' | 'R' = 'R'): Promise<I['BirthRequestDto']> {
  if (!noticeRef) throw new ApiError(0, 'ORDER', 'Run the hospital step first');
  const r = await sendRemote('portal.request', { userId, noticeRef }, pane);
  if (r.handled) {
    if (!r.ok) throw new ApiError(0, /notice/i.test(r.error ?? '') ? 'NO_BIRTH_NOTICE' : 'REMOTE', r.error ?? 'failed');
    return r.data as I['BirthRequestDto'];
  }
  return call(inst.POST('/portal/me/birth-requests', { params: await bearer(userId), body: { noticeRef } }));
}

/** The parent types the child's name in the portal pane (or through the portal API): the only thing the parent enters. */
async function namesInPortal(userId: string, registrationId: string, names: Partial<I['ChildNameDto']>): Promise<I['BirthRequestDto']> {
  const r = await sendRemote('portal.fixNames', { userId, registrationId, names }, 'R');
  if (r.handled) {
    if (!r.ok) throw new ApiError(422, /romanis|latin/i.test(r.error ?? '') ? 'NAME_ROMANISATION_MISMATCH' : 'REMOTE', r.error ?? 'failed');
    return r.data as I['BirthRequestDto'];
  }
  return call(inst.PATCH('/portal/me/birth-requests/{id}', { params: { ...(await bearer(userId)), path: { id: registrationId } }, body: names }));
}

/** Submit (or re-confirm) with CamDigiKey: a fresh identity assertion is the informant's confirmation. */
async function confirmInPortal(userId: string, registrationId: string, action: 'submit' | 'reconfirm'): Promise<I['BirthRequestDto']> {
  const r = await sendRemote('portal.confirm', { userId, registrationId, action }, 'R');
  if (r.handled) {
    if (!r.ok) throw new ApiError(0, 'REMOTE', r.error ?? 'failed');
    return r.data as I['BirthRequestDto'];
  }
  const params = { ...(await bearer(userId)), path: { id: registrationId } };
  const body = { assertion: await camDigiKeyAssertion(userId) };
  return action === 'submit'
    ? call(inst.POST('/portal/me/birth-requests/{id}/submit', { params, body }))
    : call(inst.POST('/portal/me/birth-requests/{id}/reconfirm', { params, body }));
}

/** The clerk approves: KIDC, register entry, certificate and QR; MoI tells MOH "registered". */
const approve = (registrationId: string) => call(inst.POST('/moi/registrations/{id}/approve', { params: { path: { id: registrationId } } }));

const portal = (userId: string) => `/portal?as=${encodeURIComponent(userId)}`;
const childNames = (lastNameKh: string, firstNameKh: string, lastNameEn: string, firstNameEn: string) => ({ lastNameKh, firstNameKh, lastNameEn, firstNameEn });

/** Run a correction in the commune pane (so the audience sees the diff) or straight through the API. */
async function correct(
  pane: 'L' | 'R',
  rootRecordId: string,
  changes: Record<string, string>,
  opts: { type?: 'NAME_LATIN_SPELLING' | 'NAME_CHANGE'; courtDecisionNo?: string } = {},
): Promise<I['CorrectionResultDto']> {
  const payload = { rootRecordId, type: opts.type ?? 'NAME_LATIN_SPELLING', changes, ...(opts.courtDecisionNo ? { courtDecisionNo: opts.courtDecisionNo } : {}) };
  const r = await sendRemote('commune.correct', payload, pane);
  if (r.handled) {
    if (!r.ok) throw new ApiError(422, r.error?.includes('court') ? 'COURT_ORDER_REQUIRED' : 'REMOTE', r.error ?? 'failed');
    return r.data as I['CorrectionResultDto'];
  }
  return call(
    inst.POST('/moi/records/{rootRecordId}/corrections', {
      params: { path: { rootRecordId } },
      body: { ...payload, reason: opts.courtDecisionNo ? 'Court decision' : 'Clerical error on the original certificate', requestedBy: 'CLERK-01' },
    }),
  );
}


// ── Flow 2 (scenario H): enrolling at school from the school's QR form ──
// ── Flow 1 at the commune office (scenario G): mother E's seeded notice, unclaimed for 25 days ──
const G_NOTICE = 'BN-OLD00025';
const G_MOTHER = '100000008';
const G_NAMES = { lastNameKh: 'ទេព', firstNameKh: 'វិច្ឆិកា', lastNameEn: 'TEP', firstNameEn: 'VICHHEKA' };

const H_SCHOOL = 'S-PP-003';
const H_FORM = 'EF-S-PP-003';
const enrolPane = () => `${portal(U.motherC)}&enrol=${H_FORM}`;
/** The children the mother may pick on the form (from MoI, through the portal), with the grade for their age. */
async function enrolGrades(userId: string) {
  const f = await call(inst.GET('/portal/me/school-forms/{formId}', { params: { ...(await bearer(userId)), path: { formId: H_FORM } } }));
  return f.children.filter((c) => c.eligibility.selectable).map((c) => ({ kidc: c.kidc, grade: c.eligibility.suggestedGrade }));
}
async function enrolChildren(userId: string) {
  const kidcs = (await enrolGrades(userId)).map((c) => c.kidc);
  if (!kidcs.length) throw new ApiError(409, 'ALREADY_APPLIED', 'No child left to pick on this form: reset the demo');
  return kidcs;
}

const cit = (userId: string) => `/citizen?as=${encodeURIComponent(userId)}`;

// ── scenarios ──────────────────────────────────────────────────────────────
export const SCENARIOS: Scenario[] = [
  {
    key: 'A',
    title: { en: 'A · Birth registered once', km: 'A · ចុះបញ្ជីកំណើតតែម្តង' },
    short: { en: 'Register birth', km: 'ចុះបញ្ជីកំណើត' },
    steps: [
      {
        id: 'A1',

        secs: 15,
        label: { en: 'Hospital saves the notice, gives the slip', km: 'មន្ទីរពេទ្យរក្សាទុកសេចក្តីជូនដំណឹង ហើយផ្តល់ប័ណ្ណ' },
        say: {
          en: 'A baby boy is born at Calmette, in Wat Phnom. The hospital saves the birth notice and gives the mother a slip with a reference and a QR. The commune gets only a birth signal: the reference, the commune and the date. No names, no ID numbers.',
          km: 'ទារកប្រុសកើតនៅកាល់ម៉ែត (សង្កាត់វត្តភ្នំ)។ មន្ទីរពេទ្យរក្សាទុកសេចក្តីជូនដំណឹងកំណើត ហើយផ្តល់ប័ណ្ណដែលមានលេខយោង និង QR ដល់ម្តាយ។ ឃុំ/សង្កាត់ទទួលតែសញ្ញាកំណើត៖ លេខយោង ឃុំ និងថ្ងៃកំណើត។ គ្មានឈ្មោះ គ្មានលេខអត្តសញ្ញាណប័ណ្ណ។',
        },
        panes: () => ['/hospital', '/exchange'],
        run: async (ctx) => {
          ctx.noticeA = (await sendPreset('A')).reference;
          ctx.regA = undefined;
          return { message: `Slip ${ctx.noticeA} · birth signal → MoI` };
        },
      },
      {
        id: 'A1b',

        secs: 18,
        label: { en: 'Mother starts with the slip, names the baby', km: 'ម្តាយចាប់ផ្តើមដោយប័ណ្ណ ហើយដាក់ឈ្មោះទារក' },
        say: {
          en: 'The mother signs in with CamDigiKey and types the reference. The notice comes from MOH and the parents from GDI, locked. She only types the child’s name, in Khmer and Latin, and sees the full certificate preview.',
          km: 'ម្តាយចូលដោយប្រើ CamDigiKey ហើយវាយលេខយោង។ សេចក្តីជូនដំណឹងមកពី MOH ហើយឪពុកម្តាយមកពី GDI ដោយចាក់សោ។ គាត់វាយតែឈ្មោះកុមារ ជាខ្មែរ និងឡាតាំង ហើយឃើញការមើលជាមុនពេញលេញ។',
        },
        panes: () => ['/exchange', portal(U.motherA)],
        run: async (ctx) => {
          const req = await requestInPortal(U.motherA, ctx.noticeA);
          ctx.regA = req.registrationId;
          const named = await namesInPortal(U.motherA, req.registrationId, childNames('កែវ', 'សុវណ្ណ', 'KEO', 'SOVANN'));
          return { message: `MOH ✓ GDI ✓ · KEO SOVANN · ${named.issues.length} issue(s)` };
        },
      },
      {
        id: 'A2',

        secs: 12,
        label: { en: 'Mother submits with CamDigiKey', km: 'ម្តាយដាក់ស្នើដោយប្រើ CamDigiKey' },
        say: {
          en: 'She approves in CamDigiKey: that is her confirmation as the informant. The request goes to Tonle Basak, where the family lives, and the commune checks it automatically.',
          km: 'គាត់អនុម័តក្នុង CamDigiKey៖ នោះជាការបញ្ជាក់របស់គាត់ជាអ្នកប្រកាស។ សំណើទៅសង្កាត់ទន្លេបាសាក់ ដែលគ្រួសាររស់នៅ ហើយឃុំ/សង្កាត់ពិនិត្យដោយស្វ័យប្រវត្តិ។',
        },
        panes: (ctx) => [`/commune?reg=${ctx.regA ?? ''}`, portal(U.motherA)],
        run: async (ctx) => {
          if (!ctx.regA) throw new ApiError(0, 'ORDER', 'Run A1b first');
          const r = await confirmInPortal(U.motherA, ctx.regA, 'submit');
          return { message: `${r.status} · confirmed with ${r.confirmation?.method ?? 'CAMDIGIKEY'}` };
        },
      },
      {
        id: 'A3',

        secs: 15,
        label: { en: 'Clerk approves', km: 'មន្ត្រីអនុម័ត' },
        say: {
          en: 'All checks pass: notice valid at MOH, IDs valid at GDI, within 30 days, no duplicate. One click: KIDC, a register-book entry and a signed QR. MOH is told “registered”.',
          km: 'ការពិនិត្យទាំងអស់ត្រឹមត្រូវ៖ សេចក្តីជូនដំណឹងត្រឹមត្រូវនៅ MOH អត្តសញ្ញាណប័ណ្ណត្រឹមត្រូវនៅ GDI ក្នុងរយៈពេល ៣០ថ្ងៃ គ្មានស្ទួន។ ចុចម្តង៖ KIDC លេខសៀវភៅចុះបញ្ជី និង QR ដែលមានហត្ថលេខា។ MOH ទទួលដំណឹងថា “បានចុះបញ្ជី”។',
        },
        panes: (ctx) => [`/commune?reg=${ctx.regA ?? ''}`, portal(U.motherA)],
        run: async (ctx) => {
          if (!ctx.regA) throw new ApiError(0, 'ORDER', 'Run A1 first');
          const r = await approve(ctx.regA);
          ctx.ridA = r.kidc;
          ctx.qrA = r.qrToken;
          return { message: r.kidc };
        },
      },
      {
        id: 'A4',

        secs: 22,
        label: { en: 'Certificate & public QR check', km: 'សំបុត្រកំណើត និងការផ្ទៀងផ្ទាត់ QR' },
        say: {
          en: "Anyone can verify the certificate — valid, which certificate, the child's name, which commune, which date. No parents' data, no KIDC.",
          km: 'អ្នកណាក៏អាចផ្ទៀងផ្ទាត់បាន — ត្រឹមត្រូវ លេខសំបុត្រ ឈ្មោះកុមារ ឃុំណា ថ្ងៃណា។ គ្មានទិន្នន័យឪពុកម្តាយ គ្មាន KIDC។',
        },
        panes: (ctx) => [`/commune/certificate/${ctx.ridA ?? ''}`, `/verify?code=${encodeURIComponent(ctx.qrA ?? '')}`],
        run: async (ctx) => {
          if (!ctx.ridA) throw new ApiError(0, 'ORDER', 'Run A3 first');
          const c = await call(inst.GET('/moi/clerk/records/{rootRecordId}/certificate', { params: { path: { rootRecordId: ctx.ridA } } }));
          ctx.qrA = c.qrToken;
          return { message: 'QR valid', panes: [`/commune/certificate/${ctx.ridA}`, `/verify?code=${encodeURIComponent(c.qrToken)}`] };
        },
      },
      {
        id: 'A5',

        secs: 15,
        feature: 'familyBook',
        label: { en: 'Family book updated automatically', km: 'សៀវភៅគ្រួសារធ្វើបច្ចុប្បន្នភាពដោយស្វ័យប្រវត្តិ' },
        say: {
          en: "When MOI issued the record it called the commune police over CamDX (family-book-member-add) with only the KIDC, the baby's name, sex and date of birth, and the parents' IDs. SOVANN is already a child (កូន) in his parents' family book. Nobody brings the birth certificate to the police post.",
          km: 'ពេល MOI ចេញកំណត់ត្រា វាបានហៅប៉ុស្តិ៍នគរបាលរដ្ឋបាលតាម CamDX (family-book-member-add) ដោយផ្ញើតែ KIDC ឈ្មោះ ភេទ ថ្ងៃកំណើតទារក និងលេខអត្តសញ្ញាណប័ណ្ណឪពុកម្តាយ។ សុវណ្ណ មានឈ្មោះជា “កូន” ក្នុងសៀវភៅគ្រួសារឪពុកម្តាយរួចហើយ។ មិនបាច់យកសំបុត្រកំណើតទៅប៉ុស្តិ៍នគរបាលទេ។',
        },
        panes: (ctx) => [`/police?q=${ctx.ridA ?? ''}`, '/exchange'],
        run: async (ctx) => {
          if (!ctx.ridA) throw new ApiError(0, 'ORDER', 'Run A3 first');
          const kidc = ctx.ridA;
          // The call is made right after the record is issued; give it a moment if the presenter is quick.
          const found = await waitFor(async () => (await call(inst.GET('/commune-police/office/family-books', { params: { query: { q: kidc } } })))[0], 8_000);
          const book = await call(inst.GET('/commune-police/office/family-books/{bookNo}', { params: { path: { bookNo: found.bookNo } } }));
          const line = book.members.find((m) => m.kidc === kidc);
          if (!line || line.source !== 'MOI') throw new ApiError(409, 'NOT_FROM_MOI', 'The child is not in the family book from MOI');
          return { message: `${book.bookNo} · ${line.seq}. ${line.relationship} · MOI v${line.evidence?.recordRef.version ?? '?'}`, panes: [`/police?q=${kidc}`, '/exchange'] };
        },
      },
    ],
  },
  {
    key: 'B',
    title: { en: 'B · Who fixes which mistake', km: 'B · អ្នកណាកែកំហុសណា' },
    short: { en: 'Fixing mistakes', km: 'កែកំហុស' },
    steps: [
      {
        id: 'B1',

        secs: 14,
        expectsRejection: true,
        label: { en: 'Mother types a name that does not match', km: 'ម្តាយវាយឈ្មោះមិនត្រូវគ្នា' },
        say: {
          en: 'The child’s name is the parent’s to fix, before submitting. She types “KHAN” for “ចាន់”: not saved, the rule is shown inline.',
          km: 'ឈ្មោះកុមារ ឪពុកម្តាយជាអ្នកកែ មុនពេលដាក់ស្នើ។ គាត់វាយ “KHAN” សម្រាប់ “ចាន់”៖ មិនរក្សាទុក ច្បាប់បង្ហាញភ្លាម។',
        },
        panes: () => ['/hospital', portal(U.motherB)],
        run: async (ctx) => {
          const { reference } = await sendPreset('B');
          ctx.regB = (await requestInPortal(U.motherB, reference)).registrationId;
          await namesInPortal(U.motherB, ctx.regB, childNames('ចាន់', 'សុភា', 'KHAN', 'SOPHEA'));
          return { message: 'Unexpectedly saved', panes: ['/exchange', portal(U.motherB)] };
        },
      },
      {
        id: 'B2',

        secs: 12,
        label: { en: 'She fixes it and submits', km: 'គាត់កែ ហើយដាក់ស្នើ' },
        say: { en: 'CHAN SOPHEA — all checks pass. She submits with CamDigiKey.', km: 'CHAN SOPHEA — ការត្រួតពិនិត្យទាំងអស់ត្រឹមត្រូវ។ គាត់ដាក់ស្នើដោយប្រើ CamDigiKey។' },
        panes: (ctx) => [`/commune?reg=${ctx.regB ?? ''}`, portal(U.motherB)],
        run: async (ctx) => {
          if (!ctx.regB) throw new ApiError(0, 'ORDER', 'Run B1 first');
          await namesInPortal(U.motherB, ctx.regB, childNames('ចាន់', 'សុភា', 'CHAN', 'SOPHEA'));
          const r = await confirmInPortal(U.motherB, ctx.regB, 'submit');
          return { message: r.status };
        },
      },
      {
        id: 'B3',

        secs: 12,
        expectsRejection: true,
        label: { en: 'Clerk cannot change hospital data', km: 'មន្ត្រីមិនអាចកែទិន្នន័យមន្ទីរពេទ្យ' },
        say: {
          en: 'The clerk tries to change the sex. Refused: that field belongs to the hospital. Only MOH corrects its notice.',
          km: 'មន្ត្រីព្យាយាមប្តូរភេទ។ បដិសេធ៖ ទិន្នន័យនោះជារបស់មន្ទីរពេទ្យ។ មានតែ MOH ទេដែលកែសេចក្តីជូនដំណឹងរបស់ខ្លួន។',
        },
        panes: (ctx) => [`/commune?reg=${ctx.regB ?? ''}`, '/exchange'],
        run: async (ctx) => {
          if (!ctx.regB) throw new ApiError(0, 'ORDER', 'Run B1 first');
          await call(inst.PATCH('/moi/registrations/{id}', { params: { path: { id: ctx.regB } }, body: { gender: 'M' } }));
          return { message: 'Unexpectedly saved' };
        },
      },
      {
        id: 'B4',

        secs: 14,
        label: { en: 'Clerk corrects a spelling → back to the mother', km: 'មន្ត្រីកែអក្ខរាវិរុទ្ធ → ត្រឡប់ទៅម្តាយ' },
        say: {
          en: 'The clerk corrects SOPHEA to SOPHA. Any clerk change goes back to the parent, who sees old → new and re-confirms once.',
          km: 'មន្ត្រីកែ SOPHEA ជា SOPHA។ ការកែប្រែណាមួយរបស់មន្ត្រីត្រឡប់ទៅឪពុកម្តាយ ដែលឃើញ ចាស់ → ថ្មី ហើយបញ្ជាក់ម្តងទៀតតែម្តង។',
        },
        panes: (ctx) => [`/commune?reg=${ctx.regB ?? ''}`, portal(U.motherB)],
        run: async (ctx) => {
          if (!ctx.regB) throw new ApiError(0, 'ORDER', 'Run B1 first');
          const r = await sendRemote('commune.editAndSave', { regId: ctx.regB, patch: { firstNameEn: 'SOPHA' } }, 'L');
          if (!r.handled) await call(inst.PATCH('/moi/registrations/{id}', { params: { path: { id: ctx.regB } }, body: { firstNameEn: 'SOPHA' } }));
          else if (!r.ok) throw new ApiError(422, 'VALIDATION_FAILED', r.error ?? 'failed');
          return { message: 'AWAITING_RECONFIRMATION · SOPHEA → SOPHA' };
        },
      },
      {
        id: 'B5',

        secs: 14,
        label: { en: 'Mother re-confirms → registered', km: 'ម្តាយបញ្ជាក់ម្តងទៀត → បានចុះបញ្ជី' },
        say: { en: 'She sees SOPHEA → SOPHA and re-confirms once with CamDigiKey: the birth is registered.', km: 'គាត់ឃើញ SOPHEA → SOPHA ហើយបញ្ជាក់ម្តងទៀតតែម្តងដោយប្រើ CamDigiKey៖ កំណើតត្រូវបានចុះបញ្ជី។' },
        panes: (ctx) => [`/commune?reg=${ctx.regB ?? ''}`, portal(U.motherB)],
        run: async (ctx) => {
          if (!ctx.regB) throw new ApiError(0, 'ORDER', 'Run B1 first');
          const r = await confirmInPortal(U.motherB, ctx.regB, 'reconfirm');
          return { message: `${r.status} · ${r.kidc ?? ''}` };
        },
      },
      {
        id: 'B6',

        secs: 18,
        optional: true,
        label: { en: 'Wrong birth time: the hospital corrects it', km: 'ម៉ោងកំណើតខុស៖ មន្ទីរពេទ្យកែ' },
        say: {
          en: 'Seeded notice BN-FIX00303 says 03:15; the baby was born at 13:15. The mother cannot edit it: she clicks “រាយការណ៍កំហុស”. The hospital sees it under “សំណើកែតម្រូវ”, corrects the notice, and the preview pulls version 2.',
          km: 'សេចក្តីជូនដំណឹង BN-FIX00303 សរសេរ ០៣:១៥ ប៉ុន្តែទារកកើតម៉ោង ១៣:១៥។ ម្តាយមិនអាចកែបានទេ៖ គាត់ចុច “រាយការណ៍កំហុស”។ មន្ទីរពេទ្យឃើញក្នុង “សំណើកែតម្រូវ” កែសេចក្តីជូនដំណឹង ហើយការមើលជាមុនទាញយកកំណែទី២។',
        },
        panes: () => ['/hospital', portal(U.motherD)],
        run: async (ctx) => {
          const req = await requestInPortal(U.motherD, 'BN-FIX00303');
          ctx.regFix = req.registrationId;
          if (!req.notice) throw new ApiError(0, 'MOH_UNREACHABLE', 'The notice could not be pulled from MOH');
          const params = { ...(await bearer(U.motherD)), path: { id: req.registrationId } };
          if (!req.notice.corrections.some((c) => c.status === 'OPEN')) {
            await call(inst.POST('/portal/me/birth-requests/{id}/report-mistake', { params, body: { field: 'birthAt', note: 'The baby was born at 13:15, not 03:15' } }));
          }
          const open = (await call(inst.GET('/moh/correction-requests'))).find((c) => c.noticeRef === 'BN-FIX00303' && c.status === 'OPEN');
          if (!open) throw new ApiError(0, 'NOT_FOUND', 'No open correction request for BN-FIX00303');
          await call(inst.POST('/moh/correction-requests/{id}/resolve', { params: { path: { id: open.id } }, body: { value: new Date(Date.parse(req.notice.birthAt) + 10 * 3_600_000).toISOString() } }));
          const after = await call(inst.GET('/portal/me/birth-requests/{id}', { params }));
          return { message: `MOH v${after.notice?.version ?? '?'} · ${after.notice ? new Date(after.notice.birthAt).toLocaleTimeString() : ''}` };
        },
      },
    ],
  },
  {
    key: 'C',
    title: { en: 'C · School enrolment, no paper', km: 'C · ចុះឈ្មោះចូលរៀន គ្មានក្រដាស' },
    short: { en: 'School entry', km: 'ចូលសាលា' },
    steps: [
      {
        id: 'C1',

        secs: 15,
        label: { en: 'School tries without consent', km: 'សាលាព្យាយាមដោយគ្មានការយល់ព្រម' },
        say: { en: 'CamDX refuses: the record holds personal data and nobody in the family agreed.', km: 'CamDX បដិសេធ៖ គ្មាននរណាម្នាក់ក្នុងគ្រួសារយល់ព្រម។' },
        panes: () => ['/school', '/exchange'],
        expectsRejection: true,
        run: async (ctx) => {
          const r = await call(inst.GET('/moeys/_probe/no-consent/{rootRecordId}', { params: { path: { rootRecordId: ctx.ids!.C } } }));
          throw new ApiError(r.status, (r.body as { error?: string })?.error ?? 'DENIED', 'refused');
        },
      },
      {
        id: 'C2',

        secs: 16,
        label: { en: 'School requests access', km: 'សាលាស្នើសុំការអនុញ្ញាត' },
        say: {
          en: 'The school asks for the child’s names, date of birth, gender and the parents’ names — not their ID numbers. The request waits for the parents in the citizen portal.',
          km: 'សាលាស្នើតែឈ្មោះ ថ្ងៃកំណើត ភេទរបស់កុមារ និងឈ្មោះឪពុកម្តាយ — មិនមែនលេខអត្តសញ្ញាណ។ សំណើរង់ចាំឪពុកម្តាយនៅវិបផតថលពលរដ្ឋ។',
        },
        panes: () => ['/school', portal(U.motherC)],
        run: async (ctx) => {
          const ar = await call(inst.POST('/moeys/access-requests', { body: { schoolId: 'S-PP-001', rootRecordId: ctx.ids!.C } }));
          ctx.arC = ar.id;
          ctx.crC = ar.consentRequestId ?? undefined;
          return { message: `Waiting for approval (${ar.consentRequestId?.slice(0, 8)})` };
        },
      },
      {
        id: 'C3',

        secs: 12,
        optional: true,
        label: { en: 'A stranger tries to approve', km: 'អ្នកដទៃព្យាយាមយល់ព្រម' },
        say: { en: 'The birth record proves who the parents are — anyone else is refused.', km: 'សំបុត្រកំណើតបញ្ជាក់ថាអ្នកណាជាឪពុកម្តាយ — អ្នកដទៃត្រូវបដិសេធ។' },
        panes: () => ['/school', portal(U.motherC)],
        expectsRejection: true,
        run: async (ctx) => {
          if (!ctx.crC) throw new ApiError(0, 'ORDER', 'Run C2 first');
          await approveAs(U.stranger, ctx.crC);
          return { message: 'Unexpectedly approved' };
        },
      },
      {
        id: 'C4',

        secs: 16,
        label: { en: 'Mother approves in the portal', km: 'ម្តាយយល់ព្រមនៅវិបផតថល' },
        say: { en: 'One click in the portal, which signs the consent. The school form fills itself — read-only, straight from the root record.', km: 'ចុចម្តងនៅវិបផតថល ដែលចុះហត្ថលេខាលើការយល់ព្រម។ ទម្រង់សាលាបំពេញដោយខ្លួនឯង — ពីកំណត់ត្រាដើម។' },
        panes: () => ['/school', portal(U.motherC)],
        run: async (ctx) => {
          if (!ctx.crC) throw new ApiError(0, 'ORDER', 'Run C2 first');
          await approveAs(U.motherC, ctx.crC);
          const ar = await waitFor(async () => {
            const a = await call(inst.GET('/moeys/access-requests/{id}', { params: { path: { id: ctx.arC! } } }));
            return a.status !== 'REQUESTED' ? a : null;
          });
          return { message: `${ar.status}: ${ar.fieldsReceived.join(', ')}` };
        },
      },
      {
        id: 'C5',

        secs: 10,
        optional: true,
        label: { en: 'Enrol in grade 1', km: 'ចុះឈ្មោះថ្នាក់ទី ១' },
        say: { en: 'Staff only choose the class. Nothing typed about the child.', km: 'បុគ្គលិកជ្រើសរើសតែថ្នាក់។ មិនវាយអ្វីអំពីកុមារ។' },
        panes: () => ['/school', '/exchange'],
        run: async (ctx) => {
          if (!ctx.arC) throw new ApiError(0, 'ORDER', 'Run C2 first');
          const r = await call(inst.POST('/moeys/enrollments', { body: { accessRequestId: ctx.arC, grade: 1, className: '1A' } }));
          return { message: `${r.student.lastNameEn} ${r.student.firstNameEn} enrolled` };
        },
      },
      {
        id: 'C6',
        secs: 15,
        optional: true,
        label: { en: 'Mother withdraws her consent', km: 'ម្តាយដកការយល់ព្រមវិញ' },
        say: {
          en: 'She can change her mind: one click in the portal withdraws the consent. From that moment CamDX refuses the school’s token, even before it expires, and the school is told.',
          km: 'គាត់អាចប្តូរចិត្តបាន៖ ចុចម្តងនៅវិបផតថល ដកការយល់ព្រមវិញ។ ចាប់ពីពេលនោះ CamDX បដិសេធសោរបស់សាលា ទោះមិនទាន់ផុតកំណត់ ហើយសាលាទទួលដំណឹង។',
        },
        panes: () => ['/school', portal(U.motherC)],
        run: async (ctx) => {
          if (!ctx.crC) throw new ApiError(0, 'ORDER', 'Run C2 and C4 first');
          const r = await revokeAs(U.motherC, ctx.crC);
          return { message: `${r.status} — CamDX now refuses this token (CONSENT_REVOKED)` };
        },
      },
    ],
  },
  {
    key: 'D',
    title: { en: 'D · First ID card at 15', km: 'D · អត្តសញ្ញាណប័ណ្ណដំបូងនៅអាយុ ១៥' },
    short: { en: 'Age 15', km: 'អាយុ ១៥' },
    steps: [
      {
        id: 'D1',

        secs: 8,
        label: { en: 'Fast-forward to age 15', km: 'រំលងទៅអាយុ ១៥' },
        say: {
          en: 'PICH MAKARA turns 15 today and applies for his first ID card. No ID card yet means no CamDigiKey, so he cannot sign in to the portal.',
          km: 'ពេជ្រ មករា មានអាយុ ១៥ ឆ្នាំថ្ងៃនេះ ហើយស្នើអត្តសញ្ញាណប័ណ្ណដំបូង។ គ្មានអត្តសញ្ញាណប័ណ្ណ ក៏គ្មាន CamDigiKey ដូច្នេះគាត់មិនអាចចូលវិបផតថលបានទេ។',
        },
        overlay: { en: '15 years later…', km: '១៥ ឆ្នាំក្រោយមក…' },
        panes: () => ['/id-office', portal(U.fatherD)],
      },
      {
        id: 'D2',

        secs: 15,
        label: { en: 'ID office requests consent', km: 'ការិយាល័យស្នើការយល់ព្រម' },
        say: { en: 'Makara can’t sign in to the portal yet, so the request goes to his parents there.', km: 'មករាមិនទាន់អាចចូលវិបផតថលបានទេ ដូច្នេះសំណើទៅឪពុកម្តាយនៅទីនោះ។' },
        panes: () => ['/id-office', portal(U.fatherD)],
        run: async (ctx) => {
          const ar = await call(inst.POST('/gdi/access-requests', { body: { rootRecordId: ctx.ids!.D } }));
          ctx.arD = ar.id;
          ctx.crD = ar.consentRequestId ?? undefined;
          return { message: 'Request sent — rule: GUARDIAN (no portal account yet)' };
        },
      },
      {
        id: 'D3',

        secs: 15,
        label: { en: 'Father approves in the portal', km: 'ឪពុកយល់ព្រមនៅវិបផតថល' },
        say: {
          en: 'His father approves in the portal. The application fills itself from the birth record; Makara comes in person for photo and fingerprints.',
          km: 'ឪពុករបស់គាត់យល់ព្រម។ ពាក្យស្នើបំពេញដោយខ្លួនឯងពីសំបុត្រកំណើត មករាមកផ្ទាល់ដើម្បីថតរូប និងផ្តិតម្រាមដៃ។',
        },
        panes: () => ['/id-office', portal(U.fatherD)],
        run: async (ctx) => {
          if (!ctx.crD) throw new ApiError(0, 'ORDER', 'Run D2 first');
          await new Promise((r) => setTimeout(r, 1200));
          await approveAs(U.fatherD, ctx.crD);
          const a = await waitFor(async () => {
            const x = await call(inst.GET('/gdi/access-requests/{id}', { params: { path: { id: ctx.arD! } } }));
            return x.status !== 'REQUESTED' ? x : null;
          });
          return { message: a.application?.status ?? a.status };
        },
      },
      {
        id: 'D4',

        secs: 20,
        label: { en: 'Photo, fingerprints → ID card', km: 'រូបថត ស្នាមម្រាមដៃ → អត្តសញ្ញាណប័ណ្ណ' },
        say: {
          en: 'At the counter: photo, fingerprints, height. The national ID register gives Makara his number.',
          km: 'នៅបញ្ជរ៖ រូបថត ស្នាមម្រាមដៃ កំពស់។ បញ្ជីអត្តសញ្ញាណប័ណ្ណផ្តល់លេខឱ្យមករា។',
        },
        panes: () => ['/id-office', '/exchange'],
        run: async (ctx) => {
          if (!ctx.arD) throw new ApiError(0, 'ORDER', 'Run D2 first');
          const counter = FIRST_CARD_D;
          const r = await sendRemote('idOffice.issue', counter, 'L');
          if (r.handled) {
            if (!r.ok) throw new ApiError(0, 'REMOTE', r.error ?? 'failed');
            return { message: `ID card ${(r.data as { nid: string }).nid}` };
          }
          const ar = await call(inst.GET('/gdi/access-requests/{id}', { params: { path: { id: ctx.arD } } }));
          if (!ar.applicationId) throw new ApiError(0, 'ORDER', 'Run D3 first');
          const issued = await call(inst.POST('/gdi/id-applications/{id}/issue', { params: { path: { id: ar.applicationId } }, body: counter }));
          return { message: `ID card ${issued.application.nid}` };
        },
      },
      {
        id: 'D5',

        secs: 18,
        label: { en: 'Makara signs in with his card', km: 'មករាចូលដោយប័ណ្ណរបស់គាត់' },
        say: {
          en: 'With his new card Makara opens CamDigiKey, which checks the card (eKYC), and signs in to the citizen portal with it. From now on, he decides.',
          km: 'ជាមួយប័ណ្ណថ្មី មករាបើក CamDigiKey ដែលពិនិត្យប័ណ្ណ (eKYC) ហើយចូលវិបផតថលពលរដ្ឋដោយប្រើវា។ ចាប់ពីពេលនេះ គាត់ជាអ្នកសម្រេច។',
        },
        panes: () => ['/id-office', '/citizen?register=1'],
        run: async (ctx) => {
          const card = await issuedCardD(ctx);
          const r = await sendRemote('cdk.register', card, 'R');
          let userId: string;
          if (r.handled) {
            if (!r.ok) throw new ApiError(0, 'REMOTE', r.error ?? 'failed');
            userId = (r.data as { userId: string }).userId;
          } else {
            userId = (await call(inst.POST('/camdigikey/register', { body: card }))).user.id;
          }
          ctx.teenD = userId;
          // CamDigiKey vouches for who he is; the portal opens his account from that and, from 15, he decides there.
          await signInWithCamDigiKey(userId);
          return { message: `CamDigiKey account for ID ${card.idNumber} → signed in to the portal`, panes: [cit(userId), portal(userId)] };
        },
      },
      {
        id: 'D6',

        secs: 15,
        optional: true,
        label: { en: 'Now only Makara decides', km: 'ឥឡូវមានតែមករាសម្រេច' },
        say: {
          en: 'A high school asks about Makara. His father sees the request in the portal, but only Makara can approve it now.',
          km: 'វិទ្យាល័យសួរអំពីមករា។ ឪពុកឃើញសំណើ ប៉ុន្តែឥឡូវមានតែមករាទេដែលអាចយល់ព្រម។',
        },
        panes: () => ['/school?school=S-PP-002', portal(U.fatherD)],
        expectsRejection: true,
        run: async (ctx) => {
          if (!ctx.teenD) throw new ApiError(0, 'ORDER', 'Run D5 first');
          const ar = await call(inst.POST('/moeys/access-requests', { body: { schoolId: 'S-PP-002', rootRecordId: ctx.ids!.D } }));
          await new Promise((r) => setTimeout(r, 1200));
          await approveAs(U.fatherD, ar.consentRequestId!);
          return { message: 'Unexpectedly approved' };
        },
      },
      {
        id: 'D7',

        secs: 15,
        optional: true,
        label: { en: 'Under 15? Nothing is released', km: 'ក្រោម ១៥? គ្មានទិន្នន័យបញ្ចេញ' },
        say: { en: 'The ID office tries a 6-year-old. Even with the mother’s consent, CamDX releases nothing.', km: 'ការិយាល័យព្យាយាមកុមារអាយុ ៦ ឆ្នាំ។ ទោះម្តាយយល់ព្រម CamDX មិនបញ្ចេញអ្វីទេ។' },
        panes: () => ['/id-office', '/exchange'],
        expectsRejection: true,
        run: async (ctx) => {
          const ar = await call(inst.POST('/gdi/access-requests', { body: { rootRecordId: ctx.ids!.C } }));
          ctx.arDc = ar.id;
          await approveAs(U.motherC, ar.consentRequestId!);
          const a = await waitFor(async () => {
            const x = await call(inst.GET('/gdi/access-requests/{id}', { params: { path: { id: ar.id } } }));
            return x.status !== 'REQUESTED' ? x : null;
          });
          throw new ApiError(403, a.errorCode ?? a.status, a.errorMessage ?? a.status);
        },
      },
    ],
  },
  {
    key: 'E',
    title: { en: 'E · Correct once, updated everywhere', km: 'E · កែតម្រូវម្តង ធ្វើបច្ចុប្បន្នភាពគ្រប់ទីកន្លែង' },
    short: { en: 'Correction', km: 'កែតម្រូវ' },
    steps: [
      {
        id: 'E1',

        secs: 12,
        label: { en: 'Setup: school + ID office hold the record', km: 'រៀបចំ៖ សាលា និងការិយាល័យអត្តសញ្ញាណមានកំណត់ត្រា' },
        say: {
          en: 'TEP CHANMONEY (16) is enrolled and has applied for an ID; her mother approved both in the portal (no ID card yet, so she cannot sign in). The Latin name was misspelled at birth.',
          km: 'ទេព ច័ន្ទមុនី (១៦) បានចុះឈ្មោះចូលរៀន និងស្នើអត្តសញ្ញាណប័ណ្ណ ម្តាយយល់ព្រមទាំងពីរនៅវិបផតថល (មិនទាន់មានអត្តសញ្ញាណប័ណ្ណ ដូច្នេះមិនអាចចូលបាន)។ ឈ្មោះឡាតាំងសរសេរខុសតាំងពីកំណើត។',
        },
        panes: () => ['/school?school=S-PP-002', '/id-office'],
        run: async (ctx) => {
          const E = ctx.ids!.E;
          const s = await call(inst.POST('/moeys/access-requests', { body: { schoolId: 'S-PP-002', rootRecordId: E } }));
          const g = await call(inst.POST('/gdi/access-requests', { body: { rootRecordId: E } }));
          await approveAs(U.motherE, s.consentRequestId!);
          await approveAs(U.motherE, g.consentRequestId!);
          await waitFor(async () => (await call(inst.GET('/moeys/access-requests/{id}', { params: { path: { id: s.id } } }))).status === 'READY');
          await call(inst.POST('/moeys/enrollments', { body: { accessRequestId: s.id, grade: 10, className: '10B' } }));
          await waitFor(async () => (await call(inst.GET('/gdi/access-requests/{id}', { params: { path: { id: g.id } } }))).status === 'DONE');
          return { message: 'Both hold “TEP CHANMONEY”' };
        },
      },
      {
        id: 'E2',

        secs: 20,
        label: { en: 'Clerk corrects the spelling', km: 'មន្ត្រីកែអក្ខរាវិរុទ្ធ' },
        say: {
          en: 'One administrative correction at the commune. Only the offices that hold her record are told which field changed — no values — and they pull the new spelling through CamDX.',
          km: 'ការកែតម្រូវរដ្ឋបាលមួយនៅឃុំ។ មានតែស្ថាប័នដែលមានកំណត់ត្រារបស់នាងទទួលដំណឹងថាចន្លោះណាបានប្តូរ — គ្មានតម្លៃ — ហើយពួកគេទាញយកអក្ខរាវិរុទ្ធថ្មីតាម CamDX។',
        },
        panes: (ctx) => [`/commune?tab=corrections&record=${ctx.ids?.E ?? ''}`, '/school?school=S-PP-002'],
        run: async (ctx) => {
          const r = await correct('L', ctx.ids!.E, { firstNameEn: 'CHANMONY' });
          return { message: `v${r.version}: ${r.changedFields.join(', ')} → holders told (names only), they pull` };
        },
      },
      {
        id: 'E3',

        secs: 10,
        optional: true,
        label: { en: 'ID office updated too', km: 'ការិយាល័យអត្តសញ្ញាណក៏បានធ្វើបច្ចុប្បន្នភាព' },
        say: { en: 'Only institutions that already hold the record are told, and only about fields they hold.', km: 'មានតែស្ថាប័នដែលមានកំណត់ត្រាប៉ុណ្ណោះត្រូវបានជូនដំណឹង ហើយតែចន្លោះដែលពួកគេមាន។' },
        panes: () => ['/id-office', '/exchange'],
      },
    ],
  },
  {
    key: 'F',
    title: { en: 'F · A new name needs a court', km: 'F · ឈ្មោះថ្មីត្រូវការតុលាការ' },
    short: { en: 'Court', km: 'តុលាការ' },
    steps: [
      {
        id: 'F1',

        secs: 20,
        label: { en: 'Clerk tries a completely different name', km: 'មន្ត្រីព្យាយាមដាក់ឈ្មោះខុសគ្នាទាំងស្រុង' },
        say: { en: '“SAO VICHEKA” is not a spelling fix. The commune cannot do it: COURT_ORDER_REQUIRED.', km: '“SAO VICHEKA” មិនមែនជាការកែអក្ខរាវិរុទ្ធ។ ឃុំមិនអាចធ្វើបាន៖ ត្រូវការដីកាតុលាការ។' },
        panes: (ctx) => [`/commune?tab=corrections&record=${ctx.ids?.E ?? ''}`, '/exchange'],
        expectsRejection: true,
        run: async (ctx) => {
          await correct('L', ctx.ids!.E, { lastNameEn: 'SAO', firstNameEn: 'VICHEKA' });
          return { message: 'Unexpectedly applied' };
        },
      },
      {
        id: 'F2',
        secs: 18,
        optional: true,
        label: { en: 'The court decided: clerk enters its number', km: 'តុលាការបានសម្រេច៖ មន្ត្រីបញ្ចូលលេខសាលក្រម' },
        say: {
          en: 'Once the court has decided, the clerk enters the decision number. The change applies, the number is kept with the record, and holders are told like any correction.',
          km: 'ពេលតុលាការសម្រេចហើយ មន្ត្រីបញ្ចូលលេខសាលក្រម។ ការផ្លាស់ប្តូរត្រូវបានអនុវត្ត លេខសាលក្រមរក្សាទុកជាមួយកំណត់ត្រា ហើយស្ថាប័នដែលមានកំណត់ត្រាទទួលដំណឹងដូចការកែតម្រូវធម្មតា។',
        },
        panes: (ctx) => [`/commune?tab=corrections&record=${ctx.ids?.E ?? ''}`, '/school?school=S-PP-002'],
        run: async (ctx) => {
          const r = await correct('L', ctx.ids!.E, COURT_NAME, { type: 'NAME_CHANGE', courtDecisionNo: COURT_DECISION_NO });
          return { message: `v${r.version} · ${r.legalBasis} ${r.courtDecisionNo ?? ''} → ${COURT_NAME.lastNameEn} ${COURT_NAME.firstNameEn}` };
        },
      },
    ],
  },
  {
    key: 'G',
    title: { en: 'G · Flow 1 at the commune office: no slip, no phone', km: 'G · លំហូរ ១ នៅការិយាល័យឃុំ៖ គ្មានប័ណ្ណ គ្មានទូរស័ព្ទ' },
    short: { en: 'Commune office', km: 'ការិយាល័យឃុំ' },
    steps: [
      {
        id: 'G1',

        secs: 14,
        label: { en: '25 days, nobody claimed it → រំលឹក', km: '២៥ថ្ងៃ គ្មាននរណាទាមទារ → រំលឹក' },
        say: {
          en: 'The commune sees birth signals nobody has claimed: a reference, a date, nothing personal. BN-OLD00025 is 25 days old, so it is highlighted. “រំលឹក” asks MOH, which knows the mother: a portal notification if she has an account, otherwise the village chief contacts the family.',
          km: 'ឃុំ/សង្កាត់ឃើញសញ្ញាកំណើតដែលគ្មាននរណាទាមទារ៖ លេខយោង ថ្ងៃកំណើត គ្មានព័ត៌មានផ្ទាល់ខ្លួន។ BN-OLD00025 មានអាយុ ២៥ថ្ងៃ ដូច្នេះត្រូវបានបន្លិច។ «រំលឹក» ស្នើ MOH ដែលស្គាល់ម្តាយ៖ ការជូនដំណឹងក្នុងវិបផតថល ប្រសិនបើគាត់មានគណនី បើមិនដូច្នោះទេ មេភូមិទាក់ទងគ្រួសារ។',
        },
        panes: () => ['/commune', '/exchange'],
        run: async (ctx) => {
          ctx.regG = ctx.ridG = ctx.qrG = undefined;
          const r = await sendRemote('commune.remind', { noticeRef: G_NOTICE }, 'L');
          let channel: string;
          if (r.handled) {
            if (!r.ok) throw new ApiError(0, 'REMOTE', r.error ?? 'failed');
            channel = (r.data as { channel: string }).channel;
          } else channel = (await call(inst.POST('/moi/birth-signals/{ref}/remind', { params: { path: { ref: G_NOTICE } } }))).channel;
          return { message: channel === 'VILLAGE_CHIEF' ? 'No portal account → contact via the village chief' : 'Reminded in the citizen portal' };
        },
      },
      {
        id: 'G2',

        secs: 24,
        label: { en: 'At the office, without the slip', km: 'នៅការិយាល័យ គ្មានប័ណ្ណ' },
        say: {
          en: 'The mother comes to the commune office. She has no phone and lost the slip. The clerk opens the same form as the portal and finds the notice with her ID number, the birth date and the hospital. Hospital and parents’ data come locked from MOH and GDI; she says the name; she confirms with her thumbprint.',
          km: 'ម្តាយមកការិយាល័យឃុំ។ គាត់គ្មានទូរស័ព្ទ ហើយបាត់ប័ណ្ណ។ មន្ត្រីបើកទម្រង់ដូចវិបផតថល ហើយរកសេចក្តីជូនដំណឹងដោយលេខអត្តសញ្ញាណប័ណ្ណ ថ្ងៃកំណើត និងមន្ទីរពេទ្យ។ ទិន្នន័យមន្ទីរពេទ្យ និងឪពុកម្តាយមកពី MOH និង GDI ចាក់សោ គាត់ប្រាប់ឈ្មោះ ហើយបញ្ជាក់ដោយស្នាមមេដៃ។',
        },
        panes: () => ['/commune?new=office', '/exchange'],
        run: async (ctx) => {
          const signal = (await call(inst.GET('/moi/birth-signals'))).find((x) => x.noticeRef === G_NOTICE);
          if (!signal) throw new ApiError(409, 'NOTICE_ALREADY_CLAIMED', `${G_NOTICE} is already claimed: reset the demo`);
          const office = { informantNid: G_MOTHER, match: { motherNid: G_MOTHER, birthDate: signal.birthDate, hospitalId: 'H-PP-001' }, names: G_NAMES };
          const r = await sendRemote('commune.office', office, 'L', 6000, 40_000);
          let regId: string;
          if (r.handled) {
            if (!r.ok) throw new ApiError(0, 'REMOTE', r.error ?? 'failed');
            regId = (r.data as { registrationId: string }).registrationId;
          } else {
            regId = (await call(inst.POST('/moi/registrations/office-requests', { body: { informantNid: G_MOTHER, match: office.match } }))).registrationId;
            await call(inst.PATCH('/moi/registrations/office-requests/{id}', { params: { path: { id: regId } }, body: G_NAMES }));
            await call(inst.POST('/moi/registrations/office-requests/{id}/submit', { params: { path: { id: regId } }, body: { thumbprint: true } }));
          }
          ctx.regG = regId;
          return { message: 'Found without the slip · TEP VICHHEKA · THUMBPRINT', panes: [`/commune?reg=${regId}`, '/exchange'] };
        },
      },
      {
        id: 'G3',

        secs: 14,
        label: { en: 'Automatic checks, the clerk approves', km: 'ការពិនិត្យស្វ័យប្រវត្តិ មន្ត្រីអនុម័ត' },
        say: {
          en: 'The commune checks automatically: the notice is valid at MOH, the IDs at GDI, within 30 days, no duplicate. The clerk approves: KIDC, register entry, certificate and QR, and MOH is told “registered”. Same result as online.',
          km: 'ឃុំ/សង្កាត់ពិនិត្យដោយស្វ័យប្រវត្តិ៖ សេចក្តីជូនដំណឹងត្រឹមត្រូវនៅ MOH អត្តសញ្ញាណប័ណ្ណនៅ GDI ក្នុង ៣០ថ្ងៃ គ្មានស្ទួន។ មន្ត្រីអនុម័ត៖ KIDC លេខចុះបញ្ជី សំបុត្រកំណើត និង QR ហើយ MOH ទទួលដំណឹងថា «បានចុះបញ្ជី»។ លទ្ធផលដូចតាមអនឡាញ។',
        },
        panes: (ctx) => [`/commune?reg=${ctx.regG ?? ''}`, '/exchange'],
        run: async (ctx) => {
          if (!ctx.regG) throw new ApiError(0, 'ORDER', 'Run G2 first');
          const r = await approve(ctx.regG);
          ctx.ridG = r.kidc;
          ctx.qrG = r.qrToken;
          const count = (st: string) => (r.autoChecks ?? []).filter((c) => c.status === st).length;
          const skipped = count('SKIPPED');
          return { message: `${count('PASS')} checks passed${skipped ? `, ${skipped} skipped` : ''} · ${r.kidc}` };
        },
      },
      {
        id: 'G4',

        secs: 12,
        optional: true,
        label: { en: 'Certificate and public QR', km: 'សំបុត្រកំណើត និង QR សាធារណៈ' },
        say: {
          en: 'The family takes the printed certificate home. Anyone can check its QR: valid, which certificate, the child’s name, which commune. Nothing about the parents.',
          km: 'គ្រួសារយកសំបុត្រកំណើតដែលបានបោះពុម្ពទៅផ្ទះ។ អ្នកណាក៏អាចពិនិត្យ QR បាន៖ ត្រឹមត្រូវ លេខសំបុត្រ ឈ្មោះកុមារ ឃុំណា។ គ្មានព័ត៌មានឪពុកម្តាយ។',
        },
        panes: (ctx) => [`/commune/certificate/${ctx.ridG ?? ''}`, `/verify?code=${encodeURIComponent(ctx.qrG ?? '')}`],
        run: async (ctx) => {
          if (!ctx.ridG) throw new ApiError(0, 'ORDER', 'Run G3 first');
          const c = await call(inst.GET('/moi/clerk/records/{rootRecordId}/certificate', { params: { path: { rootRecordId: ctx.ridG } } }));
          ctx.qrG = c.qrToken;
          return { message: 'QR valid', panes: [`/commune/certificate/${ctx.ridG}`, `/verify?code=${encodeURIComponent(c.qrToken)}`] };
        },
      },
      {
        id: 'G5',

        secs: 12,
        optional: true,
        expectsRejection: true,
        label: { en: 'More than 30 days: late registration', km: 'លើស ៣០ថ្ងៃ៖ ចុះបញ្ជីយឺត' },
        say: {
          en: 'A baby born 35 days ago. The office form refuses the request and says why: after 30 days the commune registers the birth under the late-registration rules, with the declaration form.',
          km: 'ទារកកើតបាន ៣៥ថ្ងៃ។ ទម្រង់ការិយាល័យបដិសេធសំណើ ហើយប្រាប់មូលហេតុ៖ ក្រោយ ៣០ថ្ងៃ ឃុំ/សង្កាត់ចុះបញ្ជីកំណើតតាមច្បាប់ចុះបញ្ជីយឺត ដោយប្រើទម្រង់ប្រកាស។',
        },
        panes: () => ['/commune?new=office', '/exchange'],
        run: async () => {
          const p = PRESETS.B;
          const n = await call(
            inst.POST('/moh/notifications', {
              body: {
                hospitalId: p.hospitalId,
                motherNid: p.motherNid,
                childGender: p.childGender,
                birthDatetime: new Date(Date.now() - 35 * 86_400_000).toISOString(),
                parentsResidence: p.parentsResidence,
                birthWeightGrams: p.birthWeightGrams,
              },
            }),
          );
          const office = { informantNid: p.motherNid, noticeRef: n.reference, names: G_NAMES };
          const r = await sendRemote('commune.office', office, 'L', 6000, 30_000);
          if (r.handled) throw new ApiError(409, 'LATE_REGISTRATION', r.ok ? 'Unexpectedly accepted' : (r.error ?? 'LATE_REGISTRATION'));
          await call(inst.POST('/moi/registrations/office-requests', { body: { informantNid: p.motherNid, noticeRef: n.reference } }));
          return { message: 'Unexpectedly accepted' };
        },
      },
      {
        id: 'G6',

        secs: 12,
        optional: true,
        expectsRejection: true,
        label: { en: 'A stranger tries the reference', km: 'អ្នកដទៃសាកល្បងលេខយោង' },
        say: {
          en: 'Someone else signs in to the portal and types a reference. MoI asks MOH with their own ID number; they are not a parent on that notice, so nothing is released.',
          km: 'អ្នកផ្សេងចូលវិបផតថល ហើយវាយលេខយោង។ MoI សួរ MOH ដោយលេខអត្តសញ្ញាណប័ណ្ណរបស់គាត់ផ្ទាល់ គាត់មិនមែនជាឪពុកម្តាយលើសេចក្តីជូនដំណឹងនោះទេ ដូច្នេះគ្មានអ្វីត្រូវបានបញ្ចេញ។',
        },
        panes: () => [portal(U.stranger), '/exchange'],
        run: async () => {
          await requestInPortal(U.stranger, 'BN-RDY00001', 'L');
          return { message: 'Unexpectedly found a notice' };
        },
      },
    ],
  },
  {
    key: 'H',
    title: { en: 'H · Flow 2: enrol at school from the QR', km: 'H · លំហូរ ២៖ ចុះឈ្មោះចូលរៀនតាម QR' },
    short: { en: 'School QR', km: 'QR សាលា' },
    steps: [
      {
        id: 'H1',

        secs: 14,
        label: { en: 'The school shows its enrolment QR', km: 'សាលាបង្ហាញ QR ចុះឈ្មោះ' },
        say: {
          en: 'Tonle Basak Primary School puts its enrolment form on a QR. The form says what the school asks for: the child’s name, date of birth and sex, and the parents’ names. Nothing else.',
          km: 'សាលាបឋមសិក្សាទន្លេបាសាក់ដាក់ទម្រង់ចុះឈ្មោះលើ QR។ ទម្រង់បង្ហាញអ្វីដែលសាលាស្នើ៖ ឈ្មោះ ថ្ងៃកំណើត ភេទរបស់កុមារ និងឈ្មោះឪពុកម្តាយ។ គ្មានអ្វីផ្សេងទៀតទេ។',
        },
        panes: () => [`/school?school=${H_SCHOOL}`, '/exchange'],
        run: async () => {
          const forms = await call(inst.GET('/moeys/enrollment-forms', { params: { query: { school: H_SCHOOL } } }));
          const f = forms.find((x) => x.id === H_FORM);
          if (!f) throw new ApiError(404, 'NOT_FOUND', `No form ${H_FORM}`);
          return { message: `${f.id} · ${f.schoolYear} · grades ${f.grades[0]}–${f.grades[f.grades.length - 1]}` };
        },
      },
      {
        id: 'H2',

        secs: 16,
        label: { en: 'Mother scans: the school and her children', km: 'ម្តាយស្កេន៖ សាលា និងកូនៗ' },
        say: {
          en: 'The mother scans the QR and signs in with CamDigiKey. The portal shows the verified school, what it asks for, and her two children from the birth records at MoI, with the grade for their age. She types nothing about them. The portal keeps none of it.',
          km: 'ម្តាយស្កេន QR ហើយចូលដោយ CamDigiKey។ វិបផតថលបង្ហាញសាលាដែលបានផ្ទៀងផ្ទាត់ អ្វីដែលសាលាស្នើ និងកូនទាំងពីររបស់គាត់ពីកំណត់ត្រាកំណើតនៅ MoI ជាមួយថ្នាក់តាមអាយុ។ គាត់មិនវាយអ្វីអំពីពួកគេទេ។ វិបផតថលមិនរក្សាទុកអ្វីទេ។',
        },
        panes: () => ['/exchange', enrolPane()],
        run: async () => {
          const f = await call(inst.GET('/portal/me/school-forms/{formId}', { params: { ...(await bearer(U.motherC)), path: { formId: H_FORM } } }));
          return { message: f.children.map((c) => `${c.firstNameEn} ${c.age} → grade ${c.eligibility.suggestedGrade}`).join(' · ') || 'No children' };
        },
      },
      {
        id: 'H3',

        secs: 16,
        label: { en: 'She ticks both and confirms once', km: 'គាត់ជ្រើសទាំងពីរ ហើយបញ្ជាក់តែម្តង' },
        say: {
          en: 'She ticks both children: each one shows what the school will receive, filled from the birth record with the parents’ names. She adds a phone number and confirms once. That one tap is her consent: one per child, for this school, these fields, school enrolment only. She can withdraw it later.',
          km: 'គាត់ជ្រើសកូនទាំងពីរ៖ ម្នាក់ៗបង្ហាញអ្វីដែលសាលានឹងទទួល បំពេញពីកំណត់ត្រាកំណើតជាមួយឈ្មោះឪពុកម្តាយ។ គាត់បន្ថែមលេខទូរស័ព្ទ ហើយបញ្ជាក់តែម្តង។ ការចុចតែម្តងនោះជាការយល់ព្រមរបស់គាត់៖ មួយសម្រាប់កូនម្នាក់ៗ សម្រាប់សាលានេះ ព័ត៌មានទាំងនេះ សម្រាប់តែការចុះឈ្មោះចូលរៀន។ គាត់អាចដកវាវិញពេលក្រោយ។',
        },
        panes: () => ['/exchange', enrolPane()],
        run: async () => {
          const kidcs = await enrolChildren(U.motherC);
          const r = await sendRemote('portal.enrol', { userId: U.motherC, formId: H_FORM, children: kidcs, contactPhone: '012345678' }, 'R');
          if (r.handled) {
            if (!r.ok) throw new ApiError(0, /already/i.test(r.error ?? '') ? 'ALREADY_APPLIED' : 'REMOTE', r.error ?? 'failed');
          } else {
            await call(
              inst.POST('/portal/me/school-forms/{formId}/apply', {
                params: { ...(await bearer(U.motherC)), path: { formId: H_FORM } },
                body: { children: (await enrolGrades(U.motherC)).filter((c) => kidcs.includes(c.kidc)), contactPhone: '012345678' },
              }),
            );
          }
          return { message: `Sent to the school · ${kidcs.length} children · ${kidcs.length} consents` };
        },
      },
      {
        id: 'H4',

        secs: 14,
        label: { en: 'The school receives them, filled from MoI', km: 'សាលាទទួល បំពេញពី MoI' },
        say: {
          en: 'The school’s system collects each consent and pulls the record from MoI over CamDX. Only what the form asked for arrives: no ID numbers. The record never passed through the portal or the phone.',
          km: 'ប្រព័ន្ធសាលាប្រមូលការយល់ព្រមនីមួយៗ ហើយទាញកំណត់ត្រាពី MoI តាម CamDX។ មានតែអ្វីដែលទម្រង់ស្នើប៉ុណ្ណោះដែលមកដល់៖ គ្មានលេខអត្តសញ្ញាណប័ណ្ណ។ កំណត់ត្រាមិនដែលឆ្លងកាត់វិបផតថល ឬទូរស័ព្ទទេ។',
        },
        panes: () => [`/school?school=${H_SCHOOL}`, '/exchange'],
        run: async () => {
          const rows = await waitFor(async () => {
            const list = await call(inst.GET('/moeys/enrollment-applications', { params: { query: { school: H_SCHOOL } } }));
            const open = list.filter((a) => a.status === 'RECEIVED' || a.status === 'SENT');
            return open.length && open.every((a) => a.status === 'RECEIVED') ? open : null;
          });
          return { message: `${rows.length} received · ${rows[0]!.fieldsReceived.length} fields each · no ID numbers` };
        },
      },
      {
        id: 'H5',

        secs: 16,
        label: { en: 'The school answers; the mother sees it', km: 'សាលាឆ្លើយតប ម្តាយឃើញ' },
        say: {
          en: 'The school accepts both children into their classes. The mother gets a notification and sees the answers under My school applications. Fetched from the school each time: the portal stores none of it.',
          km: 'សាលាទទួលយកកូនទាំងពីរចូលថ្នាក់។ ម្តាយទទួលការជូនដំណឹង ហើយឃើញចម្លើយក្នុង «ពាក្យស្នើចូលរៀនរបស់ខ្ញុំ»។ ទាញពីសាលារាល់ពេល៖ វិបផតថលមិនរក្សាទុកអ្វីទេ។',
        },
        panes: () => [`/school?school=${H_SCHOOL}`, `${portal(U.motherC)}&school=all`],
        run: async () => {
          const list = await call(inst.GET('/moeys/enrollment-applications', { params: { query: { school: H_SCHOOL } } }));
          const ready = list.filter((a) => a.status === 'RECEIVED');
          if (!ready.length) throw new ApiError(0, 'ORDER', 'Run H3 and H4 first');
          for (const a of ready) await call(inst.POST('/moeys/enrollment-applications/{id}/accept', { params: { path: { id: a.id } }, body: { className: `${a.grade}A` } }));
          return { message: ready.map((a) => `${a.preview?.firstNameEn ?? ''} → ${a.grade}A`).join(' · '), panes: [`/school?school=${H_SCHOOL}`, `${portal(U.motherC)}&school=${ready[0]!.id}`] };
        },
      },
    ],
  },
];

// ── demo paths ─────────────────────────────────────────────────────────────
export type PathKey = '3' | '5' | 'all';
export interface DemoPath {
  key: PathKey;
  /** Scenarios "Next" walks through, in order. The others stay available from their tabs. */
  scenarios: Scenario['key'][];
  /** Also run the optional steps. */
  optional: boolean;
}
/**
 * 3 minutes: register a birth, reuse it at school with consent, correct it once. 5 minutes adds the hand-over to the
 * teen at 15 and the court-order refusal. B (errors caught) and G (request online, end to end) are on neither path:
 * open them from their tabs when asked.
 */
export const PATHS: DemoPath[] = [
  { key: '3', scenarios: ['A', 'C', 'E'], optional: false },
  { key: '5', scenarios: ['A', 'C', 'D', 'E', 'F'], optional: false },
  { key: 'all', scenarios: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'], optional: true },
];
/** Opening and closing lines, on top of the steps. */
export const FRAME_SECS = 25;

/** The scenarios with only the steps the current features allow (A5 and the family-book B4 need the family book). */
export function scenariosFor(f: Features): Scenario[] {
  const shown = (s: Step) => (!s.feature || f[s.feature]) && (!s.withoutFeature || !f[s.withoutFeature]);
  return SCENARIOS.map((sc) => ({ ...sc, steps: sc.steps.filter(shown) }));
}

/** Whether a step is part of a path. */
export const onPath = (path: DemoPath, sc: Scenario, s: Step) => path.scenarios.includes(sc.key) && (path.optional || !s.optional);

/** Presses and estimated time on stage for a path. */
export function estimate(path: DemoPath, scenarios: Scenario[]): { steps: number; secs: number } {
  const steps = scenarios.flatMap((sc) => sc.steps.filter((s) => onPath(path, sc, s)));
  return { steps: steps.length, secs: FRAME_SECS + steps.reduce((t, s) => t + s.secs, 0) };
}

/** "m:ss", rounded to 5 s. */
export function formatSecs(secs: number): string {
  const r = Math.round(secs / 5) * 5;
  return `${Math.floor(r / 60)}:${String(r % 60).padStart(2, '0')}`;
}

/** Exposed for the rehearsal script. */
export const _internals = { login, waitFor };
export { gw };
