/**
 * Seeds every institution schema with reference data and demo scenarios C, D, E
 * (A, B and F are created live by scripts/demo.ts). Idempotent: wipes first.
 * Seeding is admin tooling, so it writes each schema with that schema's own client.
 */
import { PrismaPg } from '@prisma/adapter-pg';
import { parseDateOnly, randomToken, requireEnv } from '@rr/shared';
import { PrismaClient as CamdigikeyClient } from '../src/camdigikey/generated/prisma/client';
import { PrismaClient as GdiClient } from '../src/gdi-id/generated/prisma/client';
import { PrismaClient as MoeysClient } from '../src/moeys-school/generated/prisma/client';
import { PrismaClient as MohClient } from '../src/moh/generated/prisma/client';
import { PrismaClient as MoiClient } from '../src/moi-registry/generated/prisma/client';
import { computeLunarDate } from '../src/moi-registry/lunar';
import { allocateRootRecordId } from '../src/moi-registry/root-record-id';
import { PrismaClient as PassportClient } from '../src/passport/generated/prisma/client';
import { ADMIN_AREAS, CITIZENS, HOSPITALS, SCHOOLS, scenarios } from './fixtures';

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
  await moi.communeSequence.deleteMany();
  await moi.nationalIdCitizen.deleteMany();
  await moi.hospitalLocation.deleteMany();
  await moi.adminArea.deleteMany();
  await cdk.consent.deleteMany();
  await cdk.pendingConfirmation.deleteMany();
  await cdk.consentRequest.deleteMany();
  await cdk.session.deleteMany();
  await cdk.user.deleteMany();
  await moeys.accessRequest.deleteMany();
  await moeys.studentChangeLog.deleteMany();
  await moeys.student.deleteMany();
  await moeys.school.deleteMany();
  await gdi.accessRequest.deleteMany();
  await gdi.idApplication.deleteMany();
  await passport.passportApplication.deleteMany();
}

async function main(): Promise<void> {
  const s = scenarios();
  await wipe();

  // MOH
  await moh.hospital.createMany({ data: HOSPITALS });

  // MOI reference data
  await moi.adminArea.createMany({ data: ADMIN_AREAS.map((a) => ({ ...a })) });
  await moi.hospitalLocation.createMany({ data: HOSPITALS.map((h) => ({ hospitalId: h.id, name: h.name, communeCode: h.placeCode })) });
  await moi.nationalIdCitizen.createMany({ data: CITIZENS.map((c) => ({ ...c, dateOfBirth: parseDateOnly(c.dateOfBirth) })) });

  // MOI existing root records (C, D, E) — registered at birth
  const areaParent = new Map<string, string | null>(ADMIN_AREAS.map((a) => [a.code, a.parentCode]));
  for (const r of s.records) {
    const districtCode = areaParent.get(r.communeCode)!;
    const provinceCode = areaParent.get(districtCode)!;
    const issuedAt = new Date(Date.parse(`${r.dateOfBirth}T03:00:00Z`) + 3 * 86_400_000);
    const allocated = await allocateRootRecordId(moi, r.communeCode, Number(r.dateOfBirth.slice(0, 4)));
    if (allocated !== r.rootRecordId) throw new Error(`fixture id mismatch ${allocated} != ${r.rootRecordId}`);
    const fields = {
      nameKh: r.nameKh,
      nameLatin: r.nameLatin,
      sex: r.sex,
      dateOfBirth: parseDateOnly(r.dateOfBirth),
      lunarDateOfBirth: computeLunarDate(r.dateOfBirth),
      provinceCode,
      districtCode,
      communeCode: r.communeCode,
      placeOfBirthCode: r.placeOfBirthCode,
      motherNid: r.motherNid,
      fatherNid: r.fatherNid,
    };
    const reg = await moi.registration.create({
      data: { ...fields, hospitalId: r.hospitalId, status: 'CONFIRMED', rootRecordId: r.rootRecordId, confirmedByNid: r.motherNid, confirmedAt: issuedAt },
    });
    await moi.rootRecord.create({
      data: { ...fields, rootRecordId: r.rootRecordId, registrationId: reg.id, hospitalId: r.hospitalId, qrTokenId: randomToken(12), issuedAt },
    });
  }

  // CamDigiKey accounts: adults by NID, 15+ young people by rootRecordId
  await cdk.user.createMany({
    data: [
      ...CITIZENS.map((c) => ({ id: `U-${c.nid}`, nid: c.nid, nameKh: c.nameKh, nameLatin: c.nameLatin, dateOfBirth: parseDateOnly(c.dateOfBirth) })),
      ...s.records
        .filter((r) => r.ownAccount)
        .map((r) => ({ id: `U-${r.key}-${r.rootRecordId}`, rootRecordId: r.rootRecordId, nameKh: r.nameKh, nameLatin: r.nameLatin, dateOfBirth: parseDateOnly(r.dateOfBirth) })),
    ],
  });

  // MOEYS schools
  await moeys.school.createMany({ data: SCHOOLS });

  console.log(
    `institutions seeded: ${ADMIN_AREAS.length} admin areas, ${HOSPITALS.length} hospitals, ${SCHOOLS.length} schools, ${CITIZENS.length} citizens, ` +
      `root records ${s.records.map((r) => `${r.key}=${r.rootRecordId}`).join(' ')}`,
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
