import { Injectable, OnModuleDestroy } from '@nestjs/common';
import {
  ErrorCode,
  EventType,
  IDENTITY_ASSERTION_TTL_SECONDS,
  IdentityAssertionClaims,
  KycRequest,
  MemberCode,
  NationalIdCard,
  NationalIdIssuedData,
  ServiceCode,
  ageInYears,
  dateOnly,
  kycIncorrectFields,
  parseDateOnly,
  randomToken,
  requireEnv,
  signJwt,
} from '@rr/shared';
import { randomUUID } from 'node:crypto';
import { apiError } from '../common/api-error';
import { GatewayEventDto } from '../common/event.dto';
import { GatewayClient } from '../common/gateway-client';
import { pgAdapter } from '../common/prisma-adapter';
import { PrismaClient, User } from './generated/prisma/client';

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
 * CamDigiKey is identity only (eKYC): it opens an account from a national ID card, signs the holder in, and tells a
 * relying party (the citizen portal) who the holder is with a short-lived signed identity assertion. Consent,
 * confirmations and requests to the ministries belong to the portal.
 */
@Injectable()
export class CamdigikeyService {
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

  /** A new CamDigiKey session for this holder, on the phone (login or registration). */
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

  // ── identity assertions (Login with CamDigiKey) ─────────────────────────────
  /**
   * "This holder proved who they are with their ID card": signed with CamDigiKey's key for the portal, valid for two
   * minutes and single use (the portal remembers each jti). It carries identity only, never a decision about data.
   */
  identityAssertion(user: User) {
    const now = Math.floor(Date.now() / 1000);
    const claims: IdentityAssertionClaims = {
      iss: 'CAMDIGIKEY',
      aud: 'PORTAL',
      sub: user.id,
      nid: user.nid ?? '',
      rootRecordId: user.rootRecordId,
      nameKh: user.nameKh,
      nameLatin: user.nameLatin,
      dateOfBirth: dateOnly(user.dateOfBirth),
      jti: randomUUID(),
      iat: now,
      exp: now + IDENTITY_ASSERTION_TTL_SECONDS,
    };
    return { identityAssertion: signJwt(claims, requireEnv('CAMDIGIKEY_PRIVATE_KEY')), expiresAt: new Date(claims.exp * 1000).toISOString() };
  }

  async assertionFor(authorization: string | undefined) {
    return this.identityAssertion(await this.userFromSession(authorization));
  }

  /** The digital ID card: the signed-in holder's own card, read from the national ID register (getIdCard via CamDX). */
  async idCard(authorization: string | undefined): Promise<{ card: NationalIdCard | null }> {
    const user = await this.userFromSession(authorization);
    if (!user.nid) return { card: null };
    const res = await this.gateway.call<NationalIdCard>({ method: 'GET', member: MemberCode.MOI, service: ServiceCode.getIdCard, path: user.nid });
    return { card: res.body };
  }

  /**
   * A first card was entered in the register: KYC knows the card, so the young person can now open a CamDigiKey account
   * with it (register), and then sign in to the citizen portal. The root record id is kept with the card to link that
   * account to their birth record.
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
    return { ignored: true };
  }
}
