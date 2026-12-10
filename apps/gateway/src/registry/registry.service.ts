import { Injectable } from '@nestjs/common';
import { ErrorCode, H, MEMBER_CLASS, MemberCode, XROAD_INSTANCE, familyBookEnabled, formatClientId, parseClientId, safeEqual, sha256Hex } from '@rr/shared';
import { GatewayError } from '../common/gateway-error';
import { PrismaService } from '../prisma.service';

export interface AuthenticatedClient {
  member: string;
  subsystem: string;
  clientId: string;
}

@Injectable()
export class RegistryService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Mock of X-Road client authentication: the X-Road-Client header names the
   * member/subsystem and the bearer API key proves it (stands in for the TLS client cert).
   */
  async authenticateClient(headers: Record<string, string | string[] | undefined>): Promise<AuthenticatedClient> {
    const raw = headers[H.client];
    const parsed = parseClientId(Array.isArray(raw) ? raw[0] : raw);
    if (!parsed || parsed.instance !== XROAD_INSTANCE || parsed.memberClass !== MEMBER_CLASS) {
      throw new GatewayError(401, ErrorCode.UNAUTHENTICATED_CLIENT, 'Missing or malformed X-Road-Client header', 'UNAUTHENTICATED');
    }
    const auth = headers[H.authorization];
    const key = typeof auth === 'string' && auth.startsWith('Bearer ') ? auth.slice(7) : '';
    const member = await this.prisma.member.findUnique({
      where: { code: parsed.member },
      include: { subsystems: { where: { code: parsed.subsystem } } },
    });
    if (!member || member.subsystems.length === 0 || !key || !safeEqual(sha256Hex(key), member.apiKeyHash)) {
      throw new GatewayError(401, ErrorCode.UNAUTHENTICATED_CLIENT, 'Client credentials rejected', 'UNAUTHENTICATED');
    }
    return { member: parsed.member, subsystem: parsed.subsystem, clientId: formatClientId(parsed.member, parsed.subsystem) };
  }

  /** A member whose services a feature flag switches off (prototype outside the MVP): its services do not exist. */
  private switchedOff(member: string): boolean {
    return member === MemberCode.COMMUNE_POLICE && !familyBookEnabled();
  }

  async findService(member: string, subsystem: string, code: string, method: string) {
    if (this.switchedOff(member)) return null;
    return this.prisma.service.findFirst({
      where: { code, method: method.toUpperCase(), subsystem: { memberCode: member, code: subsystem } },
      include: { subsystem: true },
    });
  }

  findAcl(clientMember: string, clientSubsystem: string, serviceId: number) {
    return this.prisma.aclRule.findUnique({
      where: { clientMember_clientSubsystem_serviceId: { clientMember, clientSubsystem, serviceId } },
    });
  }

  async snapshot() {
    const [members, services, acl, subscriptions] = await Promise.all([
      this.prisma.member.findMany({ select: { code: true, name: true, subsystems: { select: { code: true, baseUrl: true } } } }),
      this.prisma.service.findMany({ include: { subsystem: true }, orderBy: { id: 'asc' } }),
      this.prisma.aclRule.findMany({ include: { service: { include: { subsystem: true } } }, orderBy: { id: 'asc' } }),
      this.prisma.subscription.findMany({ orderBy: { id: 'asc' } }),
    ]);
    return {
      members: members.filter((m) => !this.switchedOff(m.code)),
      services: services
        .filter((s) => !this.switchedOff(s.subsystem.memberCode))
        .map((s) => ({
        route: `${s.method} /r1/${XROAD_INSTANCE}/${MEMBER_CLASS}/${s.subsystem.memberCode}/${s.subsystem.code}/${s.code}`,
        description: s.description,
        returnsPersonalData: s.returnsPersonalData,
        filterResponse: s.filterResponse,
        holderOnly: s.holderOnly,
      })),
      acl: acl
        .filter((a) => !this.switchedOff(a.service.subsystem.memberCode))
        .map((a) => ({
        client: formatClientId(a.clientMember, a.clientSubsystem),
        service: `${a.service.subsystem.memberCode}/${a.service.subsystem.code}/${a.service.code}`,
        allowedFields: a.allowedFields,
        minSubjectAge: a.minSubjectAge,
        purposes: a.purposes,
      })),
      subscriptions: subscriptions.map((s) => ({ eventType: s.eventType, member: s.memberCode, endpoint: s.endpoint })),
    };
  }
}
