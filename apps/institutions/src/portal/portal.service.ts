import { HttpException, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import {
  AGE_OF_SELF_CONSENT,
  CONSENT_PURPOSE,
  CONSENT_TTL_SECONDS,
  ConsentApproverRole,
  ConsentClaims,
  ConsentRevokedData,
  ErrorCode,
  ID_CARD_MIN_AGE,
  PASSPORT_MIN_AGE,
  type PassportApplicationStatus,
  type IdApplicationStatus,
  EventType,
  GuardiansView,
  IdentityAssertionClaims,
  MemberCode,
  NationalIdCard,
  NOTIFICATION_KINDS,
  NotificationKind,
  SchoolApplicationStatus,
  RegistrationAwaitingParentData,
  ServiceCode,
  PORTAL_CORRECTION_TYPES,
  ageInYears,
  correctionRequestEligibility,
  enrolmentEligibility,
  idCardEligibility,
  passportEligibility,
  familyBookEnabled,
  isOpenCorrectionRequest,
  isPortalCorrectionType,
  requireEnv,
  sha256Hex,
  signJwt,
  verifyJwt,
} from '@rr/shared';
import { randomUUID } from 'node:crypto';
import { apiError } from '../common/api-error';
import { GatewayEventDto } from '../common/event.dto';
import { GatewayClient } from '../common/gateway-client';
import { pgAdapter } from '../common/prisma-adapter';
import { PrismaClient } from './generated/prisma/client';

@Injectable()
export class PortalPrisma extends PrismaClient implements OnModuleDestroy {
  constructor() {
    super({ adapter: pgAdapter() });
  }
  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}

const SESSION_TTL_SECONDS = 8 * 60 * 60;
const ADULT_AGE = 18;

/** The portal's own session token: signed by the portal, carrying what CamDigiKey asserted (nothing of it is stored). */
export interface PortalSessionClaims {
  iss: 'PORTAL';
  aud: 'PORTAL_SESSION';
  /** The account (CamDigiKey subject). */
  sub: string;
  jti: string;
  iat: number;
  exp: number;
  nid: string;
  rootRecordId: string | null;
  nameKh: string;
  nameLatin: string;
  dateOfBirth: string;
}

/** The signed-in person, from the session token. */
export interface SessionUser {
  id: string;
  nid: string | null;
  rootRecordId: string | null;
  nameKh: string;
  nameLatin: string;
  dateOfBirth: string;
}

/**
 * Who decides: the young person from 15, but only once they have signed in to the portal with CamDigiKey (which needs
 * a national ID card). Under 15, or 15+ without a portal account, a parent on the birth record approves.
 */
export function approverRuleFor(age: number, subjectHasAccount: boolean): 'GUARDIAN' | 'SUBJECT' {
  return age >= AGE_OF_SELF_CONSENT && subjectHasAccount ? 'SUBJECT' : 'GUARDIAN';
}

/** Pure approval rule — unit tested. */
export function decideApprover(
  user: { nid: string | null; rootRecordId: string | null },
  subject: { rootRecordId: string; dateOfBirth: string; guardianNids: string[]; hasAccount: boolean },
  today?: string,
): { ok: true; role: ConsentApproverRole } | { ok: false; error: string; message: string } {
  const age = ageInYears(subject.dateOfBirth, today);
  if (approverRuleFor(age, subject.hasAccount) === 'SUBJECT') {
    if (user.rootRecordId === subject.rootRecordId) return { ok: true, role: 'SUBJECT' };
    return {
      ok: false,
      error: ErrorCode.SUBJECT_MUST_APPROVE,
      message: `The subject is ${age} and signs in to the citizen portal themself: only they may approve, not a parent`,
    };
  }
  if (user.nid && subject.guardianNids.includes(user.nid)) return { ok: true, role: 'GUARDIAN' };
  return {
    ok: false,
    error: ErrorCode.NOT_A_GUARDIAN,
    message:
      age < AGE_OF_SELF_CONSENT
        ? `The subject is ${age}: only a parent/guardian listed on the birth record may approve`
        : `The subject is ${age} but has no portal account yet (signing in with CamDigiKey needs a national ID card): only a parent/guardian listed on the birth record may approve`,
  };
}

/**
 * Check a CamDigiKey identity assertion (pure, unit tested): CamDigiKey's signature, not expired, issued by CamDigiKey
 * for the portal, with an ID number. Single use is checked by the caller (each jti is used once).
 */
export function checkIdentityAssertion(
  token: string,
  camdigikeyPublicKey: string,
  nowSec?: number,
): { ok: true; claims: IdentityAssertionClaims } | { ok: false; reason: string } {
  const res = verifyJwt<IdentityAssertionClaims>(token, camdigikeyPublicKey, nowSec);
  if (!res.ok) return { ok: false, reason: res.reason };
  const c = res.claims;
  if (c.iss !== 'CAMDIGIKEY') return { ok: false, reason: 'WRONG_ISSUER' };
  if (c.aud !== 'PORTAL') return { ok: false, reason: 'WRONG_AUDIENCE' };
  if (!c.sub || !c.jti || !/^\d{9}$/.test(c.nid ?? '')) return { ok: false, reason: 'BAD_CLAIMS' };
  return { ok: true, claims: c };
}

/** A consent request as MoI stores it for the portal. */
interface StoredConsent {
  id: string;
  requesterMember: string;
  purpose: string;
  fields: string[];
  subjectRootRecordId: string;
  subjectNameKh: string | null;
  subjectNameLatin: string | null;
  subjectDateOfBirth: string | null;
  subjectNid?: string | null;
  approverRule: string | null;
  guardianNids: string[];
  status: string;
  approverAccountId: string | null;
  approverName: string | null;
  approverRole: string | null;
  decidedAt: string | null;
  createdAt: string;
  consentId: string | null;
}

/** A notification link: a portal page and at most one reference (a notice ref or a request id), never personal data. */
const LINK = /^\/portal(\?(notice|request|confirm|school|idcard|passport|correction)=[A-Za-z0-9-]{1,64})?$/;

/** Flow 2: the school's enrolment form, as MoEYS serves it over CamDX. */
interface SchoolForm {
  id: string;
  school: { id: string; name: string; nameKh: string; level: string; communeCode: string };
  schoolYear: string;
  grades: number[];
  fields: string[];
  extraFields: string[];
  status: string;
}

interface SchoolApplication {
  id: string;
  formId: string;
  school: SchoolForm['school'];
  schoolYear: string;
  rootRecordId: string;
  grade: number;
  status: SchoolApplicationStatus;
  className: string | null;
  refusedReason: string | null;
  createdAt: string;
  decidedAt: string | null;
}

interface SchoolStatus {
  applications: SchoolApplication[];
  places: { rootRecordId: string; schoolId: string; grade: number | null }[];
}

/** An open application or a place at this school (a place counts as accepted). */
function existingAt(schoolId: string, kidc: string, s: SchoolStatus): SchoolApplicationStatus | null {
  if (s.places.some((p) => p.schoolId === schoolId && p.rootRecordId === kidc)) return 'ACCEPTED';
  return s.applications.find((a) => a.school.id === schoolId && a.rootRecordId === kidc)?.status ?? null;
}

/** Flow 3: GDI's application form (offices and the fields it receives) and the status of card applications. */
interface IdApplicationForm {
  offices: { id: string; name: string; nameKh: string; provinceCode: string }[];
  fields: string[];
  minAge: number;
}
interface IdApplicationsStatus {
  applications: {
    id: string;
    rootRecordId: string;
    office: IdApplicationForm['offices'][number] | null;
    origin: string;
    status: IdApplicationStatus;
    nid: string | null;
    issuedAt: string | null;
    createdAt: string;
  }[];
}

/** Flow 4: the passport office's form and the status of a person's applications. */
interface PassportForm {
  offices: { id: string; name: string; nameKh: string }[];
  fields: string[];
  minAge: number;
}
/** Flow 5: a correction request as MoI keeps it (listCorrectionRequests / requestCorrection). */
interface CorrectionRequestView {
  id: string;
  rootRecordId: string;
  correctionType: string;
  changes: Record<string, unknown>;
  reason: string;
  requesterRole: 'GUARDIAN' | 'SUBJECT';
  baseVersion: number;
  changedFields: string[];
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  status: string;
  clerkNote: string | null;
  decidedAt: string | null;
  appliedVersion: number | null;
  createdAt: string;
}

interface CorrectionList {
  records: { kidc: string; version: number; current: Record<string, unknown> }[];
  requests: CorrectionRequestView[];
}

interface CorrectionPreview {
  version: number;
  correctionType: string;
  changedFields: string[];
  before: Record<string, unknown>;
  after: Record<string, unknown>;
}

export interface CorrectionRequestIn {
  kidc: string;
  type: string;
  changes: Record<string, unknown>;
  reason: string;
}

interface PassportStatus {
  id: string;
  rootRecordId: string;
  office: PassportForm['offices'][number] | null;
  origin: string;
  status: PassportApplicationStatus;
  passportNumber: string | null;
  issuedAt: string | null;
  expiresAt: string | null;
  outdatedFields: string[];
  createdAt: string;
}

/**
 * The citizen portal: a CamDX member of its own, and the citizens' front door. People sign in with CamDigiKey
 * (identity only). The portal stores NO personal data: its session token carries what CamDigiKey asserted, its tables
 * hold only the account link (CamDigiKey subject ↔ ID number), session ids, notifications with links and settings.
 * Everything else is read and written at its owner through CamDX: birth requests and consent at MoI, hospital notices
 * at MOH (through MoI), identity at GDI. Requests go out with the ID number CamDigiKey proved, never one from the browser.
 */
@Injectable()
export class PortalService {
  private readonly log = new Logger('Portal');
  private readonly gateway = new GatewayClient(MemberCode.PORTAL);

  constructor(private readonly db: PortalPrisma) {}

  // ── sign-in (Login with CamDigiKey) ──────────────────────────────────────
  private async assertionUnused(jti: string) {
    const [session, used] = await Promise.all([
      this.db.session.findUnique({ where: { assertionJti: jti }, select: { jti: true } }),
      this.db.usedAssertion.findUnique({ where: { jti } }),
    ]);
    return !session && !used;
  }

  /** Open a portal session from a CamDigiKey identity assertion. Only the account link is stored. */
  async openSession(assertion: string) {
    const check = checkIdentityAssertion(assertion, requireEnv('CAMDIGIKEY_PUBLIC_KEY'));
    if (!check.ok) throw apiError(401, ErrorCode.UNAUTHENTICATED, `CamDigiKey identity assertion refused (${check.reason})`);
    const c = check.claims;
    if (!(await this.assertionUnused(c.jti))) throw apiError(401, ErrorCode.UNAUTHENTICATED, 'This CamDigiKey identity assertion was already used: sign in again');
    await this.db.accountLink.upsert({ where: { id: c.sub }, create: { id: c.sub, nid: c.nid }, update: { nid: c.nid, lastSignInAt: new Date() } });
    const now = Math.floor(Date.now() / 1000);
    const claims: PortalSessionClaims = {
      iss: 'PORTAL',
      aud: 'PORTAL_SESSION',
      sub: c.sub,
      jti: randomUUID(),
      iat: now,
      exp: now + SESSION_TTL_SECONDS,
      nid: c.nid,
      rootRecordId: c.rootRecordId,
      nameKh: c.nameKh,
      nameLatin: c.nameLatin,
      dateOfBirth: c.dateOfBirth,
    };
    await this.db.session.create({ data: { jti: claims.jti, accountId: c.sub, assertionJti: c.jti, expiresAt: new Date(claims.exp * 1000) } });
    const token = signJwt(claims, requireEnv('PORTAL_PRIVATE_KEY'));
    return { sessionToken: token, user: this.presentUser(this.userOf(claims)) };
  }

  private userOf(c: PortalSessionClaims): SessionUser {
    return { id: c.sub, nid: c.nid, rootRecordId: c.rootRecordId, nameKh: c.nameKh, nameLatin: c.nameLatin, dateOfBirth: c.dateOfBirth };
  }

  private presentUser(u: SessionUser) {
    const age = ageInYears(u.dateOfBirth);
    return { ...u, age, kind: age >= ADULT_AGE ? 'ADULT' : 'YOUNG_PERSON' };
  }

  private sessionClaims(authorization: string | undefined): PortalSessionClaims | null {
    const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : '';
    if (!token) return null;
    const res = verifyJwt<PortalSessionClaims>(token, requireEnv('PORTAL_PUBLIC_KEY'));
    return res.ok && res.claims.iss === 'PORTAL' && res.claims.aud === 'PORTAL_SESSION' ? res.claims : null;
  }

  async userFromSession(authorization: string | undefined): Promise<SessionUser> {
    const claims = this.sessionClaims(authorization);
    const session = claims ? await this.db.session.findUnique({ where: { jti: claims.jti } }) : null;
    if (!claims || !session || session.expiresAt < new Date()) {
      throw apiError(401, ErrorCode.UNAUTHENTICATED, 'Valid portal session required (sign in with CamDigiKey: POST /portal/sessions)');
    }
    return this.userOf(claims);
  }

  async me(authorization: string | undefined) {
    return this.presentUser(await this.userFromSession(authorization));
  }

  async signOut(authorization: string | undefined) {
    const claims = this.sessionClaims(authorization);
    if (claims) await this.db.session.deleteMany({ where: { jti: claims.jti } });
    return { signedOut: true };
  }

  /** Has this person (by their ID card number) signed in to the portal with CamDigiKey? */
  private async hasAccount(nid: string | null | undefined): Promise<boolean> {
    return !!nid && !!(await this.db.accountLink.findUnique({ where: { nid }, select: { id: true } }));
  }

  // ── consent (captured here, stored by MoI) ───────────────────────────────
  /** Consent records live at MoI: one CamDX service per action, with at most the request id as the path. */
  private async consentStore<T>(
    action: 'store' | 'list' | 'get' | 'decide' | 'revoke' | 'collect',
    opts: { id?: string; body?: unknown; query?: Record<string, string> } = {},
  ): Promise<T> {
    const service = {
      store: ServiceCode.storeConsentRequest,
      list: ServiceCode.listStoredConsents,
      get: ServiceCode.getStoredConsent,
      decide: ServiceCode.decideStoredConsent,
      revoke: ServiceCode.revokeStoredConsent,
      collect: ServiceCode.collectStoredConsent,
    }[action];
    const method = action === 'list' || action === 'get' ? 'GET' : 'POST';
    const res = await this.gateway.call<T>({ method, member: MemberCode.MOI, service, path: opts.id, body: opts.body, query: opts.query });
    return res.body;
  }

  async createRequest(requesterMember: string, input: { purpose: string; fields: string[]; subjectRootRecordId: string }) {
    // Ask the root-record owner who may decide (guardians + age) — through the gateway.
    const g = await this.guardians(input.subjectRootRecordId);
    const approverRule = approverRuleFor(ageInYears(g.dob), await this.hasAccount(g.subjectNid));
    const stored = await this.consentStore<StoredConsent>('store', {
      body: { requesterMember, purpose: input.purpose, fields: input.fields, subjectRootRecordId: input.subjectRootRecordId, approverRule },
    });
    return this.presentRequest(stored);
  }

  private async guardians(rootRecordId: string) {
    const g = await this.gateway.call<GuardiansView>({ method: 'GET', member: MemberCode.MOI, service: ServiceCode.getGuardians, path: rootRecordId });
    return g.body;
  }

  private presentRequest(r: StoredConsent) {
    return {
      id: r.id,
      requesterMember: r.requesterMember,
      purpose: r.purpose,
      fields: r.fields,
      subjectRootRecordId: r.subjectRootRecordId,
      status: r.status,
      approverRole: r.approverRole,
      approverRule: r.approverRule,
      decidedAt: r.decidedAt,
      createdAt: r.createdAt,
    };
  }

  async getRequest(id: string) {
    return this.consentStore<StoredConsent>('get', { id });
  }

  async getRequestPublic(id: string) {
    return this.presentRequest(await this.getRequest(id));
  }

  /** The requesting institution collects its token — once. The person's browser never sees it. */
  async collectToken(id: string, requesterMember: string) {
    return this.consentStore<{ consentId: string; consentToken: string; expiresAt: string }>('collect', { id, body: { requesterMember } });
  }

  async approve(id: string, authorization: string | undefined) {
    const user = await this.userFromSession(authorization);
    const req = await this.getRequest(id);
    if (req.status !== 'PENDING') throw apiError(409, ErrorCode.CONSENT_REQUEST_CLOSED, `Consent request is already ${req.status}`);

    // Re-check at decision time: guardians may have been corrected, and the young person may have signed in since.
    const g = await this.guardians(req.subjectRootRecordId);
    const decision = decideApprover(user, {
      rootRecordId: req.subjectRootRecordId,
      dateOfBirth: g.dob,
      guardianNids: (g.guardians ?? []).map((p) => p.idNumber),
      hasAccount: await this.hasAccount(g.subjectNid),
    });
    if (!decision.ok) throw apiError(403, decision.error, decision.message);

    const now = Math.floor(Date.now() / 1000);
    const consentId = randomUUID();
    const claims: ConsentClaims = {
      iss: 'PORTAL',
      sub: req.subjectRootRecordId,
      aud: req.requesterMember,
      purpose: req.purpose,
      fields: req.fields,
      jti: consentId,
      iat: now,
      exp: now + CONSENT_TTL_SECONDS,
      approver: { userId: user.id, role: decision.role },
    };
    const token = signJwt(claims, requireEnv('PORTAL_PRIVATE_KEY'));
    await this.consentStore('decide', {
      id,
      body: {
        status: 'APPROVED',
        approverAccountId: user.id,
        approverName: user.nameLatin,
        approverRole: decision.role,
        consent: { id: consentId, token, tokenHash: sha256Hex(token), issuedAt: new Date(now * 1000).toISOString(), expiresAt: new Date(claims.exp * 1000).toISOString() },
      },
    });
    await this.publishDecision(req, 'APPROVED');
    return {
      consentId,
      expiresAt: new Date(claims.exp * 1000).toISOString(),
      approverRole: decision.role,
      requesterMember: req.requesterMember,
      purpose: req.purpose,
      fields: req.fields,
      subjectRootRecordId: req.subjectRootRecordId,
    };
  }

  async reject(id: string, authorization: string | undefined) {
    const user = await this.userFromSession(authorization);
    const req = await this.getRequest(id);
    if (req.status !== 'PENDING') throw apiError(409, ErrorCode.CONSENT_REQUEST_CLOSED, `Consent request is already ${req.status}`);
    const allowed = req.guardianNids.includes(user.nid ?? '-') || req.subjectRootRecordId === user.rootRecordId;
    if (!allowed) throw apiError(403, ErrorCode.NOT_A_GUARDIAN, 'Only the family of the subject can deny this request');
    const updated = await this.consentStore<StoredConsent>('decide', {
      id,
      body: { status: 'REJECTED', approverAccountId: user.id, approverName: user.nameLatin },
    });
    await this.publishDecision(req, 'REJECTED');
    return this.presentRequest(updated);
  }

  private async publishDecision(req: StoredConsent, status: 'APPROVED' | 'REJECTED') {
    try {
      await this.gateway.publish(EventType.ConsentDecided, req.subjectRootRecordId, {
        consentRequestId: req.id,
        requesterMember: req.requesterMember,
        status,
      });
    } catch (err) {
      this.log.warn(`consent.decided publish failed: ${String(err)}`);
    }
  }

  /** Who may withdraw an approved consent: whoever approved it, or whoever decides for the person now. */
  private mayWithdraw(user: SessionUser, req: StoredConsent, subjectHasAccount: boolean): boolean {
    if (req.status !== 'APPROVED') return false;
    if (req.approverAccountId === user.id) return true;
    const age = req.subjectDateOfBirth ? ageInYears(req.subjectDateOfBirth) : 0;
    return approverRuleFor(age, subjectHasAccount) === 'SUBJECT' ? req.subjectRootRecordId === user.rootRecordId : req.guardianNids.includes(user.nid ?? '-');
  }

  /**
   * Withdraw an approved consent. CamDX is told first (consent.revoked): it records the withdrawal before answering,
   * so once this returns the gateway refuses the token, even before it expires. The outbox then tells the requester.
   * If CamDX cannot be reached nothing changes, and the family can try again.
   */
  async revoke(id: string, authorization: string | undefined) {
    const user = await this.userFromSession(authorization);
    const req = await this.getRequest(id);
    if (req.status !== 'APPROVED' || !req.consentId) {
      throw apiError(409, ErrorCode.CONSENT_REQUEST_CLOSED, `Only an approved consent can be withdrawn (this one is ${req.status})`);
    }
    if (!this.mayWithdraw(user, req, await this.hasAccount(req.subjectNid))) {
      throw apiError(403, ErrorCode.NOT_A_GUARDIAN, 'Only the person who approved, or who decides for this person now, can withdraw the consent');
    }
    const revokedAt = new Date().toISOString();
    const data: ConsentRevokedData = { consentId: req.consentId, consentRequestId: req.id, requesterMember: req.requesterMember, revokedAt };
    await this.gateway.publish(EventType.ConsentRevoked, req.subjectRootRecordId, data);
    const updated = await this.consentStore<StoredConsent>('revoke', { id, body: { revokedAt } });
    return this.presentRequest(updated);
  }

  /** Family view: every consent request about a subject (tokens are never returned). */
  async list(subject: string) {
    const res = await this.consentStore<{ requests: StoredConsent[] }>('list', { query: { subject } });
    return res.requests.map((r) => ({ ...this.presentRequest(r), approverName: r.approverName }));
  }

  // ── the signed-in person ─────────────────────────────────────────────────
  /** Requests waiting for this person's decision, recent decisions (to withdraw), and births to confirm. */
  async inbox(authorization: string | undefined) {
    const user = await this.userFromSession(authorization);
    const [stored, confirmations] = await Promise.all([
      this.consentStore<{ pending: StoredConsent[]; decided: StoredConsent[] }>('list', {
        query: { ...(user.nid ? { nid: user.nid } : {}), ...(user.rootRecordId ? { rootRecordId: user.rootRecordId } : {}) },
      }),
      user.nid
        ? this.gateway.call<{ confirmations: ConfirmationItem[] }>({ method: 'GET', member: MemberCode.MOI, service: ServiceCode.listConfirmations, query: { nid: user.nid } })
        : null,
    ]);
    // Who decides a request now (the young person may have signed in since it was made).
    const subjectNids = [...new Set([...stored.pending, ...stored.decided].map((r) => r.subjectNid).filter((n): n is string => !!n))];
    const withAccount = new Set(
      subjectNids.length ? (await this.db.accountLink.findMany({ where: { nid: { in: subjectNids } }, select: { nid: true } })).map((a) => a.nid) : [],
    );
    const card = (r: StoredConsent) => {
      const isSubject = r.subjectRootRecordId === user.rootRecordId;
      const age = r.subjectDateOfBirth ? ageInYears(r.subjectDateOfBirth) : null;
      const has = !!r.subjectNid && withAccount.has(r.subjectNid);
      const rule = r.status === 'PENDING' && age !== null ? approverRuleFor(age, has) : r.approverRule;
      const canApprove = r.status === 'PENDING' && (rule === 'SUBJECT' ? isSubject : r.guardianNids.includes(user.nid ?? '-'));
      return {
        ...this.presentRequest(r),
        approverRule: rule,
        subject: { rootRecordId: r.subjectRootRecordId, nameKh: r.subjectNameKh, nameLatin: r.subjectNameLatin, age, isMe: isSubject },
        canApprove,
        canRevoke: this.mayWithdraw(user, r, has),
        blockedReason: r.status === 'PENDING' && !canApprove ? (rule === 'SUBJECT' ? 'ONLY_SUBJECT' : 'NOT_A_GUARDIAN') : null,
        validForMinutes: CONSENT_TTL_SECONDS / 60,
      };
    };
    return {
      consents: stored.pending.map(card),
      recentDecisions: stored.decided.map(card),
      registrations: (confirmations?.body.confirmations ?? []).map((c) => ({
        registrationId: c.registrationId,
        status: c.status,
        child: { nameKh: c.childNameKh, nameEn: c.childNameEn, gender: c.gender, dob: c.dob },
        placeOfBirth: c.placeOfBirth,
        confirmerRole: c.confirmerRole,
        kidc: c.kidc,
        createdAt: c.createdAt,
      })),
    };
  }

  // ── Flow 2: enrolling at school from the school's QR form ────────────────
  /** The school's form, fetched from MoEYS over CamDX: it is the school's own, so the portal can show "verified school". */
  private async schoolForm(formId: string) {
    const res = await this.gateway.call<SchoolForm>({ method: 'GET', member: MemberCode.MOEYS, service: ServiceCode.getEnrollmentForm, path: formId });
    return res.body;
  }

  /** These children's applications and places at every school (the parent's own children only: they came from MoI). */
  private async schoolStatus(kidcs: string[]): Promise<SchoolStatus> {
    if (!kidcs.length) return { applications: [], places: [] };
    const res = await this.gateway.call<SchoolStatus>({ method: 'GET', member: MemberCode.MOEYS, service: ServiceCode.listEnrollmentApplications, query: { kidcs: kidcs.join(',') } });
    return res.body;
  }

  /**
   * The form behind a school's QR, with the signed-in parent's children: each one filled from the birth record (MoI),
   * and whether it may be picked. Nothing is stored: it is pulled again for each view.
   */
  async schoolEnrolment(formId: string, authorization: string | undefined) {
    const user = await this.userFromSession(authorization);
    const form = await this.schoolForm(formId);
    const children = await this.childrenOf(user);
    const status = await this.schoolStatus(children.map((c) => c.kidc));
    const rows = await Promise.all(
      children.map(async (c) => {
        const age = ageInYears(c.dob);
        const existing = existingAt(form.school.id, c.kidc, status);
        const eligibility = enrolmentEligibility({ age, grades: form.grades, existing, subjectMustApprove: await this.subjectMustApprove(user, c.kidc) });
        return { ...c, age, existing, eligibility };
      }),
    );
    return { form, children: rows };
  }

  /** Only the young person decides from 15, once they have a portal account (the same rule as any consent). */
  private async subjectMustApprove(user: SessionUser, kidc: string): Promise<boolean> {
    const g = await this.guardians(kidc);
    const decision = decideApprover(user, { rootRecordId: kidc, dateOfBirth: g.dob, guardianNids: (g.guardians ?? []).map((p) => p.idNumber), hasAccount: await this.hasAccount(g.subjectNid) });
    return !decision.ok && decision.error === ErrorCode.SUBJECT_MUST_APPROVE;
  }

  private async childrenOf(user: SessionUser): Promise<FamilyChild[]> {
    if (!user.nid) return [];
    const res = await this.gateway.call<{ children: FamilyChild[] }>({ method: 'GET', member: MemberCode.MOI, service: ServiceCode.getChildren, path: user.nid });
    return res.body.children;
  }

  /**
   * The parent confirms (one tap: that is the consent). For each child the portal creates a consent request for the school
   * (requester MOEYS, purpose SCHOOL_ENROLLMENT, the form's fields) and sends the application to MoEYS; then it approves
   * each consent, and the school collects the token and pulls the record from MoI itself. The record never passes
   * through the portal, and the portal keeps nothing of it (the contact phone goes straight to the school).
   */
  async applyToSchool(formId: string, input: { children: { kidc: string; grade: number }[]; contactPhone?: string }, authorization: string | undefined) {
    const user = await this.userFromSession(authorization);
    const { form, children } = await this.schoolEnrolment(formId, authorization);
    const mine = new Map(children.map((c) => [c.kidc, c]));
    const picked = input.children.map((p) => ({ ...p, child: mine.get(p.kidc) }));
    const notMine = picked.filter((p) => !p.child).map((p) => p.kidc);
    if (notMine.length) throw apiError(403, ErrorCode.NOT_A_GUARDIAN, 'You can only apply for your own children (a parent on their birth record)', { rootRecordIds: notMine });
    const blocked = picked.filter((p) => !p.child!.eligibility.selectable);
    if (blocked.length) {
      const reason = blocked[0]!.child!.eligibility.reason;
      throw apiError(reason === 'SUBJECT_MUST_APPROVE' ? 403 : 409, reason ?? 'NOT_SELECTABLE', reason === 'SUBJECT_MUST_APPROVE' ? 'From 15, with a portal account, the young person applies themself' : 'Already applied or enrolled at this school', {
        rootRecordIds: blocked.map((p) => p.kidc),
      });
    }
    const badGrade = picked.find((p) => !form.grades.includes(p.grade));
    if (badGrade) throw apiError(422, 'GRADE_NOT_OFFERED', `Grade ${badGrade.grade} is not on this form`, { grades: form.grades });

    const requests: { kidc: string; grade: number; consentRequestId: string }[] = [];
    for (const p of picked) {
      const r = await this.createRequest(MemberCode.MOEYS, { purpose: CONSENT_PURPOSE[MemberCode.MOEYS]!, fields: form.fields, subjectRootRecordId: p.kidc });
      requests.push({ kidc: p.kidc, grade: p.grade, consentRequestId: r.id });
    }
    let sent: SchoolStatus;
    try {
      const res = await this.gateway.call<SchoolStatus>({
        method: 'POST',
        member: MemberCode.MOEYS,
        service: ServiceCode.submitEnrollmentApplication,
        body: { formId, contactPhone: input.contactPhone, children: requests.map((r) => ({ rootRecordId: r.kidc, grade: r.grade, consentRequestId: r.consentRequestId })) },
      });
      sent = res.body;
    } catch (err) {
      // The school did not take it: close the consent requests so nothing stays pending.
      for (const r of requests) await this.consentStore('decide', { id: r.consentRequestId, body: { status: 'REJECTED', approverAccountId: user.id, approverName: user.nameLatin } }).catch(() => undefined);
      throw err;
    }
    // The consent: the school is told (consent.decided) and pulls each record from MoI with its token.
    for (const r of requests) await this.approve(r.consentRequestId, authorization);
    return { applications: sent.applications };
  }

  /** "My school applications": every application of the parent's children, with the school's answer (from MoEYS). */
  async schoolApplications(authorization: string | undefined) {
    const user = await this.userFromSession(authorization);
    const children = await this.childrenOf(user);
    const status = await this.schoolStatus(children.map((c) => c.kidc));
    const byKidc = new Map(children.map((c) => [c.kidc, c]));
    return {
      applications: status.applications.map((a) => {
        const c = byKidc.get(a.rootRecordId);
        return { ...a, child: c ? { lastNameKh: c.lastNameKh, firstNameKh: c.firstNameKh, lastNameEn: c.lastNameEn, firstNameEn: c.firstNameEn } : null };
      }),
    };
  }

  // ── Flow 3: a first national ID card, applied for in the portal ──────────
  private async idCardStatus(kidcs: string[]): Promise<IdApplicationsStatus> {
    if (!kidcs.length) return { applications: [] };
    const res = await this.gateway.call<IdApplicationsStatus>({ method: 'GET', member: MemberCode.GDI, service: ServiceCode.listIdApplications, query: { kidcs: kidcs.join(',') } });
    return res.body;
  }

  /**
   * "National ID card": the ID offices, the signed-in parent's children (from MoI) with whether a card can be applied
   * for now (from 15, once), and their applications at GDI. Pulled for each view; the portal stores none of it.
   */
  async idCards(authorization: string | undefined) {
    const user = await this.userFromSession(authorization);
    const form = (await this.gateway.call<IdApplicationForm>({ method: 'GET', member: MemberCode.GDI, service: ServiceCode.getIdApplicationForm })).body;
    const children = await this.childrenOf(user);
    const status = await this.idCardStatus(children.map((c) => c.kidc));
    const rows = await Promise.all(
      children.map(async (c) => {
        const age = ageInYears(c.dob);
        const latest = status.applications.find((a) => a.rootRecordId === c.kidc) ?? null;
        let existing: IdApplicationStatus | null = latest?.status ?? null;
        let subjectMustApprove = false;
        if (age >= ID_CARD_MIN_AGE) {
          // The register says whether the person already holds a card (issued at any office, or before the portal).
          const g = await this.guardians(c.kidc);
          if (g.subjectNid) existing = 'ISSUED';
          subjectMustApprove = await this.subjectMustApprove(user, c.kidc);
        }
        const eligibility = idCardEligibility({ age, existing, subjectMustApprove });
        return { ...c, age, eligibility };
      }),
    );
    const names = new Map(children.map((c) => [c.kidc, c]));
    return {
      form,
      children: rows,
      applications: status.applications.map((a) => {
        const c = names.get(a.rootRecordId);
        return { ...a, child: c ? { lastNameKh: c.lastNameKh, firstNameKh: c.firstNameKh, lastNameEn: c.lastNameEn, firstNameEn: c.firstNameEn } : null };
      }),
    };
  }

  /**
   * The parent confirms (one tap: the consent, requester GDI, purpose NATIONAL_ID_APPLICATION, GDI's fields) and the
   * application goes to GDI with the chosen office and the current address the parent typed. GDI pulls the record from
   * MoI itself; the teen then goes to the office for the photo and fingerprints.
   */
  async applyForIdCard(input: { kidc: string; officeId: string; residenceVillageCode: string }, authorization: string | undefined) {
    const user = await this.userFromSession(authorization);
    const { form, children } = await this.idCards(authorization);
    const child = children.find((c) => c.kidc === input.kidc);
    if (!child) throw apiError(403, ErrorCode.NOT_A_GUARDIAN, 'You can only apply for your own children (a parent on their birth record)');
    if (!child.eligibility.selectable) {
      const reason = child.eligibility.reason!;
      throw apiError(reason === 'SUBJECT_MUST_APPROVE' ? 403 : reason === 'TOO_YOUNG' ? 422 : 409, reason, {
        TOO_YOUNG: `A first national ID card is issued from ${ID_CARD_MIN_AGE}`,
        ALREADY_APPLIED: 'A card application is already open',
        HAS_CARD: 'This child already has a national ID card',
        SUBJECT_MUST_APPROVE: 'From 15, with a portal account, the young person applies themself',
      }[reason]);
    }
    if (!form.offices.some((o) => o.id === input.officeId)) throw apiError(422, 'UNKNOWN_OFFICE', `No ID office ${input.officeId}`);
    const consent = await this.createRequest(MemberCode.GDI, { purpose: CONSENT_PURPOSE[MemberCode.GDI]!, fields: form.fields, subjectRootRecordId: input.kidc });
    let sent: IdApplicationsStatus['applications'][number];
    try {
      sent = (
        await this.gateway.call<IdApplicationsStatus['applications'][number]>({
          method: 'POST',
          member: MemberCode.GDI,
          service: ServiceCode.submitIdApplication,
          body: { rootRecordId: input.kidc, officeId: input.officeId, residenceVillageCode: input.residenceVillageCode, consentRequestId: consent.id },
        })
      ).body;
    } catch (err) {
      await this.consentStore('decide', { id: consent.id, body: { status: 'REJECTED', approverAccountId: user.id, approverName: user.nameLatin } }).catch(() => undefined);
      throw err;
    }
    await this.approve(consent.id, authorization);
    return sent;
  }

  // ── Flow 4: a passport, applied for by the adult themself ────────────────
  /**
   * "Passport": the passport offices, the signed-in person's own details (their ID card, from the register at MoI),
   * whether they may apply now (18+, a birth record, once) and their applications. Pulled for each view, never stored.
   */
  async passport(authorization: string | undefined) {
    const user = await this.userFromSession(authorization);
    const form = (await this.gateway.call<PassportForm>({ method: 'GET', member: MemberCode.PASSPORT, service: ServiceCode.getPassportApplicationForm })).body;
    const applications = user.rootRecordId
      ? (await this.gateway.call<{ applications: PassportStatus[] }>({ method: 'GET', member: MemberCode.PASSPORT, service: ServiceCode.listPassportApplications, query: { kidc: user.rootRecordId } })).body.applications
      : [];
    const age = ageInYears(user.dateOfBirth);
    const eligibility = passportEligibility({ age, hasBirthRecord: !!user.rootRecordId, existing: applications[0]?.status ?? null });
    let card: NationalIdCard | null = null;
    if (user.nid) {
      try {
        card = (await this.gateway.call<NationalIdCard>({ method: 'GET', member: MemberCode.MOI, service: ServiceCode.getIdCard, path: user.nid })).body;
      } catch {
        card = null;
      }
    }
    return { form, me: { nid: user.nid, rootRecordId: user.rootRecordId, age, card }, eligibility, applications };
  }

  /**
   * The adult confirms (one tap: the consent, requester PASSPORT, purpose PASSPORT_APPLICATION; they decide for
   * themself) and the application goes to the passport office with their own ID number, verified by CamDigiKey at
   * sign-in. The office pulls the record from MoI itself.
   */
  async applyForPassport(input: { officeId: string }, authorization: string | undefined) {
    const user = await this.userFromSession(authorization);
    const { form, eligibility } = await this.passport(authorization);
    if (!eligibility.selectable) {
      const reason = eligibility.reason!;
      throw apiError(reason === 'ALREADY_APPLIED' || reason === 'HAS_PASSPORT' ? 409 : 422, reason, {
        TOO_YOUNG: `Passports are for adults (${PASSPORT_MIN_AGE}+) in this version`,
        NO_BIRTH_RECORD: 'No digital birth record yet: register the paper certificate at the commune first',
        ALREADY_APPLIED: 'A passport application is already open',
        HAS_PASSPORT: 'A passport was already issued (renewal is a future plan)',
      }[reason]);
    }
    if (!form.offices.some((o) => o.id === input.officeId)) throw apiError(422, 'UNKNOWN_OFFICE', `No passport office ${input.officeId}`);
    const kidc = user.rootRecordId!;
    const consent = await this.createRequest(MemberCode.PASSPORT, { purpose: CONSENT_PURPOSE[MemberCode.PASSPORT]!, fields: form.fields, subjectRootRecordId: kidc });
    let sent: PassportStatus;
    try {
      sent = (
        await this.gateway.call<PassportStatus>({
          method: 'POST',
          member: MemberCode.PASSPORT,
          service: ServiceCode.submitPassportApplication,
          body: { rootRecordId: kidc, nidNumber: user.nid, officeId: input.officeId, consentRequestId: consent.id },
        })
      ).body;
    } catch (err) {
      await this.consentStore('decide', { id: consent.id, body: { status: 'REJECTED', approverAccountId: user.id, approverName: user.nameLatin } }).catch(() => undefined);
      throw err;
    }
    await this.approve(consent.id, authorization);
    return sent;
  }

  // ── Flow 5: a correction requested in the portal ─────────────────────────
  /**
   * "Fix a mistake on a birth record": the signed-in person's own record and their children's, with the details a
   * family may ask to correct (from MoI), whether this person decides for each one (the consent rule: a parent for a
   * child, the person themself from 15 with an account), and the requests with the commune's answers. Pulled for each
   * view; the portal stores none of it.
   */
  async corrections(authorization: string | undefined) {
    const user = await this.userFromSession(authorization);
    const children = await this.childrenOf(user);
    const kidcs = [...new Set([...(user.rootRecordId ? [user.rootRecordId] : []), ...children.map((c) => c.kidc)])];
    const list: CorrectionList = kidcs.length ? await this.moi<CorrectionList>('GET', ServiceCode.listCorrectionRequests, { query: { kidcs: kidcs.join(',') } }) : { records: [], requests: [] };
    const open = new Set(list.requests.filter((r) => isOpenCorrectionRequest(r.status)).map((r) => r.rootRecordId));
    const people = await Promise.all(
      list.records.map(async (r) => {
        const g = await this.guardians(r.kidc);
        const decision = decideApprover(user, { rootRecordId: r.kidc, dateOfBirth: g.dob, guardianNids: (g.guardians ?? []).map((p) => p.idNumber), hasAccount: await this.hasAccount(g.subjectNid) });
        return {
          kidc: r.kidc,
          self: r.kidc === user.rootRecordId,
          age: ageInYears(g.dob),
          version: r.version,
          current: r.current,
          role: decision.ok ? decision.role : null,
          eligibility: correctionRequestEligibility({ refusal: decision.ok ? null : decision.error, open: open.has(r.kidc) }),
        };
      }),
    );
    return { types: [...PORTAL_CORRECTION_TYPES], people, requests: list.requests };
  }

  /** Who asks, from the session (their ID number, verified by CamDigiKey), and in which role: never from the browser. */
  private async correctionBody(input: CorrectionRequestIn, authorization: string | undefined) {
    const user = await this.userFromSession(authorization);
    if (!user.nid) throw apiError(403, ErrorCode.NOT_A_PARENT, 'Only a person with a national ID number can ask for a correction');
    const { people } = await this.corrections(authorization);
    const person = people.find((p) => p.kidc === input.kidc);
    if (!person) throw apiError(403, ErrorCode.NOT_A_GUARDIAN, 'You can only ask for a correction of your own birth record or your children’s');
    if (!person.eligibility.selectable) {
      const reason = person.eligibility.reason!;
      throw apiError(reason === 'ALREADY_REQUESTED' ? 409 : 403, reason, {
        SUBJECT_MUST_APPROVE: 'From 15, with a portal account, the young person asks themself',
        NOT_A_GUARDIAN: 'Only a parent on the birth record may ask',
        ALREADY_REQUESTED: 'A correction of this record is already waiting for the commune',
      }[reason]);
    }
    if (!isPortalCorrectionType(input.type)) {
      throw apiError(422, 'NOT_IN_PORTAL', 'Only the spelling of the name, the date of birth and the place of birth can be asked for in the portal; other corrections are made at the commune office');
    }
    return { rootRecordId: input.kidc, type: input.type, changes: input.changes, reason: input.reason, requesterNid: user.nid, requesterRole: person.role! };
  }

  /** Check it first with MoI (old → new, with the commune's rules); the family sees only the fields it changes. */
  async previewCorrection(input: CorrectionRequestIn, authorization: string | undefined): Promise<CorrectionPreview> {
    const r = await this.moi<CorrectionPreview>('POST', ServiceCode.previewCorrectionRequest, { body: await this.correctionBody(input, authorization) });
    return { version: r.version, correctionType: r.correctionType, changedFields: r.changedFields, before: r.before, after: r.after };
  }

  /** Send it to the commune: MoI keeps it and a clerk decides; the family is told the answer (notifyCitizen). */
  async requestCorrection(input: CorrectionRequestIn, authorization: string | undefined) {
    return this.moi<CorrectionRequestView>('POST', ServiceCode.requestCorrection, { body: await this.correctionBody(input, authorization) });
  }

  /** "My family": a parent's children come from MOI (getChildren via CamDX); a young person sees themself. */
  async family(authorization: string | undefined) {
    const user = await this.userFromSession(authorization);
    const self = user.rootRecordId ? { rootRecordId: user.rootRecordId, nameKh: user.nameKh, nameLatin: user.nameLatin, dateOfBirth: user.dateOfBirth } : null;
    if (!user.nid) return { self, children: [] };
    const res = await this.gateway.call<{ children: FamilyChild[] }>({ method: 'GET', member: MemberCode.MOI, service: ServiceCode.getChildren, path: user.nid });
    return { self, children: res.body.children };
  }

  /**
   * A parent (or the person themself, 15+) confirms a paper-certificate or declaration registration; MOI checks who may
   * confirm and assigns the KIDC and the QR.
   */
  async confirmRegistration(registrationId: string, authorization: string | undefined) {
    const user = await this.userFromSession(authorization);
    if (!user.nid) throw apiError(403, ErrorCode.NOT_A_PARENT, 'Only a person with a national ID number can confirm a birth registration');
    const res = await this.gateway.call<{ kidc: string; qrToken: string; registeredAt: string; familyBook: unknown }>({
      method: 'POST',
      member: MemberCode.MOI,
      service: ServiceCode.confirmRegistration,
      path: registrationId,
      body: { confirmedByNid: user.nid },
    });
    return { registrationId, kidc: res.body.kidc, qrToken: res.body.qrToken, registeredAt: res.body.registeredAt, familyBook: res.body.familyBook };
  }

  // ── request a birth certificate (confirmed Flow 1) ───────────────────────
  /** The ID number sent to MoI is the signed-in person's own (CamDigiKey proved it), never one from the browser. */
  private async requesterNid(authorization: string | undefined) {
    const user = await this.userFromSession(authorization);
    if (!user.nid) throw apiError(403, ErrorCode.NOT_A_PARENT, 'Only a person with a national ID number can ask for a birth certificate');
    return { user, nid: user.nid };
  }

  private moi<T>(method: 'GET' | 'POST' | 'PATCH', service: string, opts: { path?: string; body?: unknown; query?: Record<string, string> }) {
    return this.gateway.call<T>({ method, member: MemberCode.MOI, service, ...opts }).then((r) => r.body);
  }

  async startBirthRequest(input: { noticeRef?: string; match?: { motherNid: string; birthDate: string; hospitalId: string } }, authorization: string | undefined) {
    const { nid } = await this.requesterNid(authorization);
    return this.moi('POST', ServiceCode.startBirthRequest, { body: { ...input, requesterNid: nid } });
  }

  async birthRequests(authorization: string | undefined) {
    const { nid } = await this.requesterNid(authorization);
    return this.moi('GET', ServiceCode.listBirthRequests, { query: { requesterNid: nid } });
  }

  async birthRequest(id: string, authorization: string | undefined) {
    const { nid } = await this.requesterNid(authorization);
    return this.moi<{ noticeRef: string }>('GET', ServiceCode.getBirthRequest, { path: id, query: { requesterNid: nid } });
  }

  async updateBirthRequest(id: string, patch: Record<string, unknown>, authorization: string | undefined) {
    const { nid } = await this.requesterNid(authorization);
    return this.moi('PATCH', ServiceCode.updateBirthRequest, { path: id, body: { ...patch, requesterNid: nid } });
  }

  /** រាយការណ៍កំហុស: the parent cannot change hospital data; MOH receives a correction request. */
  async reportMistake(id: string, input: { field: string; note: string }, authorization: string | undefined) {
    const { nid } = await this.requesterNid(authorization);
    const req = await this.moi<{ noticeRef: string }>('GET', ServiceCode.getBirthRequest, { path: id, query: { requesterNid: nid } });
    const res = await this.gateway.call({ method: 'POST', member: MemberCode.MOH, service: ServiceCode.reportBirthNoticeMistake, path: req.noticeRef, body: { ...input, requesterNid: nid } });
    return res.body;
  }

  /**
   * Confirm with CamDigiKey: a fresh identity assertion from CamDigiKey for the same person (signed for the portal,
   * unused). Its id goes to MoI as the confirmation reference.
   */
  private async confirmation(assertion: string, user: SessionUser) {
    const check = checkIdentityAssertion(assertion, requireEnv('CAMDIGIKEY_PUBLIC_KEY'));
    if (!check.ok) throw apiError(401, ErrorCode.UNAUTHENTICATED, `CamDigiKey confirmation refused (${check.reason})`);
    if (check.claims.sub !== user.id || check.claims.nid !== user.nid) throw apiError(403, 'NOT_THE_SIGNED_IN_PERSON', 'Confirm with your own CamDigiKey');
    if (!(await this.assertionUnused(check.claims.jti))) throw apiError(409, 'CONFIRMATION_ALREADY_USED', 'This CamDigiKey confirmation was already used: confirm again');
    await this.db.usedAssertion.create({ data: { jti: check.claims.jti } });
    return { method: 'CAMDIGIKEY' as const, ref: check.claims.jti };
  }

  async submitBirthRequest(id: string, assertion: string, authorization: string | undefined) {
    const { user, nid } = await this.requesterNid(authorization);
    const confirmation = await this.confirmation(assertion, user);
    return this.moi('POST', ServiceCode.submitBirthRequest, { path: id, body: { requesterNid: nid, confirmation } });
  }

  async reconfirmBirthRequest(id: string, assertion: string, authorization: string | undefined) {
    const { user, nid } = await this.requesterNid(authorization);
    const confirmation = await this.confirmation(assertion, user);
    return this.moi('POST', ServiceCode.reconfirmBirthRequest, { path: id, body: { requesterNid: nid, confirmation } });
  }

  // ── own records ──────────────────────────────────────────────────────────
  /** The signed-in person's own card, from the national ID register (getIdCard via CamDX). */
  async idCard(authorization: string | undefined): Promise<{ card: NationalIdCard | null }> {
    const user = await this.userFromSession(authorization);
    if (!user.nid) return { card: null };
    const res = await this.gateway.raw({ method: 'GET', member: MemberCode.MOI, service: ServiceCode.getIdCard, path: user.nid });
    if (res.status === 404) return { card: null };
    if (res.status >= 400) throw new HttpException(res.body as object, res.status);
    return { card: res.body as NationalIdCard };
  }

  /** The family book the signed-in person keeps, from the commune police (family-book-get via CamDX). */
  async familyBook(authorization: string | undefined): Promise<{ book: unknown }> {
    const user = await this.userFromSession(authorization);
    // Family book: a prototype outside the MVP. Off, there is no book to read and no call to the commune police.
    if (!user.nid || !familyBookEnabled()) return { book: null };
    const res = await this.gateway.raw({ method: 'GET', member: MemberCode.COMMUNE_POLICE, service: ServiceCode.familyBookGet, path: user.nid });
    if (res.status === 404) return { book: null };
    if (res.status >= 400) throw new HttpException(res.body as object, res.status);
    return { book: res.body };
  }

  // ── notifications (a kind and a link only) ───────────────────────────────
  /** MOH or MoI asks the portal to notify these people; only those with an account get it. */
  /**
   * Notify people who have an account: by ID number (MOH, MOI), or by the child concerned (MoEYS knows the child's KIDC,
   * never the parents' ID numbers): then the child's parents, and the child from 15, as on the birth record at MoI.
   */
  async notify(input: { nids?: string[]; subjects?: string[]; kind: string; link: string }) {
    if (!NOTIFICATION_KINDS.includes(input.kind as NotificationKind)) throw apiError(400, ErrorCode.VALIDATION_FAILED, `Unknown notification kind ${input.kind}`);
    if (!LINK.test(input.link)) throw apiError(400, ErrorCode.VALIDATION_FAILED, 'A notification link is a portal page with at most one reference, never personal data');
    const nids = new Set(input.nids ?? []);
    for (const kidc of input.subjects ?? []) {
      const g = await this.guardians(kidc);
      // Whoever decides for the person (the consent rule): the parents for a child, the person themself from 15 once
      // they have a portal account. An adult's passport is never told to their parents.
      if (approverRuleFor(ageInYears(g.dob), await this.hasAccount(g.subjectNid)) === 'SUBJECT' && g.subjectNid) nids.add(g.subjectNid);
      else for (const p of g.guardians ?? []) nids.add(p.idNumber);
    }
    const accounts = await this.db.accountLink.findMany({ where: { nid: { in: [...nids] } }, select: { id: true } });
    if (accounts.length) await this.db.notification.createMany({ data: accounts.map((a) => ({ accountId: a.id, kind: input.kind, link: input.link })) });
    return { delivered: accounts.length };
  }

  async notifications(authorization: string | undefined) {
    const user = await this.userFromSession(authorization);
    const rows = await this.db.notification.findMany({ where: { accountId: user.id }, orderBy: { createdAt: 'desc' }, take: 30 });
    return { notifications: rows.map((n) => ({ id: n.id, kind: n.kind, link: n.link, createdAt: n.createdAt.toISOString(), read: !!n.readAt })) };
  }

  async readNotification(id: string, authorization: string | undefined) {
    const user = await this.userFromSession(authorization);
    await this.db.notification.updateMany({ where: { id, accountId: user.id, readAt: null }, data: { readAt: new Date() } });
    return this.notifications(authorization);
  }

  // ── events from CamDX ────────────────────────────────────────────────────
  /** registration.awaiting_parent → a notification (kind + link) for each confirmer who has an account. */
  async onEvent(ev: GatewayEventDto) {
    if (ev.eventType !== EventType.RegistrationAwaitingParent) return { ignored: true };
    const d = ev.data as unknown as RegistrationAwaitingParentData;
    const res = await this.notify({ nids: d.parentIdNumbers, kind: 'REGISTRATION_TO_CONFIRM', link: `/portal?confirm=${d.registrationId}` });
    return { stored: true, delivered: res.delivered };
  }
}

export interface FamilyChild {
  kidc: string;
  lastNameKh: string;
  firstNameKh: string;
  lastNameEn: string;
  firstNameEn: string;
  gender: string;
  dob: string;
  lunarDob: string | null;
  relationship: string;
  registeredAt: string;
  qrToken: string;
  /** The parents' names as on the child's record (names only): what a school will receive. */
  mother: ParentNames | null;
  father: ParentNames | null;
}

interface ParentNames {
  lastNameKh: string;
  firstNameKh: string;
  lastNameEn: string;
  firstNameEn: string;
}

interface ConfirmationItem {
  registrationId: string;
  status: string;
  childNameKh: string;
  childNameEn: string;
  gender: string;
  dob: string;
  placeOfBirth: string | null;
  confirmerRole: string;
  kidc: string | null;
  createdAt: string;
}
