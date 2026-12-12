/**
 * Seeds every institution schema with reference data, the CamDigiKey accounts and KYC identities, the commune police family books and
 * residence books, and demo scenarios C, D, E (A, B and F are created live by scripts/demo.ts). Idempotent: wipes first.
 * Seeding is admin tooling, so it writes each schema with that schema's own client.
 */
import { PrismaPg } from '@prisma/adapter-pg';
import { FAMILY_RELATIONSHIP, isValidKidc, ParentRecord, parseDateOnly, randomToken, requireEnv, toIctDateString, villageChain } from '@rr/shared';
import { PrismaClient as CamdigikeyClient } from '../src/camdigikey/generated/prisma/client';
import { PrismaClient as PoliceClient } from '../src/commune-police/generated/prisma/client';
import { PrismaClient as GdiClient } from '../src/gdi-id/generated/prisma/client';
import { PrismaClient as MoeysClient } from '../src/moeys-school/generated/prisma/client';
import { PrismaClient as MohClient } from '../src/moh/generated/prisma/client';
import { PrismaClient as MoiClient, Prisma } from '../src/moi-registry/generated/prisma/client';
import { computeLunarDate } from '../src/moi-registry/lunar';
import { allocateCertificateNo, reserveKidcs } from '../src/moi-registry/root-record-id';
import { PrismaClient as PassportClient } from '../src/passport/generated/prisma/client';
import { PrismaClient as PortalClient } from '../src/portal/generated/prisma/client';
import { loadAdminAreas, withSandboxAreas } from './admin-areas';
import { CITIZENS, CitizenFixture, HOSPITALS, HOUSEHOLDS, REGISTRARS, SCHOOLS, enrollmentForms, scenarios, seedNotices, VILLAGES } from './fixtures';

const adapter = () => new PrismaPg({ connectionString: requireEnv('DATABASE_URL'), max: 2 });
const moh = new MohClient({ adapter: adapter() });
const moi = new MoiClient({ adapter: adapter() });
const cdk = new CamdigikeyClient({ adapter: adapter() });
const portal = new PortalClient({ adapter: adapter() });
const moeys = new MoeysClient({ adapter: adapter() });
const gdi = new GdiClient({ adapter: adapter() });
const passport = new PassportClient({ adapter: adapter() });
const police = new PoliceClient({ adapter: adapter() });

async function wipe(): Promise<void> {
  await moh.noticeCorrectionRequest.deleteMany();
  await moh.birthNotification.deleteMany();
  await moh.hospital.deleteMany();
  await moi.correctionRequest.deleteMany();
  await moi.recordRevision.deleteMany();
  await moi.rootRecord.deleteMany();
  await moi.registration.deleteMany();
  await moi.birthSignal.deleteMany();
  await moi.consent.deleteMany();
  await moi.consentRequest.deleteMany();
  await moi.registerBook.deleteMany();
  // moi.issued_kidc is never wiped: a KIDC, once issued, is never reused (not even across demo resets)
  await moi.nationalIdCitizen.deleteMany();
  await moi.adminArea.deleteMany();
  // The citizen portal starts empty: an account link is made the first time a person signs in with CamDigiKey.
  await portal.notification.deleteMany();
  await portal.session.deleteMany();
  await portal.usedAssertion.deleteMany();
  await portal.userSettings.deleteMany();
  await portal.accountLink.deleteMany();
  await cdk.session.deleteMany();
  await cdk.user.deleteMany();
  await cdk.kycIdentity.deleteMany();
  await moeys.enrollmentApplication.deleteMany();
  await moeys.enrollmentForm.deleteMany();
  await moeys.accessRequest.deleteMany();
  await moeys.studentChangeLog.deleteMany();
  await moeys.student.deleteMany();
  await moeys.school.deleteMany();
  await gdi.accessRequest.deleteMany();
  await gdi.idApplication.deleteMany();
  await passport.passportApplication.deleteMany();
  await police.pendingTask.deleteMany();
  await police.familyBookMember.deleteMany();
  await police.familyBook.deleteMany();
  await police.residenceBookMember.deleteMany();
  await police.residenceBook.deleteMany();
  await police.household.deleteMany();
}

const byNid = new Map<string, CitizenFixture>(CITIZENS.map((c) => [c.nid, c]));

/** A parent as the birth record holds it, copied from the national ID register. */
function parent(nid: string): ParentRecord {
  const c = byNid.get(nid);
  if (!c) throw new Error(`seed parent ${nid} is not in CITIZENS`);
  return {
    lastNameKh: c.lastNameKh,
    firstNameKh: c.firstNameKh,
    lastNameEn: c.lastNameEn,
    firstNameEn: c.firstNameEn,
    nationality: c.nationality,
    dob: c.dob,
    placeOfBirth: c.placeOfBirth,
    idNumber: c.nid,
  };
}

async function main(): Promise<void> {
  const s = scenarios();
  await wipe();

  // MOH (hospital names live only here)
  await moh.hospital.createMany({ data: HOSPITALS });

  // MOI reference data: admin areas (village level), demo chiefs (certificate signers) per commune
  const { areas: areaRows, source } = await withSandboxAreas(loadAdminAreas().areas);
  await moi.adminArea.createMany({
    data: areaRows.map((a) => ({ ...a, registrarName: REGISTRARS[a.code]?.name ?? null, registrarActing: REGISTRARS[a.code]?.acting ?? false })),
  });
  const areas = new Map(areaRows.map((a) => [a.code, a]));
  const chainOf = (villageCode: string, what: string) => {
    const c = villageChain(areas, villageCode);
    if (!c) throw new Error(`seed: ${what} ${villageCode} is not a village in the admin-area list (${source})`);
    return c;
  };
  for (const h of HOSPITALS) chainOf(h.placeCode, `hospital ${h.id}`);
  for (const c of CITIZENS) {
    chainOf(c.residenceVillageCode, `residence of ${c.nid}`);
    if (c.placeOfBirth.code) chainOf(c.placeOfBirth.code, `place of birth of ${c.nid}`);
  }
  await moi.nationalIdCitizen.createMany({
    data: CITIZENS.map((c) => ({
      nid: c.nid,
      lastNameKh: c.lastNameKh,
      firstNameKh: c.firstNameKh,
      lastNameEn: c.lastNameEn,
      firstNameEn: c.firstNameEn,
      gender: c.gender,
      dob: parseDateOnly(c.dob),
      nationality: c.nationality,
      pobVillageCode: c.placeOfBirth.code,
      pobVillage: c.placeOfBirth.village,
      pobCommune: c.placeOfBirth.commune,
      pobDistrict: c.placeOfBirth.district,
      pobProvince: c.placeOfBirth.province,
      pobCountry: c.placeOfBirth.country,
      communeCode: c.communeCode,
      residenceVillageCode: c.residenceVillageCode,
      heightCm: c.heightCm,
      distinguishingMarks: c.distinguishingMarks,
      issuedDate: parseDateOnly(c.issuedDate),
      expiredDate: parseDateOnly(c.expiredDate),
      rootRecordId: c.rootRecordId ?? null,
    })),
  });

  // MOI existing birth records (C, D, E) — registered three days after birth
  if (!s.records.every((r) => isValidKidc(r.kidc))) throw new Error('seed fixture has an invalid KIDC');
  await reserveKidcs(moi, s.records.map((r) => r.kidc));
  // Book entries are numbered in registration order, oldest first
  for (const r of [...s.records].sort((a, b) => a.dob.localeCompare(b.dob))) {
    const home = chainOf(VILLAGES[r.communeCode] ?? '', `residence of ${r.key}`);
    const chief = REGISTRARS[r.communeCode];
    const registeredAt = new Date(Date.parse(`${r.dob}T03:00:00Z`) + 3 * 86_400_000);
    const mother = parent(r.motherNid);
    const father = parent(r.fatherNid);
    const fields = {
      lastNameKh: r.lastNameKh,
      firstNameKh: r.firstNameKh,
      lastNameEn: r.lastNameEn,
      firstNameEn: r.firstNameEn,
      gender: r.gender,
      dob: parseDateOnly(r.dob),
      lunarDob: computeLunarDate(r.dob),
      nationality: 'KHM',
      // MoI handbook: the child's place of birth is the parents' permanent residence at the time of birth.
      placeOfBirthCode: home.village.code,
      provinceCode: home.province.code,
      districtCode: home.district.code,
      communeCode: home.commune.code,
      residenceVillageCode: home.village.code,
      mother: mother as unknown as Prisma.InputJsonValue,
      father: father as unknown as Prisma.InputJsonValue,
      motherIdNumber: r.motherNid,
      fatherIdNumber: r.fatherNid,
    };
    const reg = await moi.registration.create({
      data: { ...fields, hospitalId: r.hospitalId, status: 'CONFIRMED', rootRecordId: r.kidc, confirmedByNid: r.motherNid, confirmedAt: registeredAt },
    });
    const entry = await allocateCertificateNo(moi, r.communeCode, registeredAt.getUTCFullYear());
    await moi.rootRecord.create({
      data: {
        ...fields,
        rootRecordId: r.kidc,
        registrationId: reg.id,
        ...entry,
        registeredAt,
        issuedAtPlace: home.commune.nameKh,
        registrarName: chief?.name ?? '',
        registrarActing: chief?.acting ?? false,
        qrTokenId: randomToken(12),
      },
    });
  }

  // Confirmed Flow 1: hospital notices waiting at MOH, and the birth signal MoI got for each (no names, no ID numbers).
  const notices = seedNotices();
  for (const n of notices) {
    const hospital = HOSPITALS.find((h) => h.id === n.hospitalId)!;
    const home = chainOf(n.residenceVillageCode, `residence of notice ${n.reference}`);
    const signalledAt = new Date(n.birthAt.getTime() + 2 * 3_600_000);
    await moh.birthNotification.create({
      data: {
        reference: n.reference,
        hospitalId: n.hospitalId,
        motherNid: n.motherNid,
        fatherNid: n.fatherNid,
        childGender: n.childGender,
        birthAt: n.birthAt,
        placeOfDeliveryCode: hospital.placeCode,
        parentsResidenceProvinceCode: home.province.code,
        parentsResidenceDistrictCode: home.district.code,
        parentsResidenceCommuneCode: home.commune.code,
        parentsResidenceVillageCode: home.village.code,
        birthWeightGrams: n.birthWeightGrams,
        signalledAt,
        createdAt: signalledAt,
      },
    });
    await moi.birthSignal.create({
      data: { noticeRef: n.reference, residenceCommuneCode: home.commune.code, birthDate: parseDateOnly(toIctDateString(n.birthAt)), receivedAt: signalledAt },
    });
  }

  // CamDigiKey accounts: only people with a national ID card (an account is opened with one). The teens in scenarios
  // D and E have none yet, so a parent approves for them in the portal until they get a card, register with CamDigiKey
  // and sign in to the portal themselves.
  const nameKh = (p: { lastNameKh: string; firstNameKh: string }) => `${p.lastNameKh} ${p.firstNameKh}`;
  const nameEn = (p: { lastNameEn: string; firstNameEn: string }) => `${p.lastNameEn} ${p.firstNameEn}`;
  await cdk.user.createMany({
    data: CITIZENS.map((c) => ({ id: `U-${c.nid}`, nid: c.nid, rootRecordId: c.rootRecordId ?? null, nameKh: nameKh(c), nameLatin: nameEn(c), dateOfBirth: parseDateOnly(c.dob) })),
  });

  // CamDigiKey KYC identity table (what info-v2.1 compares against): every adult with an ID card
  await cdk.kycIdentity.createMany({
    data: CITIZENS.map((c) => ({
      idNumber: c.nid,
      lastNameKh: c.lastNameKh,
      firstNameKh: c.firstNameKh,
      lastNameEn: c.lastNameEn,
      firstNameEn: c.firstNameEn,
      gender: c.gender,
      dob: c.dob,
      issuedDate: c.issuedDate,
      expiredDate: c.expiredDate,
    })),
  });

  // MOEYS schools
  await moeys.school.createMany({ data: SCHOOLS });
  await moeys.enrollmentForm.createMany({ data: enrollmentForms(s.today) });

  // Commune police: households with their family book and residence book, written at the counter
  for (const h of HOUSEHOLDS) {
    const villageCode = VILLAGES[h.communeCode] ?? '';
    const home = chainOf(villageCode, `household ${h.id}`);
    const issuedBy = `ប៉ុស្តិ៍នគរបាលរដ្ឋបាល${home.commune.nameKh}`;
    const addressKh = [`ផ្ទះលេខ ${h.houseNo}`, h.street, home.village.nameKh, home.commune.nameKh, home.district.nameKh, home.province.nameKh]
      .filter(Boolean)
      .join(' ');
    const head = byNid.get(h.head)!;
    const spouse = byNid.get(h.spouse)!;
    const people = [
      { ...head, relationship: FAMILY_RELATIONSHIP.HEAD, nid: head.nid as string | null, kidc: null as string | null },
      { ...spouse, relationship: spouse.gender === 'F' ? FAMILY_RELATIONSHIP.WIFE : FAMILY_RELATIONSHIP.HUSBAND, nid: spouse.nid as string | null, kidc: null as string | null },
      ...h.children.map((k) => ({ ...s[k], relationship: FAMILY_RELATIONSHIP.CHILD, nid: null as string | null, kidc: s[k].kidc as string | null })),
    ];
    const lines = people.map((p, i) => ({
      seq: i + 1,
      relationship: p.relationship,
      nid: p.nid,
      kidc: p.kidc,
      lastNameKh: p.lastNameKh,
      firstNameKh: p.firstNameKh,
      gender: p.gender,
      dob: parseDateOnly(p.dob),
    }));
    await police.household.create({ data: { id: h.id, communeCode: h.communeCode, villageCode, houseNo: h.houseNo, street: h.street, addressKh } });
    const book = { householdId: h.id, issuedAt: parseDateOnly(h.issuedAt), issuedBy };
    await police.familyBook.create({
      data: {
        ...book,
        bookNo: h.bookNo,
        members: { create: lines.map((l, i) => ({ ...l, lastNameEn: people[i]!.lastNameEn, firstNameEn: people[i]!.firstNameEn, source: 'COUNTER' })) },
      },
    });
    await police.residenceBook.create({
      data: {
        ...book,
        bookNo: h.residenceBookNo,
        members: { create: lines.map((l, i) => ({ ...l, movedInAt: parseDateOnly(people[i]!.dob > h.issuedAt ? people[i]!.dob : h.issuedAt) })) },
      },
    });
  }

  console.log(
    `institutions seeded: ${areaRows.length} admin areas (${source}), ${HOSPITALS.length} hospitals, ${SCHOOLS.length} schools, ${CITIZENS.length} citizens ` +
      `(also KYC identities), ${HOUSEHOLDS.length} family books, birth records ${s.records.map((r) => `${r.key}=${r.kidc}`).join(' ')}, ` +
      `hospital notices ${notices.map((n) => `${n.key}=${n.reference}`).join(' ')}`,
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await Promise.all([moh, moi, cdk, portal, moeys, gdi, passport, police].map((c) => c.$disconnect()));
  });
