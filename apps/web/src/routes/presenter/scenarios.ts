import { ApiError, call, gw, inst, type I } from '../../api/client';
import type { Features } from '../../lib/features';
import { localDateTimeInput } from '../../lib/format';
import { portalSession, signInWithCamDigiKey } from '../../lib/portal';
import { sendRemote } from '../../lib/remote';
import { PRESETS, type PresetKey } from '../Hospital';

/** Mutable demo context (persisted in sessionStorage by the presenter). */
export interface DemoCtx {
  /** The MoH notice of A1 (the commune has nothing until the mother asks in A1b). */
  noticeA?: string;
  regA?: string;
  ridA?: string;
  qrA?: string;
  regB?: string;
  arC?: string;
  crC?: string;
  arD?: string;
  crD?: string;
  arDc?: string;
  ids?: { C: string; D: string; E: string };
  /** PICH MAKARA's CamDigiKey account, opened with his new ID card in D5 (he then signs in to the portal with it). */
  teenD?: string;
  /** G: the MoH notice, the draft the commune pulled on the mother's request, then the record and its QR. */
  noticeG?: string;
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
  key: 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G';
  title: { en: string; km: string };
  /** Tab label next to the letter. */
  short: { en: string; km: string };
  steps: Step[];
}

const U = { motherA: 'U-100000001', motherB: 'U-100000003', motherC: 'U-100000004', stranger: 'U-100000010', fatherD: 'U-100000007', motherE: 'U-100000008' };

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

/** The hospital saves the notice; it stays at MoH (nothing goes to the commune). Returns the MoH notice id. */
async function sendPreset(preset: PresetKey): Promise<string> {
  const r = await sendRemote('hospital.sendPreset', { preset }, 'L');
  if (r.handled) {
    if (!r.ok) throw new ApiError(0, 'REMOTE', r.error ?? 'failed');
    return (r.data as { notificationId: string }).notificationId;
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
        proposedLastNameKh: p.proposedLastNameKh,
        proposedFirstNameKh: p.proposedFirstNameKh,
        proposedLastNameEn: p.proposedLastNameEn,
        proposedFirstNameEn: p.proposedFirstNameEn,
      },
    }),
  );
  return res.notification.id;
}

/**
 * The parent asks for the birth certificate in the citizen portal (right pane, or straight through the portal API):
 * MoI pulls the notice from MoH and creates the commune's draft. Returns the draft made from `notificationId`.
 */
async function requestInPortal(userId: string, notificationId: string | undefined, pane: 'L' | 'R' = 'R'): Promise<string> {
  if (!notificationId) throw new ApiError(0, 'ORDER', 'Run the hospital step first');
  const requests = await askInPortal(userId, pane);
  const mine = requests.find((q) => q.notificationRef === notificationId);
  if (!mine) throw new ApiError(0, 'NO_BIRTH_NOTICE', 'The portal request did not return this notice');
  return mine.registrationId;
}

/** Press "Request a birth certificate" in the portal pane (or ask straight through the portal API); returns the requests. */
async function askInPortal(userId: string, pane: 'L' | 'R'): Promise<I['BirthRequestDto'][]> {
  const r = await sendRemote('portal.request', { userId }, pane);
  let requests: I['BirthRequestDto'][];
  if (r.handled) {
    if (!r.ok) throw new ApiError(0, /birth notice/i.test(r.error ?? '') ? 'NO_BIRTH_NOTICE' : 'REMOTE', r.error ?? 'failed');
    requests = (r.data as I['BirthRequestsDto']).requests;
  } else {
    const token = await login(userId);
    requests = (await call(inst.POST('/portal/me/birth-requests', { params: { header: { authorization: `Bearer ${token}` } } }))).requests;
  }
  return requests;
}

/** The parent who asked fixes the child's names in the portal pane (or straight through the portal API). */
async function fixNamesInPortal(userId: string, registrationId: string, names: Record<string, string>): Promise<I['BirthRequestDto']> {
  const r = await sendRemote('portal.fixNames', { userId, registrationId, names }, 'R');
  if (r.handled) {
    if (!r.ok) throw new ApiError(422, 'REMOTE', r.error ?? 'failed');
    return r.data as I['BirthRequestDto'];
  }
  const token = await login(userId);
  return call(inst.PATCH('/portal/me/birth-requests/{id}', { params: { path: { id: registrationId }, header: { authorization: `Bearer ${token}` } }, body: names }));
}

const portal = (userId: string) => `/portal?as=${encodeURIComponent(userId)}`;

async function confirmAs(userId: string, registrationId: string): Promise<I['ConfirmedDto']> {
  const token = await login(userId);
  await waitFor(async () => {
    const inbox = await call(inst.GET('/portal/me/inbox', { params: { header: { authorization: `Bearer ${token}` } } }));
    return inbox.registrations.some((r) => r.registrationId === registrationId);
  });
  return call(inst.POST('/portal/me/registrations/{id}/confirm', { params: { path: { id: registrationId }, header: { authorization: `Bearer ${token}` } } }));
}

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
        label: { en: 'Hospital saves the notice', km: 'មន្ទីរពេទ្យរក្សាទុកសេចក្តីជូនដំណឹង' },
        say: {
          en: 'A baby boy is born at Calmette, in Wat Phnom. The hospital saves the birth notice: it stays at MoH. Nothing is sent to the commune yet.',
          km: 'ទារកប្រុសកើតនៅកាល់ម៉ែត (សង្កាត់វត្តភ្នំ)។ មន្ទីរពេទ្យរក្សាទុកសេចក្តីជូនដំណឹងកំណើត៖ វានៅក្រសួងសុខាភិបាល។ មិនទាន់ផ្ញើទៅឃុំ/សង្កាត់ទេ។',
        },
        panes: () => ['/hospital', portal(U.motherA)],
        run: async (ctx) => {
          ctx.noticeA = await sendPreset('A');
          ctx.regA = undefined;
          return { message: 'Kept at MoH · RECORDED' };
        },
      },
      {
        id: 'A1b',

        secs: 15,
        label: { en: 'Mother asks in the portal', km: 'ម្តាយស្នើសុំនៅវិបផតថល' },
        say: {
          en: 'The mother signs in to the citizen portal with CamDigiKey and asks for the birth certificate. Tonle Basak, where the family lives, fetches the notice from MoH through CamDX. Weight and hospital name stay at MoH.',
          km: 'ម្តាយចូលវិបផតថលពលរដ្ឋដោយប្រើ CamDigiKey ហើយស្នើសុំសំបុត្រកំណើត។ សង្កាត់ទន្លេបាសាក់ ដែលគ្រួសាររស់នៅ ទាញយកសេចក្តីជូនដំណឹងពីក្រសួងសុខាភិបាលតាម CamDX។ ទម្ងន់ និងឈ្មោះមន្ទីរពេទ្យនៅតែក្រសួងសុខាភិបាល។',
        },
        panes: () => ['/commune', portal(U.motherA)],
        run: async (ctx) => {
          ctx.regA = await requestInPortal(U.motherA, ctx.noticeA);
          return { message: `Draft ${ctx.regA.slice(0, 8)} — 0 issues`, panes: [`/commune?reg=${ctx.regA}`, portal(U.motherA)] };
        },
      },
      {
        id: 'A2',

        secs: 12,
        label: { en: 'Registrar sends to parents', km: 'មន្ត្រីផ្ញើទៅឪពុកម្តាយ' },
        say: { en: 'Everything was pre-filled and all checks pass. One click asks the parents in the citizen portal.', km: 'ទិន្នន័យបំពេញរួច និងត្រឹមត្រូវ។ ចុចម្តង ស្នើឪពុកម្តាយក្នុងវិបផតថលពលរដ្ឋ។' },
        panes: (ctx) => [`/commune?reg=${ctx.regA ?? ''}`, portal(U.motherA)],
        run: async (ctx) => {
          if (!ctx.regA) throw new ApiError(0, 'ORDER', 'Run A1 first');
          await call(inst.POST('/moi/registrations/{id}/send-to-parents', { params: { path: { id: ctx.regA } } }));
          return { message: 'AWAITING_PARENT → portal: waiting for your decision' };
        },
      },
      {
        id: 'A3',

        secs: 15,
        label: { en: 'Mother confirms', km: 'ម្តាយបញ្ជាក់' },
        say: {
          en: 'The mother confirms in the citizen portal. The birth record gets its KIDC, a register-book entry and a signed QR.',
          km: 'ម្តាយបញ្ជាក់នៅវិបផតថលពលរដ្ឋ។ សំបុត្រកំណើតទទួលបាន KIDC លេខសៀវភៅចុះបញ្ជី និង QR ដែលមានហត្ថលេខា។',
        },
        panes: (ctx) => [`/commune?reg=${ctx.regA ?? ''}`, portal(U.motherA)],
        run: async (ctx) => {
          if (!ctx.regA) throw new ApiError(0, 'ORDER', 'Run A1 first');
          const r = await confirmAs(U.motherA, ctx.regA);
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
    title: { en: 'B · Errors caught before saving', km: 'B · រកឃើញកំហុសមុនរក្សាទុក' },
    short: { en: 'Errors caught', km: 'រកឃើញកំហុស' },
    steps: [
      {
        id: 'B1',

        secs: 12,
        label: { en: 'Hospital notice with a name typo', km: 'សេចក្តីជូនដំណឹងមានឈ្មោះខុស' },
        say: {
          en: 'At the hospital, family name “ចាន់” was typed as “KHAN”. The mother asks in the portal, and the commune sees the rule immediately.',
          km: 'នៅមន្ទីរពេទ្យ នាមត្រកូល “ចាន់” ត្រូវបានវាយជា “KHAN”។ ម្តាយស្នើសុំនៅវិបផតថល ហើយឃុំឃើញច្បាប់ភ្លាមៗ។',
        },
        panes: () => ['/hospital', portal(U.motherB)],
        run: async (ctx) => {
          // The hospital saves it; the mother asks in the portal; the commune's draft shows the rule.
          const notice = await sendPreset('B');
          ctx.regB = await requestInPortal(U.motherB, notice);
          return { message: 'NAME_ROMANISATION_MISMATCH', panes: [`/commune?reg=${ctx.regB}`, portal(U.motherB)] };
        },
      },
      {
        id: 'B2',

        secs: 12,
        label: { en: 'Clerk types the wrong gender', km: 'មន្ត្រីវាយភេទខុស' },
        say: { en: 'The clerk changes gender to male; the hospital said female. Not saved — the rule is shown inline.', km: 'មន្ត្រីប្តូរភេទជាប្រុស ប៉ុន្តែមន្ទីរពេទ្យថាស្រី។ មិនរក្សាទុក — ច្បាប់បង្ហាញភ្លាម។' },
        panes: (ctx) => [`/commune?reg=${ctx.regB ?? ''}`, '/exchange'],
        expectsRejection: true,
        run: async (ctx) => {
          if (!ctx.regB) throw new ApiError(0, 'ORDER', 'Run B1 first');
          const r = await sendRemote('commune.editAndSave', { regId: ctx.regB, patch: { gender: 'M' } }, 'L');
          if (!r.handled) {
            await call(inst.PATCH('/moi/registrations/{id}', { params: { path: { id: ctx.regB } }, body: { gender: 'M' } }));
          } else if (r.ok) return { message: 'Unexpectedly saved' };
          throw new ApiError(422, 'VALIDATION_FAILED', 'GENDER_MISMATCH_HOSPITAL');
        },
      },
      {
        id: 'B3',

        secs: 10,
        optional: true,
        label: { en: 'Clerk fixes the Latin family name', km: 'មន្ត្រីកែនាមត្រកូលឡាតាំង' },
        say: { en: 'CHAN SOPHEA — all checks pass.', km: 'CHAN SOPHEA — ការត្រួតពិនិត្យទាំងអស់ត្រឹមត្រូវ។' },
        panes: (ctx) => [`/commune?reg=${ctx.regB ?? ''}`, '/exchange'],
        run: async (ctx) => {
          if (!ctx.regB) throw new ApiError(0, 'ORDER', 'Run B1 first');
          const r = await sendRemote('commune.editAndSave', { regId: ctx.regB, patch: { lastNameEn: 'CHAN', gender: 'F' } }, 'L');
          if (!r.handled) await call(inst.PATCH('/moi/registrations/{id}', { params: { path: { id: ctx.regB } }, body: { lastNameEn: 'CHAN' } }));
          else if (!r.ok) throw new ApiError(422, 'VALIDATION_FAILED', r.error ?? 'failed');
          return { message: 'Saved — 0 issues' };
        },
      },
      {
        id: 'B4',

        secs: 15,
        optional: true,
        withoutFeature: 'familyBook',
        label: { en: 'Send to parents → mother confirms', km: 'ផ្ញើទៅឪពុកម្តាយ → ម្តាយបញ្ជាក់' },
        say: { en: 'Only now are the parents asked, and the record is issued.', km: 'ទើបតែពេលនេះ ទើបស្នើឪពុកម្តាយ ហើយកំណត់ត្រាត្រូវបានចេញ។' },
        panes: (ctx) => [`/commune?reg=${ctx.regB ?? ''}`, portal(U.motherB)],
        run: async (ctx) => {
          if (!ctx.regB) throw new ApiError(0, 'ORDER', 'Run B1 first');
          await call(inst.POST('/moi/registrations/{id}/send-to-parents', { params: { path: { id: ctx.regB } } }));
          await new Promise((r) => setTimeout(r, 1800)); // let the audience see the request arrive
          const r = await confirmAs(U.motherB, ctx.regB);
          return { message: r.kidc };
        },
      },
      {
        id: 'B4',

        secs: 15,
        optional: true,
        feature: 'familyBook',
        label: { en: 'Send to parents → mother confirms', km: 'ផ្ញើទៅឪពុកម្តាយ → ម្តាយបញ្ជាក់' },
        say: {
          en: 'Only now are the parents asked, and the record is issued. The mother has no family book yet, so the police post gets a task instead.',
          km: 'ទើបតែពេលនេះ ទើបស្នើឪពុកម្តាយ ហើយកំណត់ត្រាត្រូវបានចេញ។ ម្តាយមិនទាន់មានសៀវភៅគ្រួសារ ដូច្នេះប៉ុស្តិ៍នគរបាលទទួលបានការងារ “ត្រូវបង្កើតសៀវភៅគ្រួសារ”។',
        },
        panes: (ctx) => [`/commune?reg=${ctx.regB ?? ''}`, portal(U.motherB)],
        run: async (ctx) => {
          if (!ctx.regB) throw new ApiError(0, 'ORDER', 'Run B1 first');
          await call(inst.POST('/moi/registrations/{id}/send-to-parents', { params: { path: { id: ctx.regB } } }));
          await new Promise((r) => setTimeout(r, 1800)); // let the audience see the request arrive
          const r = await confirmAs(U.motherB, ctx.regB);
          return { message: `${r.kidc} · ${r.familyBook?.task?.titleKh ?? r.familyBook?.status ?? ''}`, panes: ['/police', portal(U.motherB)] };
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
    title: { en: 'G · Request a birth certificate online', km: 'G · ស្នើសុំសំបុត្រកំណើតតាមអនឡាញ' },
    short: { en: 'Request online', km: 'ស្នើសុំអនឡាញ' },
    steps: [
      {
        id: 'G1',

        secs: 15,
        label: { en: 'Hospital saves the notice', km: 'មន្ទីរពេទ្យរក្សាទុកសេចក្តីជូនដំណឹង' },
        say: {
          en: 'HENG VISAL is born at Calmette. The hospital saves the birth notice and gives the family a reference. It stays at MoH: the commune receives nothing, so no data moves before the family asks.',
          km: 'ហេង វិសាល កើតនៅកាល់ម៉ែត។ មន្ទីរពេទ្យរក្សាទុកសេចក្តីជូនដំណឹងកំណើត ហើយផ្តល់លេខយោងដល់គ្រួសារ។ វានៅក្រសួងសុខាភិបាល៖ ឃុំ/សង្កាត់មិនទទួលអ្វីទេ ដូច្នេះគ្មានទិន្នន័យផ្លាស់ទីមុនពេលគ្រួសារស្នើសុំ។',
        },
        panes: () => ['/hospital', '/commune'],
        run: async (ctx) => {
          ctx.noticeG = await sendPreset('G');
          ctx.regG = ctx.ridG = ctx.qrG = undefined;
          return { message: 'Kept at MoH · RECORDED · nothing sent' };
        },
      },
      {
        id: 'G2',

        secs: 12,
        optional: true,
        expectsRejection: true,
        label: { en: 'A stranger asks: nothing found', km: 'អ្នកដទៃស្នើសុំ៖ រកមិនឃើញ' },
        say: {
          en: 'Someone else signs in and asks. The portal sends their own ID number, and no notice names them: nothing is released.',
          km: 'អ្នកផ្សេងចូល ហើយស្នើសុំ។ វិបផតថលផ្ញើលេខអត្តសញ្ញាណប័ណ្ណរបស់គាត់ផ្ទាល់ ហើយគ្មានសេចក្តីជូនដំណឹងណាមានឈ្មោះគាត់ទេ៖ គ្មានអ្វីត្រូវបានបញ្ចេញ។',
        },
        panes: () => [portal(U.stranger), '/exchange'],
        run: async () => {
          await askInPortal(U.stranger, 'L');
          return { message: 'Unexpectedly found a notice' };
        },
      },
      {
        id: 'G3',

        secs: 18,
        label: { en: 'Mother asks in the portal', km: 'ម្តាយស្នើសុំនៅវិបផតថល' },
        say: {
          en: 'The mother signs in with CamDigiKey and presses one button. The portal sends her ID number; Tonle Basak pulls the notice from MoH over CamDX and the draft is pre-filled. Weight and hospital name stay at MoH.',
          km: 'ម្តាយចូលដោយប្រើ CamDigiKey ហើយចុចប៊ូតុងតែមួយ។ វិបផតថលផ្ញើលេខអត្តសញ្ញាណប័ណ្ណរបស់គាត់ សង្កាត់ទន្លេបាសាក់ទាញយកសេចក្តីជូនដំណឹងពីក្រសួងសុខាភិបាលតាម CamDX ហើយសេចក្តីព្រាងត្រូវបានបំពេញរួច។ ទម្ងន់ និងឈ្មោះមន្ទីរពេទ្យនៅតែក្រសួងសុខាភិបាល។',
        },
        panes: () => ['/commune', portal(U.motherC)],
        run: async (ctx) => {
          ctx.regG = await requestInPortal(U.motherC, ctx.noticeG);
          return { message: `Draft ${ctx.regG.slice(0, 8)} at Tonle Basak`, panes: [`/commune?reg=${ctx.regG}`, portal(U.motherC)] };
        },
      },
      {
        id: 'G4',

        secs: 15,
        label: { en: 'Mother fixes the Latin name', km: 'ម្តាយកែឈ្មោះឡាតាំង' },
        say: {
          en: 'She sees the hospital typed VISSAL and fixes it to VISAL herself, under the same rules as the clerk. The clerk sees that the parent changed the names.',
          km: 'គាត់ឃើញមន្ទីរពេទ្យវាយ VISSAL ហើយកែជា VISAL ដោយខ្លួនឯង តាមច្បាប់ដូចមន្ត្រី។ មន្ត្រីឃើញថាឪពុកម្តាយបានកែឈ្មោះ។',
        },
        panes: (ctx) => [`/commune?reg=${ctx.regG ?? ''}`, portal(U.motherC)],
        run: async (ctx) => {
          if (!ctx.regG) throw new ApiError(0, 'ORDER', 'Run G3 first');
          const r = await fixNamesInPortal(U.motherC, ctx.regG, { firstNameEn: 'VISAL' });
          return { message: `${r.lastNameEn} ${r.firstNameEn} · ${r.issues.length} issue(s)` };
        },
      },
      {
        id: 'G5',

        secs: 12,
        label: { en: 'Clerk checks and sends', km: 'មន្ត្រីពិនិត្យ និងផ្ញើ' },
        say: {
          en: 'The commune follows its usual process: all checks pass, one click asks the parents in the portal, which now shows “Your confirmation”.',
          km: 'ឃុំ/សង្កាត់ធ្វើតាមនីតិវិធីធម្មតា៖ ការពិនិត្យទាំងអស់ត្រឹមត្រូវ ចុចម្តងស្នើឪពុកម្តាយក្នុងវិបផតថល ដែលឥឡូវបង្ហាញ “ការបញ្ជាក់របស់អ្នក”។',
        },
        panes: (ctx) => [`/commune?reg=${ctx.regG ?? ''}`, portal(U.motherC)],
        run: async (ctx) => {
          if (!ctx.regG) throw new ApiError(0, 'ORDER', 'Run G3 first');
          await call(inst.POST('/moi/registrations/{id}/send-to-parents', { params: { path: { id: ctx.regG } } }));
          return { message: 'AWAITING_PARENT → portal: waiting for your decision' };
        },
      },
      {
        id: 'G6',

        secs: 15,
        label: { en: 'Mother confirms in the portal', km: 'ម្តាយបញ្ជាក់នៅវិបផតថល' },
        say: {
          en: 'She confirms right there in the portal. The record gets its KIDC, register entry and signed QR, and the portal shows Registered with the certificate.',
          km: 'គាត់បញ្ជាក់នៅវិបផតថលនោះផ្ទាល់។ កំណត់ត្រាទទួលបាន KIDC លេខចុះបញ្ជី និង QR ដែលមានហត្ថលេខា ហើយវិបផតថលបង្ហាញថាបានចុះបញ្ជី រួមជាមួយសំបុត្រកំណើត។',
        },
        panes: (ctx) => [`/commune?reg=${ctx.regG ?? ''}`, portal(U.motherC)],
        run: async (ctx) => {
          if (!ctx.regG) throw new ApiError(0, 'ORDER', 'Run G3 first');
          const r = await confirmAs(U.motherC, ctx.regG);
          ctx.ridG = r.kidc;
          ctx.qrG = r.qrToken;
          return { message: r.kidc };
        },
      },
      {
        id: 'G7',

        secs: 15,
        optional: true,
        label: { en: 'Certificate in the portal', km: 'សំបុត្រកំណើតនៅវិបផតថល' },
        say: {
          en: 'The family opens the certificate from the portal, and anyone can check its QR. The whole request took one sign-in and one button.',
          km: 'គ្រួសារបើកសំបុត្រកំណើតពីវិបផតថល ហើយអ្នកណាក៏អាចពិនិត្យ QR បាន។ ការស្នើសុំទាំងមូលត្រូវការការចូលម្តង និងប៊ូតុងមួយ។',
        },
        panes: (ctx) => [`/portal/certificate/${ctx.ridG ?? ''}?as=${encodeURIComponent(U.motherC)}`, `/verify?code=${encodeURIComponent(ctx.qrG ?? '')}`],
        run: async (ctx) => {
          if (!ctx.ridG) throw new ApiError(0, 'ORDER', 'Run G6 first');
          const c = await call(inst.GET('/moi/clerk/records/{rootRecordId}/certificate', { params: { path: { rootRecordId: ctx.ridG } } }));
          ctx.qrG = c.qrToken;
          return { message: 'QR valid', panes: [`/portal/certificate/${ctx.ridG}?as=${encodeURIComponent(U.motherC)}`, `/verify?code=${encodeURIComponent(c.qrToken)}`] };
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
  { key: 'all', scenarios: ['A', 'B', 'C', 'D', 'E', 'F', 'G'], optional: true },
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
