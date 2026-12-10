/**
 * Seeds every institution schema with reference data, the CamDigiKey KYC identities and demo scenarios C, D, E
 * (A, B and F are created live by scripts/demo.ts). Idempotent: wipes first.
 * Seeding is admin tooling, so it writes each schema with that schema's own client.
 */
import { PrismaPg } from '@prisma/adapter-pg';
import { isValidKidc, ParentRecord, parseDateOnly, randomToken, requireEnv, villageChain } from '@rr/shared';
import { PrismaClient as CamdigikeyClient } from '../src/camdigikey/generated/prisma/client';
import { PrismaClient as GdiClient } from '../src/gdi-id/generated/prisma/client';
import { PrismaClient as MoeysClient } from '../src/moeys-school/generated/prisma/client';
import { PrismaClient as MohClient } from '../src/moh/generated/prisma/client';
import { PrismaClient as MoiClient, Prisma } from '../src/moi-registry/generated/prisma/client';
import { computeLunarDate } from '../src/moi-registry/lunar';
import { allocateCertificateNo, reserveKidcs } from '../src/moi-registry/root-record-id';
import { PrismaClient as PassportClient } from '../src/passport/generated/prisma/client';
import { loadAdminAreas } from './admin-areas';
import { CITIZENS, CitizenFixture, HOSPITALS, REGISTRARS, SCHOOLS, scenarios, VILLAGES } from './fixtures';

const adapter = () => new PrismaPg({ connectionString: requireEnv('DATABASE_URL'), max: 2 });
const moh = new MohClient({ adapter: adapter() });
const moi = new MoiClient({ adapter: adapter() });
const cdk = new CamdigikeyClient({ adapter: adapter() });
const moeys = new MoeysClient({ adapter: adapter() });
const gdi = new GdiClient({ adapter: adapter() });
const passport = new PassportClient({ adapter: adapter() });

async function wipe(): Promise<void> {
  await moh.birthNotification.deleteMany();
  await moh.hospital.deleteMany();
  await moi.recordRevision.deleteMany();
  await moi.rootRecord.deleteMany();
  await moi.registration.deleteMany();
  await moi.registerBook.deleteMany();
  // moi.issued_kidc is never wiped: a KIDC, once issued, is never reused (not even across demo resets)
  await moi.nationalIdCitizen.deleteMany();
  await moi.adminArea.deleteMany();
  await cdk.consent.deleteMany();
  await cdk.pendingConfirmation.deleteMany();
  await cdk.consentRequest.deleteMany();
  await cdk.session.deleteMany();
  await cdk.user.deleteMany();
  await cdk.kycIdentity.deleteMany();
  await moeys.accessRequest.deleteMany();
  await moeys.studentChangeLog.deleteMany();
  await moeys.student.deleteMany();
  await moeys.school.deleteMany();
  await gdi.accessRequest.deleteMany();
  await gdi.idApplication.deleteMany();
  await passport.passportApplication.deleteMany();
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
  const { areas: areaRows, source } = loadAdminAreas();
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

  // CamDigiKey accounts: adults by NID, 15+ young people by KIDC
  const nameKh = (p: { lastNameKh: string; firstNameKh: string }) => `${p.lastNameKh} ${p.firstNameKh}`;
  const nameEn = (p: { lastNameEn: string; firstNameEn: string }) => `${p.lastNameEn} ${p.firstNameEn}`;
  await cdk.user.createMany({
    data: [
      ...CITIZENS.map((c) => ({ id: `U-${c.nid}`, nid: c.nid, nameKh: nameKh(c), nameLatin: nameEn(c), dateOfBirth: parseDateOnly(c.dob) })),
      ...s.records
        .filter((r) => r.ownAccount)
        .map((r) => ({ id: `U-${r.key}-${r.kidc}`, rootRecordId: r.kidc, nameKh: nameKh(r), nameLatin: nameEn(r), dateOfBirth: parseDateOnly(r.dob) })),
    ],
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

  console.log(
    `institutions seeded: ${areaRows.length} admin areas (${source}), ${HOSPITALS.length} hospitals, ${SCHOOLS.length} schools, ${CITIZENS.length} citizens ` +
      `(also KYC identities), birth records ${s.records.map((r) => `${r.key}=${r.kidc}`).join(' ')}`,
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await Promise.all([moh, moi, cdk, moeys, gdi, passport].map((c) => c.$disconnect()));
  });
