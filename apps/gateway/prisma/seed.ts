/**
 * Seeds the CamDX member registry: members, subsystems, services, ACL (field-level) and event subscriptions.
 * Idempotent: wipes and recreates registry tables (audit/outbox are left alone unless --wipe-runtime).
 */
import { PrismaPg } from '@prisma/adapter-pg';
import {
  CAMDIGIKEY_KYC,
  CONSENT_PURPOSE,
  EventType,
  KYC_ENDPOINTS,
  MEMBER_NAMES,
  MEMBER_SUBSYSTEM,
  MemberCode,
  NATIONAL_ID_CARD_FIELDS,
  PARENT_NAME_PATHS,
  RecordField as F,
  ServiceCode,
  optionalEnv,
  randomToken,
  requireEnv,
  sha256Hex,
} from '@rr/shared';
import { PrismaClient } from '../src/generated/prisma/client';

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: requireEnv('DATABASE_URL') }) });
const INST = optionalEnv('INSTITUTIONS_URL', 'http://localhost:4100');

const MEMBERS: Record<MemberCode, string> = {
  [MemberCode.MOH]: 'Ministry of Health',
  [MemberCode.MOI]: 'Ministry of Interior — General Department of Identification / Civil Registration',
  [MemberCode.CAMDIGIKEY]: 'CamDigiKey (digital identity, eKYC)',
  [MemberCode.MOEYS]: 'Ministry of Education, Youth and Sport',
  [MemberCode.GDI]: 'General Department of Identification — National ID cards',
  [MemberCode.PASSPORT]: 'Passport Office',
  [MemberCode.COMMUNE_POLICE]: 'Commune Administrative Police (ប៉ុស្តិ៍នគរបាលរដ្ឋបាល) — family books and residence books',
  [MemberCode.PORTAL]: 'Citizen portal (online services, consent)',
};

const NAMES = [F.lastNameKh, F.firstNameKh, F.lastNameEn, F.firstNameEn];
const parentPaths = (...fields: string[]) => (['father', 'mother'] as const).flatMap((p) => fields.map((f) => `${p}.${f}`));

/**
 * Field-level ACL for MOI getRecord — the heart of data minimisation. Entries are top-level fields or
 * dotted paths into a parent: a school sees the parents' names but not their ID numbers or dates of birth.
 */
export const RECORD_ACL: Partial<Record<MemberCode, string[]>> = {
  [MemberCode.MOEYS]: [F.kidc, ...NAMES, F.dob, F.gender, ...PARENT_NAME_PATHS],
  [MemberCode.GDI]: Object.values(F), // the whole birth record, both parents in full
  [MemberCode.PASSPORT]: [F.kidc, ...NAMES, F.dob, F.gender, F.placeOfBirth, F.nationality, ...parentPaths(...NAMES, 'nationality')],
};

/** CamDigiKey KYC (mirrors the published API): provider only, so it has no API key of its own. */
const KYC_CLIENTS = [MemberCode.MOH, MemberCode.MOI, MemberCode.GDI];
const EXT = '[Root Record extension] ';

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
          prisma.revokedConsent.deleteMany(),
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
  // The KYC provider never calls CamDX, so its API key is random and thrown away.
  await prisma.member.create({ data: { code: CAMDIGIKEY_KYC.member, name: MEMBER_NAMES[CAMDIGIKEY_KYC.member] ?? 'CamDigiKey KYC', apiKeyHash: sha256Hex(randomToken(32)) } });
  const kycSub = await prisma.subsystem.create({ data: { memberCode: CAMDIGIKEY_KYC.member, code: CAMDIGIKEY_KYC.subsystem, baseUrl: INST } });

  const moi = subsystemId[MemberCode.MOI]!;
  // Birth notices are not pushed: the hospital keeps them, and MoI pulls a parent's notices when the parent asks.
  const getRecord = await prisma.service.create({
    data: {
      subsystemId: moi,
      code: ServiceCode.getRecord,
      method: 'GET',
      upstreamPath: '/moi/records/{path}',
      description: 'Read a birth record (consent required, field-filtered per ACL ∩ consent, down to parent fields)',
      returnsPersonalData: true,
      filterResponse: true,
      subjectInPath: true,
    },
  });
  // A holder pulls the values after a record.corrected notice (names only): no consent token, holders only, fields held.
  const getRecordUpdate = await prisma.service.create({
    data: {
      subsystemId: moi,
      code: ServiceCode.getRecordUpdate,
      method: 'GET',
      upstreamPath: '/moi/records/{path}/update',
      description: 'A holder pulls the corrected values (?since=<version>) after a record.corrected notice — holders only, only the fields they hold',
      returnsPersonalData: true,
      filterResponse: true,
      subjectInPath: true,
      holderOnly: true,
    },
  });
  const getGuardians = await prisma.service.create({
    data: {
      subsystemId: moi,
      code: ServiceCode.getGuardians,
      method: 'GET',
      upstreamPath: '/moi/records/{path}/guardians',
      description: 'Guardian ID numbers + date of birth, used by the citizen portal to decide who may approve consent',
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
  const portal = subsystemId[MemberCode.PORTAL]!;
  const lookupParent = await svc(moi, ServiceCode.lookupParent, 'GET', '/moi/citizens/{path}/summary', 'Hospital looks up a parent by NID (names + registered residence, to address the birth notice)', { filter: true });
  const getChildren = await svc(moi, ServiceCode.getChildren, 'GET', '/moi/parents/{path}/children', "A parent's own children (citizen portal 'My family')");
  const confirmRegistration = await svc(moi, ServiceCode.confirmRegistration, 'POST', '/moi/registrations/{path}/parent-confirm', 'Parent confirms a draft registration in the citizen portal');
  // No consent token: the applicant is at the counter (photo and fingerprints just taken) for this very card.
  const registerNationalId = await svc(
    moi,
    ServiceCode.registerNationalId,
    'POST',
    '/moi/records/{path}/national-id',
    'ID office enters a first national ID card in the register (15+); the register assigns the number and fills the card from the root record',
    { filter: true, subject: true },
  );
  // Birth certificate on request. The portal forwards the signed-in parent's request; MoI then pulls from MoH.
  const requestBirthRegistration = await svc(
    moi,
    ServiceCode.requestBirthRegistration,
    'POST',
    '/moi/registrations/requests',
    "A parent asks for a birth certificate (forwarded by the citizen portal with the signed-in person's ID number): MoI pulls the parent's birth notices from MoH and creates the drafts",
  );
  const listBirthRegistrationRequests = await svc(moi, ServiceCode.listBirthRegistrationRequests, 'GET', '/moi/registrations/requests', "The requester's birth registrations and their status (citizen portal)");
  const updateBirthRegistrationRequest = await svc(
    moi,
    ServiceCode.updateBirthRegistrationRequest,
    'PATCH',
    '/moi/registrations/requests/{path}',
    "The requester corrects the child's names while the registration is a draft (citizen portal)",
  );
  const moh = subsystemId[MemberCode.MOH]!;
  // Only what the draft needs: the notice body MoI already took from the hospital (no weight, no hospital name).
  const findBirthNotices = await svc(moh, ServiceCode.findBirthNotices, 'GET', '/moh/notices/by-parent/{path}', "MoI pulls a parent's unregistered birth notices when the parent asks for the certificate");
  const getIdCard = await svc(moi, ServiceCode.getIdCard, 'GET', '/moi/citizens/{path}/id-card', "The holder's own national ID card (digital card in CamDigiKey and the citizen portal)", { filter: true });
  const createConsentRequest = await svc(portal, ServiceCode.createConsentRequest, 'POST', '/portal/consent-requests', `${EXT}An institution asks for consent; the family decides in the citizen portal (requester = calling member)`);
  const getConsentToken = await svc(portal, ServiceCode.getConsentToken, 'GET', '/portal/consent-requests/{path}/token', `${EXT}The requester collects its approved consent token, signed by the portal (once)`);
  const police = subsystemId[MemberCode.COMMUNE_POLICE]!;
  // Body = the record reference and version, KIDC, the child's name, sex and date of birth, the parents' IDs; nothing else.
  const familyBookMemberAdd = await svc(
    police,
    ServiceCode.familyBookMemberAdd,
    'POST',
    '/commune-police/family-books/members',
    "MOI adds a newly registered child to the parents' family book (birth record as evidence); no book → a pending task at the police post",
  );
  const familyBookGet = await svc(police, ServiceCode.familyBookGet, 'GET', '/commune-police/family-books/holder/{path}', 'The family book the signed-in holder keeps (citizen portal)');
  const kyc = await Promise.all(
    KYC_ENDPOINTS.map((endpoint) =>
      svc(kycSub.id, endpoint, 'POST', `/camdigikey/kyc/${endpoint}`, `CamDigiKey KYC ${endpoint}: check identity data against the ID card register (mirrors the published API)`),
    ),
  );

  const requesters = [MemberCode.MOEYS, MemberCode.GDI, MemberCode.PASSPORT];
  const acl = [
    { member: MemberCode.PORTAL, serviceId: requestBirthRegistration.id, fields: [] as string[] },
    { member: MemberCode.PORTAL, serviceId: listBirthRegistrationRequests.id, fields: [] as string[] },
    { member: MemberCode.PORTAL, serviceId: updateBirthRegistrationRequest.id, fields: [] as string[] },
    { member: MemberCode.MOI, serviceId: findBirthNotices.id, fields: [] as string[] },
    { member: MemberCode.MOH, serviceId: lookupParent.id, fields: ['nid', ...NAMES, 'residence'] as string[] },
    { member: MemberCode.PORTAL, serviceId: getGuardians.id, fields: [F.kidc, ...NAMES, F.dob, 'guardians'] as string[] },
    { member: MemberCode.PORTAL, serviceId: getChildren.id, fields: [] as string[] },
    { member: MemberCode.PORTAL, serviceId: confirmRegistration.id, fields: [] as string[] },
    { member: MemberCode.GDI, serviceId: registerNationalId.id, fields: [...NATIONAL_ID_CARD_FIELDS] as string[] },
    // CamDigiKey keeps the digital ID card in its app (identity only); the portal shows it too.
    { member: MemberCode.CAMDIGIKEY, serviceId: getIdCard.id, fields: [...NATIONAL_ID_CARD_FIELDS] as string[] },
    { member: MemberCode.PORTAL, serviceId: getIdCard.id, fields: [...NATIONAL_ID_CARD_FIELDS] as string[] },
    { member: MemberCode.MOI, serviceId: familyBookMemberAdd.id, fields: [] as string[] },
    { member: MemberCode.PORTAL, serviceId: familyBookGet.id, fields: [] as string[] },
    ...requesters.map((member) => ({ member, serviceId: createConsentRequest.id, fields: [] as string[] })),
    ...requesters.map((member) => ({ member, serviceId: getConsentToken.id, fields: [] as string[] })),
    ...(Object.entries(RECORD_ACL) as [MemberCode, string[]][]).map(([member, fields]) => ({ member, serviceId: getRecord.id, fields, purposes: [CONSENT_PURPOSE[member]!] })),
    // Pulling corrections: never more than getRecord allows (the gateway narrows it further to the fields held).
    ...(Object.entries(RECORD_ACL) as [MemberCode, string[]][]).map(([member, fields]) => ({ member, serviceId: getRecordUpdate.id, fields })),
    ...KYC_CLIENTS.flatMap((member) => kyc.map((k) => ({ member, serviceId: k.id, fields: [] as string[] }))),
  ];
  for (const a of acl) {
    await prisma.aclRule.create({
      data: {
        clientMember: a.member,
        clientSubsystem: MEMBER_SUBSYSTEM[a.member],
        serviceId: a.serviceId,
        allowedFields: a.fields,
        minSubjectAge: a.serviceId === getRecord.id ? (MIN_SUBJECT_AGE[a.member] ?? null) : null,
        purposes: 'purposes' in a ? a.purposes : [],
      },
    });
  }

  const subs: [EventType, MemberCode, string][] = [
    [EventType.RecordCreated, MemberCode.MOH, '/moh/events'],
    [EventType.RecordCorrected, MemberCode.MOEYS, '/moeys/events'],
    [EventType.RecordCorrected, MemberCode.GDI, '/gdi/events'],
    [EventType.RecordCorrected, MemberCode.PASSPORT, '/passport/events'],
    [EventType.RegistrationAwaitingParent, MemberCode.PORTAL, '/portal/events'],
    // CamDigiKey's eKYC learns of new cards (it checks identity against the card register).
    [EventType.NationalIdIssued, MemberCode.CAMDIGIKEY, '/camdigikey/events'],
    [EventType.ConsentDecided, MemberCode.MOEYS, '/moeys/events'],
    [EventType.ConsentDecided, MemberCode.GDI, '/gdi/events'],
    [EventType.ConsentDecided, MemberCode.PASSPORT, '/passport/events'],
    [EventType.ConsentRevoked, MemberCode.MOEYS, '/moeys/events'],
    [EventType.ConsentRevoked, MemberCode.GDI, '/gdi/events'],
    [EventType.ConsentRevoked, MemberCode.PASSPORT, '/passport/events'],
  ];
  for (const [eventType, memberCode, path] of subs) {
    await prisma.subscription.create({ data: { eventType, memberCode, endpoint: `${INST}${path}` } });
  }

  const services = await prisma.service.count();
  console.log(`gateway seeded: ${Object.keys(MEMBERS).length + 1} members (incl. CamDigiKey KYC), ${services} services, ${acl.length} ACL rules, ${subs.length} subscriptions`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => void prisma.$disconnect());
