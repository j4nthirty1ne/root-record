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
  NATIONAL_ID_CARD_STATUS_FIELDS,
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
  // Birth notices stay at MOH: MoI gets a birth signal, and pulls the notice by reference when a parent asks.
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
  // ── Confirmed Flow 1 (getting a birth certificate) ─────────────────────
  const moh = subsystemId[MemberCode.MOH]!;
  const gdi = subsystemId[MemberCode.GDI]!;
  // MOH → MoI: the birth signal only (no names, no ID numbers): MoI keeps it as an unclaimed notice.
  const sendBirthSignal = await svc(moi, ServiceCode.sendBirthSignal, 'POST', '/moi/birth-signals', 'Birth signal { noticeRef, residenceCommuneCode, birthDate }: MoI keeps an unclaimed notice (no names, no ID numbers)');
  // MoI → MOH: the notice itself, by reference (or mother ID + birth date + hospital), pulled on each preview.
  const getBirthNotice = await svc(moh, ServiceCode.getBirthNotice, 'GET', '/moh/notices/{path}', 'MoI pulls a hospital birth notice by its reference (or ?motherNid&birthDate&hospitalId), for a parent named on it');
  const setBirthNoticeStatus = await svc(moh, ServiceCode.setBirthNoticeStatus, 'POST', '/moh/notices/{path}/status', 'MoI tells MOH the notice was claimed (request submitted) or registered (KIDC issued)');
  const remindBirthNotice = await svc(moh, ServiceCode.remindBirthNotice, 'POST', '/moh/notices/{path}/reminder', 'MoI asks MOH to remind the mother of an unclaimed notice (portal notification, or contact via the village chief)');
  const reportBirthNoticeMistake = await svc(moh, ServiceCode.reportBirthNoticeMistake, 'POST', '/moh/notices/{path}/correction-requests', 'A parent reports a mistake in hospital data (via the portal): a correction request at the hospital');
  // MoI → GDI: a parent's identity from the national ID register (GDI is a department of MoI).
  const getParentIdentity = await svc(gdi, ServiceCode.getParentIdentity, 'GET', '/moi/id-register/{path}', "A parent's identity from the national ID register (GDI): names, date of birth, nationality, place of birth, residence");
  const notifyCitizen = await svc(portal, ServiceCode.notifyCitizen, 'POST', '/portal/notifications', `${EXT}Notify people with a portal account: a kind and a link only (no personal data)`);
  const startBirthRequest = await svc(moi, ServiceCode.startBirthRequest, 'POST', '/moi/birth-requests', 'A parent starts a birth certificate request with the notice reference (DRAFT_UNSUBMITTED in MOI DB)');
  const listBirthRequests = await svc(moi, ServiceCode.listBirthRequests, 'GET', '/moi/birth-requests', "The parent's birth certificate requests");
  const getBirthRequest = await svc(moi, ServiceCode.getBirthRequest, 'GET', '/moi/birth-requests/{path}', 'One request with its full preview (MOH and GDI data pulled for the view)');
  const updateBirthRequest = await svc(moi, ServiceCode.updateBirthRequest, 'PATCH', '/moi/birth-requests/{path}', "The parent enters the child's name (hospital and identity data are refused)");
  const submitBirthRequest = await svc(moi, ServiceCode.submitBirthRequest, 'POST', '/moi/birth-requests/{path}/submit', "Confirm and submit with CamDigiKey: the informant's confirmation");
  const reconfirmBirthRequest = await svc(moi, ServiceCode.reconfirmBirthRequest, 'POST', '/moi/birth-requests/{path}/reconfirm', "Re-confirm the clerk's changes once (old → new) → registered");
  const listConfirmations = await svc(moi, ServiceCode.listConfirmations, 'GET', '/moi/confirmations', "Births waiting for this person's confirmation (paper certificates and declarations)");
  // Consent is captured in the portal and stored by MoI (the portal keeps no personal data).
  const consentStore = [
    await svc(moi, ServiceCode.storeConsentRequest, 'POST', '/moi/consents/requests', 'The portal stores a consent request at MoI (subject and guardians from the root record)'),
    await svc(moi, ServiceCode.listStoredConsents, 'GET', '/moi/consents/requests', 'Consent requests for a person (?nid&rootRecordId) or a subject (?subject)'),
    await svc(moi, ServiceCode.getStoredConsent, 'GET', '/moi/consents/requests/{path}', 'One stored consent request'),
    await svc(moi, ServiceCode.decideStoredConsent, 'POST', '/moi/consents/requests/{path}/decision', 'The decision taken in the portal (approve with the signed token, or reject)'),
    await svc(moi, ServiceCode.revokeStoredConsent, 'POST', '/moi/consents/requests/{path}/revoke', 'The family withdrew a consent in the portal'),
    await svc(moi, ServiceCode.collectStoredConsent, 'POST', '/moi/consents/requests/{path}/collect', 'The requester collects its token through the portal (once)'),
  ];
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

  // ── Flow 2 (enrolling at school from the school's QR form): MoEYS serves the form and takes the parent's application;
  // the record itself still goes MoI → MoEYS through getRecord with the parent's consent.
  const sis = subsystemId[MemberCode.MOEYS]!;
  const getEnrollmentForm = await svc(sis, ServiceCode.getEnrollmentForm, 'GET', '/moeys/parent/forms/{path}', "The school's enrolment form behind its QR (school, year, grades, the fields it asks for)");
  const submitEnrollmentApplication = await svc(sis, ServiceCode.submitEnrollmentApplication, 'POST', '/moeys/parent/applications', "A parent's application for one or more children, each with its consent request (the record comes from MoI with that consent)");
  const listEnrollmentApplications = await svc(sis, ServiceCode.listEnrollmentApplications, 'GET', '/moeys/parent/applications', "These children's applications and places, with the school's answer");

  // ── Flow 3 (first national ID card, applied for in the portal): GDI serves its form and takes the parent's
  // application; the record still goes MoI → GDI through getRecord with the parent's consent.
  const getIdApplicationForm = await svc(gdi, ServiceCode.getIdApplicationForm, 'GET', '/gdi/parent/form', 'The ID offices and the fields GDI receives with the consent');
  const submitIdApplication = await svc(gdi, ServiceCode.submitIdApplication, 'POST', '/gdi/parent/applications', "A parent's application for a child's first national ID card (office, current address, consent request)");
  const listIdApplications = await svc(gdi, ServiceCode.listIdApplications, 'GET', '/gdi/parent/applications', "These children's card applications and their status");

  // ── Flow 4 (passport, applied for in the portal by the adult): the passport office serves its form and takes the
  // application; the record still goes MoI → PASSPORT through getRecord with the person's own consent (18+).
  const passportSub = subsystemId[MemberCode.PASSPORT]!;
  const getPassportApplicationForm = await svc(passportSub, ServiceCode.getPassportApplicationForm, 'GET', '/passport/citizen/form', 'The passport offices and the fields the office receives with the consent');
  const submitPassportApplication = await svc(passportSub, ServiceCode.submitPassportApplication, 'POST', '/passport/citizen/applications', "An adult's own passport application (office, ID number verified by CamDigiKey, consent request)");
  const listPassportApplications = await svc(passportSub, ServiceCode.listPassportApplications, 'GET', '/passport/citizen/applications', "The person's own passport applications and their status");

  // ── Flow 5 (a correction requested in the portal): MoI checks it with the commune's rules and keeps it for a clerk,
  // who always decides; the applied correction reaches holders like any other (record.corrected, getRecordUpdate).
  const previewCorrectionRequest = await svc(moi, ServiceCode.previewCorrectionRequest, 'POST', '/moi/correction-requests/preview', 'Check a correction asked for in the portal: old → new with the commune rules (clerical only), nothing stored');
  const requestCorrection = await svc(moi, ServiceCode.requestCorrection, 'POST', '/moi/correction-requests', 'A correction asked for by whoever decides for the person (ID number from the portal session), kept for a commune clerk');
  const listCorrectionRequests = await svc(moi, ServiceCode.listCorrectionRequests, 'GET', '/moi/correction-requests', 'The correctable details now and the correction requests of these records (?kidcs)');

  const requesters = [MemberCode.MOEYS, MemberCode.GDI, MemberCode.PASSPORT];
  const acl: Array<{ member: MemberCode; serviceId: number; fields: string[]; purposes?: string[] }> = [
    { member: MemberCode.MOH, serviceId: sendBirthSignal.id, fields: [] as string[] },
    { member: MemberCode.MOI, serviceId: getBirthNotice.id, fields: [] as string[] },
    { member: MemberCode.MOI, serviceId: setBirthNoticeStatus.id, fields: [] as string[] },
    { member: MemberCode.MOI, serviceId: remindBirthNotice.id, fields: [] as string[] },
    { member: MemberCode.PORTAL, serviceId: reportBirthNoticeMistake.id, fields: [] as string[] },
    { member: MemberCode.MOI, serviceId: getParentIdentity.id, fields: [] as string[] },
    { member: MemberCode.MOH, serviceId: notifyCitizen.id, fields: [] as string[] },
    { member: MemberCode.MOI, serviceId: notifyCitizen.id, fields: [] as string[] },
    // Flow 2: a school tells the family its answer (by child, never by a parent's ID number).
    { member: MemberCode.MOEYS, serviceId: notifyCitizen.id, fields: [] as string[] },
    // Flow 3: the ID office tells the family (by child, never by a parent's ID number).
    { member: MemberCode.GDI, serviceId: notifyCitizen.id, fields: [] as string[] },
    // Flow 4: the passport office tells the person (by KIDC; for an adult the portal tells the person, not the parents).
    { member: MemberCode.PASSPORT, serviceId: notifyCitizen.id, fields: [] as string[] },
    ...[getPassportApplicationForm, submitPassportApplication, listPassportApplications].map((svcRow) => ({ member: MemberCode.PORTAL, serviceId: svcRow.id, fields: [] as string[] })),
    ...[previewCorrectionRequest, requestCorrection, listCorrectionRequests].map((svcRow) => ({ member: MemberCode.PORTAL, serviceId: svcRow.id, fields: [] as string[] })),
    ...[getIdApplicationForm, submitIdApplication, listIdApplications].map((svcRow) => ({ member: MemberCode.PORTAL, serviceId: svcRow.id, fields: [] as string[] })),
    ...[getEnrollmentForm, submitEnrollmentApplication, listEnrollmentApplications].map((svcRow) => ({ member: MemberCode.PORTAL, serviceId: svcRow.id, fields: [] as string[] })),
    ...[startBirthRequest, listBirthRequests, getBirthRequest, updateBirthRequest, submitBirthRequest, reconfirmBirthRequest, listConfirmations, ...consentStore].map(
      (svcRow) => ({ member: MemberCode.PORTAL, serviceId: svcRow.id, fields: [] as string[] }),
    ),
    { member: MemberCode.MOH, serviceId: lookupParent.id, fields: ['nid', ...NAMES, 'residence'] as string[] },
    { member: MemberCode.PORTAL, serviceId: getGuardians.id, fields: [F.kidc, ...NAMES, F.dob, 'guardians', 'subjectNid'] as string[] },
    { member: MemberCode.PORTAL, serviceId: getChildren.id, fields: [] as string[] },
    { member: MemberCode.PORTAL, serviceId: confirmRegistration.id, fields: [] as string[] },
    { member: MemberCode.GDI, serviceId: registerNationalId.id, fields: [...NATIONAL_ID_CARD_FIELDS, ...NATIONAL_ID_CARD_STATUS_FIELDS] as string[] },
    // CamDigiKey keeps the digital ID card in its app (identity only); the portal shows it too.
    { member: MemberCode.CAMDIGIKEY, serviceId: getIdCard.id, fields: [...NATIONAL_ID_CARD_FIELDS, ...NATIONAL_ID_CARD_STATUS_FIELDS] as string[] },
    { member: MemberCode.PORTAL, serviceId: getIdCard.id, fields: [...NATIONAL_ID_CARD_FIELDS, ...NATIONAL_ID_CARD_STATUS_FIELDS] as string[] },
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
        purposes: a.purposes ?? [],
      },
    });
  }

  const subs: [EventType, MemberCode, string][] = [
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
