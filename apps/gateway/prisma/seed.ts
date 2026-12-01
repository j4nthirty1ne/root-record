/**
 * Seeds the CamDX member registry: members, subsystems, services, ACL (field-level) and event subscriptions.
 * Idempotent: wipes and recreates registry tables (audit/outbox are left alone unless --wipe-runtime).
 */
import { PrismaPg } from '@prisma/adapter-pg';
import { EventType, MEMBER_SUBSYSTEM, MemberCode, RecordField as F, ServiceCode, optionalEnv, requireEnv, sha256Hex } from '@rr/shared';
import { PrismaClient } from '../src/generated/prisma/client';

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: requireEnv('DATABASE_URL') }) });
const INST = optionalEnv('INSTITUTIONS_URL', 'http://localhost:4100');

const MEMBERS: Record<MemberCode, string> = {
  [MemberCode.MOH]: 'Ministry of Health',
  [MemberCode.MOI]: 'Ministry of Interior — General Department of Identification / Civil Registration',
  [MemberCode.CAMDIGIKEY]: 'CamDigiKey (digital identity & consent)',
  [MemberCode.MOEYS]: 'Ministry of Education, Youth and Sport',
  [MemberCode.GDI]: 'General Department of Identification — National ID cards',
  [MemberCode.PASSPORT]: 'Passport Office',
};

/** Field-level ACL for MOI getRecord — the heart of data minimisation. */
export const RECORD_ACL: Partial<Record<MemberCode, F[]>> = {
  [MemberCode.MOEYS]: [F.rootRecordId, F.nameKh, F.nameLatin, F.dateOfBirth, F.sex, F.parents],
  [MemberCode.GDI]: [
    F.rootRecordId,
    F.nameKh,
    F.nameLatin,
    F.dateOfBirth,
    F.sex,
    F.lunarDateOfBirth,
    F.placeOfBirth,
    F.parents,
    F.parentNids,
    F.nationality,
  ],
  [MemberCode.PASSPORT]: [F.rootRecordId, F.nameKh, F.nameLatin, F.dateOfBirth, F.sex, F.placeOfBirth, F.parents, F.nationality],
};

/** Service-level age policy on getRecord: GDI issues first IDs from 15, Passport (adult) from 18. */
const MIN_SUBJECT_AGE: Partial<Record<MemberCode, number>> = {
  [MemberCode.GDI]: 15,
  [MemberCode.PASSPORT]: 18,
};

async function main(): Promise<void> {
  const wipeRuntime = process.argv.includes('--wipe-runtime');
  await prisma.$transaction([
    ...(wipeRuntime
      ? [
          prisma.delivery.deleteMany(),
          prisma.outboxEvent.deleteMany(),
          prisma.auditLog.deleteMany(),
          prisma.exchangeFeed.deleteMany(),
          prisma.subjectHolder.deleteMany(),
        ]
      : []),
    prisma.aclRule.deleteMany(),
    prisma.service.deleteMany(),
    prisma.subscription.deleteMany(),
    prisma.subsystem.deleteMany(),
    prisma.member.deleteMany(),
  ]);

  const subsystemId: Partial<Record<MemberCode, number>> = {};
  for (const [code, name] of Object.entries(MEMBERS) as [MemberCode, string][]) {
    await prisma.member.create({ data: { code, name, apiKeyHash: sha256Hex(requireEnv(`MEMBER_KEY_${code}`)) } });
    const sub = await prisma.subsystem.create({ data: { memberCode: code, code: MEMBER_SUBSYSTEM[code], baseUrl: INST } });
    subsystemId[code] = sub.id;
  }

  const moi = subsystemId[MemberCode.MOI]!;
  const createDraft = await prisma.service.create({
    data: {
      subsystemId: moi,
      code: ServiceCode.createDraft,
      method: 'POST',
      upstreamPath: '/moi/registrations/drafts',
      description: 'Hospital birth notification → draft civil registration at the commune',
      returnsPersonalData: false,
      filterResponse: false,
      subjectInPath: false,
    },
  });
  const getRecord = await prisma.service.create({
    data: {
      subsystemId: moi,
      code: ServiceCode.getRecord,
      method: 'GET',
      upstreamPath: '/moi/records/{path}',
      description: 'Read a root record (consent required, field-filtered per ACL ∩ consent)',
      returnsPersonalData: true,
      filterResponse: true,
      subjectInPath: true,
    },
  });
  const getGuardians = await prisma.service.create({
    data: {
      subsystemId: moi,
      code: ServiceCode.getGuardians,
      method: 'GET',
      upstreamPath: '/moi/records/{path}/guardians',
      description: 'Guardian NIDs + date of birth, used by CamDigiKey to decide who may approve consent',
      returnsPersonalData: false,
      filterResponse: true,
      subjectInPath: true,
    },
  });

  const svc = (subsystemIdOf: number, code: string, method: string, upstreamPath: string, description: string, flags: Partial<{ personal: boolean; filter: boolean; subject: boolean }> = {}) =>
    prisma.service.create({
      data: {
        subsystemId: subsystemIdOf,
        code,
        method,
        upstreamPath,
        description,
        returnsPersonalData: flags.personal ?? false,
        filterResponse: flags.filter ?? false,
        subjectInPath: flags.subject ?? false,
      },
    });
  const cdk = subsystemId[MemberCode.CAMDIGIKEY]!;
  const lookupParent = await svc(moi, ServiceCode.lookupParent, 'GET', '/moi/citizens/{path}/summary', 'Hospital looks up a parent by NID (names only)', { filter: true });
  const getChildren = await svc(moi, ServiceCode.getChildren, 'GET', '/moi/parents/{path}/children', "A parent's own children (CamDigiKey 'My family')");
  const confirmRegistration = await svc(moi, ServiceCode.confirmRegistration, 'POST', '/moi/registrations/{path}/parent-confirm', 'Parent confirms a draft registration in CamDigiKey');
  const createConsentRequest = await svc(cdk, ServiceCode.createConsentRequest, 'POST', '/camdigikey/consent-requests', 'An institution asks for consent (requester = calling member)');
  const getConsentToken = await svc(cdk, ServiceCode.getConsentToken, 'GET', '/camdigikey/consent-requests/{path}/token', 'The requester collects its approved consent token (once)');

  const requesters = [MemberCode.MOEYS, MemberCode.GDI, MemberCode.PASSPORT];
  const acl = [
    { member: MemberCode.MOH, serviceId: createDraft.id, fields: [] as string[] },
    { member: MemberCode.MOH, serviceId: lookupParent.id, fields: ['nid', 'nameKh', 'nameLatin'] },
    { member: MemberCode.CAMDIGIKEY, serviceId: getGuardians.id, fields: [F.rootRecordId, F.nameKh, F.nameLatin, F.dateOfBirth, F.parentNids] as string[] },
    { member: MemberCode.CAMDIGIKEY, serviceId: getChildren.id, fields: [] as string[] },
    { member: MemberCode.CAMDIGIKEY, serviceId: confirmRegistration.id, fields: [] as string[] },
    ...requesters.map((member) => ({ member, serviceId: createConsentRequest.id, fields: [] as string[] })),
    ...requesters.map((member) => ({ member, serviceId: getConsentToken.id, fields: [] as string[] })),
    ...(Object.entries(RECORD_ACL) as [MemberCode, F[]][]).map(([member, fields]) => ({ member, serviceId: getRecord.id, fields: fields as string[] })),
  ];
  for (const a of acl) {
    await prisma.aclRule.create({
      data: {
        clientMember: a.member,
        clientSubsystem: MEMBER_SUBSYSTEM[a.member],
        serviceId: a.serviceId,
        allowedFields: a.fields,
        minSubjectAge: a.serviceId === getRecord.id ? (MIN_SUBJECT_AGE[a.member] ?? null) : null,
      },
    });
  }

  const subs: [EventType, MemberCode, string][] = [
    [EventType.RecordCreated, MemberCode.MOH, '/moh/events'],
    [EventType.RecordCorrected, MemberCode.MOEYS, '/moeys/events'],
    [EventType.RecordCorrected, MemberCode.GDI, '/gdi/events'],
    [EventType.RecordCorrected, MemberCode.PASSPORT, '/passport/events'],
    [EventType.RegistrationAwaitingParent, MemberCode.CAMDIGIKEY, '/camdigikey/events'],
    [EventType.ConsentDecided, MemberCode.MOEYS, '/moeys/events'],
    [EventType.ConsentDecided, MemberCode.GDI, '/gdi/events'],
    [EventType.ConsentDecided, MemberCode.PASSPORT, '/passport/events'],
  ];
  for (const [eventType, memberCode, path] of subs) {
    await prisma.subscription.create({ data: { eventType, memberCode, endpoint: `${INST}${path}` } });
  }

  console.log(`gateway seeded: ${Object.keys(MEMBERS).length} members, 8 services, ${acl.length} ACL rules, ${subs.length} subscriptions`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => void prisma.$disconnect());
