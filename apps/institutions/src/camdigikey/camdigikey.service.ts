import { HttpException, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import {
  AGE_OF_SELF_CONSENT,
  CONSENT_TTL_SECONDS,
  ConsentApproverRole,
  ConsentClaims,
  ConsentRevokedData,
  ErrorCode,
  EventType,
  GuardiansView,
  KycRequest,
  MemberCode,
  NationalIdCard,
  NationalIdIssuedData,
  RegistrationAwaitingParentData,
  ServiceCode,
  ageInYears,
  dateOnly,
  familyBookEnabled,
  fullNameEn,
  fullNameKh,
  kycIncorrectFields,
  parseDateOnly,
  randomToken,
  requireEnv,
  sha256Hex,
  signJwt,
} from '@rr/shared';
import { randomUUID } from 'node:crypto';
import { apiError } from '../common/api-error';
import { GatewayEventDto } from '../common/event.dto';
import { GatewayClient } from '../common/gateway-client';
import { pgAdapter } from '../common/prisma-adapter';
import { ConsentRequest, PrismaClient, User } from './generated/prisma/client';

@Injectable()
export class CamdigikeyPrisma extends PrismaClient implements OnModuleDestroy {
  constructor() {
    super({ adapter: pgAdapter() });
  }
  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}

const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const ADULT_AGE = 18;

/**
 * Who decides: the young person from 15, but only once they have their own CamDigiKey account (which needs a national
 * ID card). Under 15, or 15+ without an account, a parent on the birth record approves.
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
      message: `The subject is ${age} and has their own CamDigiKey account: only they may approve, not a parent`,
    };
  }
  if (user.nid && subject.guardianNids.includes(user.nid)) return { ok: true, role: 'GUARDIAN' };
  return {
    ok: false,
    error: ErrorCode.NOT_A_GUARDIAN,
    message:
      age < AGE_OF_SELF_CONSENT
        ? `The subject is ${age}: only a parent/guardian listed on the birth record may approve`
        : `The subject is ${age} but has no CamDigiKey account yet (no national ID card): only a parent/guardian listed on the birth record may approve`,
  };
}

@Injectable()
export class CamdigikeyService {
  private readonly log = new Logger('CamDigiKey');
  private readonly gateway = new GatewayClient(MemberCode.CAMDIGIKEY);

  constructor(private readonly db: CamdigikeyPrisma) {}

  // ── accounts ────────────────────────────────────────────────────────────
  /** Mock login (no real authentication): identify by national ID number (every account has one) or demo user id. */
  async login(input: { nid?: string; userId?: string }) {
    if (!input.nid && !input.userId) throw apiError(400, ErrorCode.VALIDATION_FAILED, 'nid or userId is required');
    const user = await this.db.user.findFirst({ where: input.userId ? { id: input.userId } : { nid: input.nid } });
    if (!user) throw apiError(401, ErrorCode.UNAUTHENTICATED, 'No CamDigiKey account for that identity (an account is opened with a national ID card)');
    return this.openSession(user);
  }

  /** A new CamDigiKey session for this holder (login, registration, or Login with CamDigiKey on a website). */
  async openSession(user: User) {
    const token = `cdk_${randomToken(24)}`;
    await this.db.session.create({ data: { token, userId: user.id, expiresAt: new Date(Date.now() + SESSION_TTL_MS) } });
    return { sessionToken: token, user: this.presentUser(user) };
  }

  /**
   * Open an account with a national ID card, like the real CamDigiKey app: the card details are checked against the
   * ID card table (the same check as KYC info-face-v2.1; the face match itself is not modelled). Names and date of
   * birth on the account come from the table, not from what was typed. A young person's account is linked to their
   * root record, so from then on they approve requests about themself.
   */
  async register(card: KycRequest) {
    if (await this.db.user.findUnique({ where: { nid: card.idNumber } })) {
      throw apiError(409, ErrorCode.ALREADY_EXISTS, 'This national ID card already has a CamDigiKey account');
    }
    const who = await this.db.kycIdentity.findUnique({ where: { idNumber: card.idNumber } });
    if (!who) throw apiError(422, ErrorCode.IDENTITY_NOT_VERIFIED, 'This ID number is not in the national ID card table', { incorrectFields: ['idNumber'] });
    const incorrectFields = kycIncorrectFields(card, who);
    if (incorrectFields.length) throw apiError(422, ErrorCode.IDENTITY_NOT_VERIFIED, 'The details do not match the ID card', { incorrectFields });
    const user = await this.db.user.create({
      data: {
        id: `U-${who.idNumber}`,
        nid: who.idNumber,
        rootRecordId: who.rootRecordId,
        nameKh: `${who.lastNameKh} ${who.firstNameKh}`,
        nameLatin: `${who.lastNameEn} ${who.firstNameEn}`,
        dateOfBirth: parseDateOnly(who.dob),
      },
    });
    return this.openSession(user);
  }

  /** Does the subject have their own CamDigiKey account (i.e. an ID card and a registration)? */
  private async subjectHasAccount(rootRecordId: string): Promise<boolean> {
    return !!(await this.db.user.findUnique({ where: { rootRecordId }, select: { id: true } }));
  }

  /** Seeded accounts for the demo login picker. */
  async demoUsers() {
    const users = await this.db.user.findMany({ orderBy: { id: 'asc' } });
    return users.map((u) => this.presentUser(u));
  }

  private presentUser(u: User) {
    const age = ageInYears(dateOnly(u.dateOfBirth));
    return {
      id: u.id,
      nid: u.nid,
      rootRecordId: u.rootRecordId,
      nameKh: u.nameKh,
      nameLatin: u.nameLatin,
      dateOfBirth: dateOnly(u.dateOfBirth),
      age,
      // By age: a 15-year-old keeps their place among young people after their first ID card.
      kind: age >= ADULT_AGE ? 'ADULT' : 'YOUNG_PERSON',
    };
  }

  async userFromSession(authorization: string | undefined): Promise<User> {
    const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : '';
    const session = token ? await this.db.session.findUnique({ where: { token }, include: { user: true } }) : null;
    if (!session || session.expiresAt < new Date()) throw apiError(401, ErrorCode.UNAUTHENTICATED, 'Valid CamDigiKey session required (POST /camdigikey/login)');
    return session.user;
  }

  async me(authorization: string | undefined) {
    return this.presentUser(await this.userFromSession(authorization));
  }

  // ── consent requests (created by institutions through CamDX) ─────────────
  async createRequest(requesterMember: string, input: { purpose: string; fields: string[]; subjectRootRecordId: string }) {
    // Ask the root-record owner who may decide (guardians + age) — through the gateway.
    const g = await this.gateway.call<GuardiansView>({
      method: 'GET',
      member: MemberCode.MOI,
      service: ServiceCode.getGuardians,
      path: input.subjectRootRecordId,
    });
    const age = ageInYears(g.body.dob);
    const approverRule = approverRuleFor(age, await this.subjectHasAccount(input.subjectRootRecordId));
    const req = await this.db.consentRequest.create({
      data: {
        requesterMember,
        purpose: input.purpose,
        fields: [...new Set(input.fields)],
        subjectRootRecordId: input.subjectRootRecordId,
        subjectNameKh: fullNameKh(g.body),
        subjectNameLatin: fullNameEn(g.body),
        subjectDateOfBirth: g.body.dob,
        approverRule,
        guardianNids: (g.body.guardians ?? []).map((p) => p.idNumber),
      },
    });
    return this.presentRequest(req);
  }

  private presentRequest(r: ConsentRequest) {
    return {
      id: r.id,
      requesterMember: r.requesterMember,
      purpose: r.purpose,
      fields: r.fields,
      subjectRootRecordId: r.subjectRootRecordId,
      status: r.status,
      approverRole: r.approverRole,
      approverRule: r.approverRule,
      decidedAt: r.decidedAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
    };
  }

  async getRequest(id: string) {
    const r = await this.db.consentRequest.findUnique({ where: { id } });
    if (!r) throw apiError(404, ErrorCode.NOT_FOUND, `Consent request ${id} not found`);
    return r;
  }

  async getRequestPublic(id: string) {
    return this.presentRequest(await this.getRequest(id));
  }

  /** The requesting institution collects its token — once. The citizen's phone never sees it. */
  async collectToken(id: string, requesterMember: string) {
    const r = await this.db.consentRequest.findUnique({ where: { id }, include: { consent: true } });
    if (!r || r.requesterMember !== requesterMember) throw apiError(404, ErrorCode.NOT_FOUND, 'No such consent request for this requester');
    if (r.status !== 'APPROVED' || !r.consent) throw apiError(409, ErrorCode.CONSENT_REQUEST_CLOSED, `Consent request is ${r.status}`);
    if (!r.consent.token) throw apiError(410, 'TOKEN_ALREADY_COLLECTED', 'The consent token was already collected');
    await this.db.consent.update({ where: { id: r.consent.id }, data: { token: null, collectedAt: new Date() } });
    return { consentId: r.consent.id, consentToken: r.consent.token, expiresAt: r.consent.expiresAt.toISOString() };
  }

  async approve(id: string, authorization: string | undefined) {
    const user = await this.userFromSession(authorization);
    const req = await this.getRequest(id);
    if (req.status !== 'PENDING') throw apiError(409, ErrorCode.CONSENT_REQUEST_CLOSED, `Consent request is already ${req.status}`);

    // Re-check at decision time: guardians may have been corrected, and the young person may have opened an account.
    const g = await this.gateway.call<GuardiansView>({
      method: 'GET',
      member: MemberCode.MOI,
      service: ServiceCode.getGuardians,
      path: req.subjectRootRecordId,
    });
    const decision = decideApprover(user, {
      rootRecordId: req.subjectRootRecordId,
      dateOfBirth: g.body.dob,
      guardianNids: (g.body.guardians ?? []).map((p) => p.idNumber),
      hasAccount: await this.subjectHasAccount(req.subjectRootRecordId),
    });
    if (!decision.ok) throw apiError(403, decision.error, decision.message);

    const now = Math.floor(Date.now() / 1000);
    const consentId = randomUUID();
    const claims: ConsentClaims = {
      iss: 'CAMDIGIKEY',
      sub: req.subjectRootRecordId,
      aud: req.requesterMember,
      purpose: req.purpose,
      fields: req.fields,
      jti: consentId,
      iat: now,
      exp: now + CONSENT_TTL_SECONDS,
      approver: { userId: user.id, role: decision.role },
    };
    const token = signJwt(claims, requireEnv('CAMDIGIKEY_PRIVATE_KEY'));
    await this.db.$transaction([
      this.db.consentRequest.update({
        where: { id },
        data: { status: 'APPROVED', approverUserId: user.id, approverRole: decision.role, decidedAt: new Date() },
      }),
      this.db.consent.create({
        data: { id: consentId, requestId: id, tokenHash: sha256Hex(token), token, issuedAt: new Date(now * 1000), expiresAt: new Date(claims.exp * 1000) },
      }),
    ]);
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
    const updated = await this.db.consentRequest.update({ where: { id }, data: { status: 'REJECTED', approverUserId: user.id, decidedAt: new Date() } });
    await this.publishDecision(req, 'REJECTED');
    return this.presentRequest(updated);
  }

  private async publishDecision(req: ConsentRequest, status: 'APPROVED' | 'REJECTED') {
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
  private mayWithdraw(user: User, req: ConsentRequest, subjectHasAccount: boolean): boolean {
    if (req.status !== 'APPROVED') return false;
    if (req.approverUserId === user.id) return true;
    const age = req.subjectDateOfBirth ? ageInYears(req.subjectDateOfBirth) : 0;
    return approverRuleFor(age, subjectHasAccount) === 'SUBJECT'
      ? req.subjectRootRecordId === user.rootRecordId
      : req.guardianNids.includes(user.nid ?? '-');
  }

  /**
   * Withdraw an approved consent. CamDX is told first (consent.revoked): it records the withdrawal before answering,
   * so once this returns the gateway refuses the token, even before it expires. The outbox then tells the requester.
   * If CamDX cannot be reached nothing changes here, and the family can try again.
   */
  async revoke(id: string, authorization: string | undefined) {
    const user = await this.userFromSession(authorization);
    const req = await this.db.consentRequest.findUnique({ where: { id }, include: { consent: true } });
    if (!req) throw apiError(404, ErrorCode.NOT_FOUND, `Consent request ${id} not found`);
    if (req.status !== 'APPROVED' || !req.consent) {
      throw apiError(409, ErrorCode.CONSENT_REQUEST_CLOSED, `Only an approved consent can be withdrawn (this one is ${req.status})`);
    }
    if (!this.mayWithdraw(user, req, await this.subjectHasAccount(req.subjectRootRecordId))) {
      throw apiError(403, ErrorCode.NOT_A_GUARDIAN, 'Only the person who approved, or who decides for this person now, can withdraw the consent');
    }
    const revokedAt = new Date();
    const data: ConsentRevokedData = {
      consentId: req.consent.id,
      consentRequestId: req.id,
      requesterMember: req.requesterMember,
      revokedAt: revokedAt.toISOString(),
    };
    await this.gateway.publish(EventType.ConsentRevoked, req.subjectRootRecordId, data);
    const [updated] = await this.db.$transaction([
      this.db.consentRequest.update({ where: { id }, data: { status: 'REVOKED' } }),
      this.db.consent.update({ where: { id: req.consent.id }, data: { revokedAt, token: null } }),
    ]);
    return this.presentRequest(updated);
  }

  /** Family view: every consent request about a subject (tokens are never returned). */
  async list(subject: string) {
    const rows = await this.db.consentRequest.findMany({
      where: { subjectRootRecordId: subject },
      include: { approver: { select: { nameLatin: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((r) => ({ ...this.presentRequest(r), approverName: r.approver?.nameLatin ?? null }));
  }

  // ── the citizen's phone ─────────────────────────────────────────────────
  async inbox(authorization: string | undefined) {
    const user = await this.userFromSession(authorization);
    const mine = [
      ...(user.nid ? [{ guardianNids: { has: user.nid } }] : []),
      ...(user.rootRecordId ? [{ subjectRootRecordId: user.rootRecordId }] : []),
    ];
    const since = new Date(Date.now() - 30 * 60_000);
    const [pending, recent, confirmations] = await Promise.all([
      mine.length ? this.db.consentRequest.findMany({ where: { status: 'PENDING', OR: mine }, orderBy: { createdAt: 'desc' } }) : [],
      mine.length
        ? this.db.consentRequest.findMany({ where: { status: { not: 'PENDING' }, decidedAt: { gte: since }, OR: mine }, orderBy: { decidedAt: 'desc' }, take: 10 })
        : [],
      user.nid
        ? this.db.pendingConfirmation.findMany({ where: { parentNids: { has: user.nid }, updatedAt: { gte: since } }, orderBy: { createdAt: 'desc' } })
        : [],
    ]);
    // Who decides a request now (the young person may have opened an account since it was made).
    const subjects = [...new Set([...pending, ...recent].map((r) => r.subjectRootRecordId))];
    const withAccount = new Set(
      subjects.length ? (await this.db.user.findMany({ where: { rootRecordId: { in: subjects } }, select: { rootRecordId: true } })).map((u) => u.rootRecordId) : [],
    );
    const card = (r: ConsentRequest) => {
      const isSubject = r.subjectRootRecordId === user.rootRecordId;
      const age = r.subjectDateOfBirth ? ageInYears(r.subjectDateOfBirth) : null;
      const rule = r.status === 'PENDING' && age !== null ? approverRuleFor(age, withAccount.has(r.subjectRootRecordId)) : r.approverRule;
      const canApprove = r.status === 'PENDING' && (rule === 'SUBJECT' ? isSubject : r.guardianNids.includes(user.nid ?? '-'));
      return {
        ...this.presentRequest(r),
        approverRule: rule,
        subject: {
          rootRecordId: r.subjectRootRecordId,
          nameKh: r.subjectNameKh,
          nameLatin: r.subjectNameLatin,
          age,
          isMe: isSubject,
        },
        canApprove,
        canRevoke: this.mayWithdraw(user, r, withAccount.has(r.subjectRootRecordId)),
        blockedReason: r.status === 'PENDING' && !canApprove ? (rule === 'SUBJECT' ? 'ONLY_SUBJECT' : 'NOT_A_GUARDIAN') : null,
        validForMinutes: CONSENT_TTL_SECONDS / 60,
      };
    };
    return {
      consents: pending.map(card),
      recentDecisions: recent.map(card),
      registrations: confirmations.map((c) => ({
        registrationId: c.registrationId,
        status: c.status,
        child: { nameKh: c.childNameKh, nameEn: c.childNameLatin, gender: c.childSex, dob: c.childDob },
        placeOfBirth: c.placeOfBirth,
        confirmerRole: c.confirmerRole,
        kidc: c.rootRecordId,
        createdAt: c.createdAt.toISOString(),
      })),
    };
  }

  /** "My family": a parent's children come from MOI (getChildren via CamDX); a young person sees themself. */
  async family(authorization: string | undefined) {
    const user = await this.userFromSession(authorization);
    const self = user.rootRecordId
      ? { rootRecordId: user.rootRecordId, nameKh: user.nameKh, nameLatin: user.nameLatin, dateOfBirth: dateOnly(user.dateOfBirth) }
      : null;
    if (!user.nid) return { self, children: [] };
    const res = await this.gateway.call<{ children: FamilyChild[] }>({ method: 'GET', member: MemberCode.MOI, service: ServiceCode.getChildren, path: user.nid });
    return { self, children: res.body.children };
  }

  async confirmRegistration(registrationId: string, authorization: string | undefined) {
    const user = await this.userFromSession(authorization);
    const pending = await this.db.pendingConfirmation.findUnique({ where: { registrationId } });
    if (!pending || !user.nid || !pending.parentNids.includes(user.nid)) {
      throw apiError(403, ErrorCode.NOT_A_PARENT, 'Only the person asked to confirm this birth registration can confirm it: a parent named on it, or the person themself from 15');
    }
    if (pending.status !== 'PENDING') throw apiError(409, ErrorCode.CONSENT_REQUEST_CLOSED, 'Already confirmed');
    const res = await this.gateway.call<{ kidc: string; qrToken: string; registeredAt: string; familyBook: unknown }>({
      method: 'POST',
      member: MemberCode.MOI,
      service: ServiceCode.confirmRegistration,
      path: registrationId,
      body: { confirmedByNid: user.nid },
    });
    await this.db.pendingConfirmation.update({
      where: { registrationId },
      data: { status: 'CONFIRMED', rootRecordId: res.body.kidc, confirmedBy: user.id },
    });
    return { registrationId, kidc: res.body.kidc, qrToken: res.body.qrToken, registeredAt: res.body.registeredAt, familyBook: res.body.familyBook };
  }

  // ── citizen portal: request a birth certificate ──────────────────────────
  /**
   * CamDigiKey vouches for who asks: the ID number sent to MoI is the signed-in holder's own (from their session,
   * never from the browser). MoI then pulls the hospital notice from MoH; CamDigiKey stores nothing.
   */
  private async requesterNid(authorization: string | undefined) {
    const user = await this.userFromSession(authorization);
    if (!user.nid) throw apiError(403, ErrorCode.NOT_A_PARENT, 'Only a holder with a national ID number can ask for a birth certificate');
    return user.nid;
  }

  async requestBirthCertificate(authorization: string | undefined) {
    const requesterNid = await this.requesterNid(authorization);
    const res = await this.gateway.call<BirthRequests>({ method: 'POST', member: MemberCode.MOI, service: ServiceCode.requestBirthRegistration, body: { requesterNid } });
    return res.body;
  }

  async birthCertificateRequests(authorization: string | undefined) {
    const requesterNid = await this.requesterNid(authorization);
    const res = await this.gateway.call<BirthRequests>({ method: 'GET', member: MemberCode.MOI, service: ServiceCode.listBirthRegistrationRequests, query: { requesterNid } });
    return res.body;
  }

  async updateBirthCertificateRequest(registrationId: string, names: BirthRequestNames, authorization: string | undefined) {
    const requesterNid = await this.requesterNid(authorization);
    const res = await this.gateway.call<BirthRequests['requests'][number]>({
      method: 'PATCH',
      member: MemberCode.MOI,
      service: ServiceCode.updateBirthRegistrationRequest,
      path: registrationId,
      body: { ...names, requesterNid },
    });
    return res.body;
  }

  /** The digital ID card: the signed-in holder's own card, read from the national ID register (getIdCard via CamDX). */
  async idCard(authorization: string | undefined): Promise<{ card: NationalIdCard | null }> {
    const user = await this.userFromSession(authorization);
    if (!user.nid) return { card: null };
    const res = await this.gateway.call<NationalIdCard>({ method: 'GET', member: MemberCode.MOI, service: ServiceCode.getIdCard, path: user.nid });
    return { card: res.body };
  }

  /** The family book the signed-in holder keeps, from the commune police (family-book-get via CamDX). */
  async familyBook(authorization: string | undefined): Promise<{ book: unknown }> {
    const user = await this.userFromSession(authorization);
    // Family book: a prototype outside the MVP. Off, there is no book to read and no call to the commune police.
    if (!user.nid || !familyBookEnabled()) return { book: null };
    const res = await this.gateway.raw({ method: 'GET', member: MemberCode.COMMUNE_POLICE, service: ServiceCode.familyBookGet, path: user.nid });
    if (res.status === 404) return { book: null };
    if (res.status >= 400) throw new HttpException(res.body as object, res.status);
    return { book: res.body };
  }

  /**
   * A first card was entered in the register: KYC knows the card, so the young person can now open a CamDigiKey account
   * with it (register). The root record id is kept with the card to link that account to their birth record.
   */
  private async onNationalIdIssued(d: NationalIdIssuedData) {
    const kyc = {
      lastNameKh: d.lastNameKh,
      firstNameKh: d.firstNameKh,
      lastNameEn: d.lastNameEn,
      firstNameEn: d.firstNameEn,
      gender: d.gender,
      dob: d.dob,
      issuedDate: d.issuedDate,
      expiredDate: d.expiredDate,
      rootRecordId: d.rootRecordId,
    };
    await this.db.kycIdentity.upsert({ where: { idNumber: d.nid }, create: { idNumber: d.nid, ...kyc }, update: kyc });
    return { kycIdentity: d.nid };
  }

  async onEvent(ev: GatewayEventDto) {
    if (ev.eventType === EventType.NationalIdIssued) return this.onNationalIdIssued(ev.data as unknown as NationalIdIssuedData);
    if (ev.eventType !== EventType.RegistrationAwaitingParent) return { ignored: true };
    const d = ev.data as unknown as RegistrationAwaitingParentData;
    await this.db.pendingConfirmation.upsert({
      where: { registrationId: d.registrationId },
      create: {
        registrationId: d.registrationId,
        parentNids: d.parentIdNumbers,
        confirmerRole: d.confirmerRole ?? 'PARENT',
        childNameKh: fullNameKh(d.child),
        childNameLatin: fullNameEn(d.child),
        childSex: d.child.gender,
        childDob: d.child.dob,
        placeOfBirth: [d.placeOfBirth.village, d.placeOfBirth.commune, d.placeOfBirth.district, d.placeOfBirth.province].filter(Boolean).join(', '),
      },
      update: {},
    });
    return { stored: true };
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
}

/** MoI's answer to a portal request: forwarded to the browser as it is (CamDigiKey keeps none of it). */
export interface BirthRequests {
  requests: { registrationId: string; status: string; [key: string]: unknown }[];
}

export interface BirthRequestNames {
  lastNameKh?: string;
  firstNameKh?: string;
  lastNameEn?: string;
  firstNameEn?: string;
}
