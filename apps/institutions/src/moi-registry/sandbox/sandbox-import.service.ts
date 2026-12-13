import { Injectable } from '@nestjs/common';
import { features } from '@rr/shared';
import { apiError } from '../../common/api-error';
import { MoiPrisma } from '../moi-prisma.service';
import { MoiService, type ParentNames } from '../moi.service';
import { SandboxClient } from './sandbox-client';
import {
  type ImportNote,
  type OurArea,
  type SbxBirthNotice,
  type SbxFacility,
  type SbxGeoArea,
  type SbxHousehold,
  type SbxIdentityDocument,
  type SbxList,
  type SbxPerson,
  type SbxResidence,
  type SbxServiceApplication,
  type SbxServiceDefinition,
  SANDBOX_REQUEST_CHANNEL,
  draftInput,
  matchArea,
  noticeOf,
  registerRow,
  requesterRole,
  resolveParents,
  sandboxNid,
  sandboxRef,
  validNationalId,
} from './sandbox-mapping';

const V1 = { moh: '/moh/open-api/v1', moi: '/moi/open-api/v1', mop: '/mop/open-api/v1' };

/**
 * MoI imports a reported birth from the CamDX Hackathon sandbox (read-only, fictional) and makes the commune's draft
 * from it, exactly as for a notice pulled from our own MoH: same checks, same editor, same confirmation.
 * Off unless SANDBOX_ENABLED=true and SANDBOX_API_TOKEN is set (features().camdxSandbox).
 */
@Injectable()
export class SandboxImportService {
  constructor(
    private readonly db: MoiPrisma,
    private readonly moi: MoiService,
  ) {}

  status() {
    return { enabled: features().camdxSandbox };
  }

  private client(): SandboxClient {
    if (!features().camdxSandbox) throw apiError(404, 'SANDBOX_DISABLED', 'The CamDX sandbox import is off (SANDBOX_ENABLED=true and SANDBOX_API_TOKEN in the root .env, then restart)');
    return new SandboxClient();
  }

  /** All pages of a sandbox list (the sandbox caps `limit` at 100). */
  private async all<T>(sbx: SandboxClient, path: string, query: Record<string, string> = {}): Promise<T[]> {
    const out: T[] = [];
    for (let offset = 0; ; offset += 100) {
      const page = await sbx.get<SbxList<T>>(path, { ...query, limit: 100, offset });
      out.push(...page.items);
      if (!page.items.length || out.length >= page.total) return out;
    }
  }

  /**
   * Birth registration requests made in the sandbox (MoI service-applications for a BIRTH service) that are SUBMITTED:
   * a parent asked, and the commune has not decided yet. With the child, the parent who asked, and the birth notice.
   */
  async listRequests() {
    const sbx = this.client();
    const services = await this.all<SbxServiceDefinition>(sbx, `${V1.moi}/service-definitions`, { service_type: 'BIRTH' });
    const birthServices = new Map(services.map((d) => [d.id, d]));
    const birthApps = (await this.all<SbxServiceApplication>(sbx, `${V1.moi}/service-applications`)).filter((a) => birthServices.has(a.service_id));
    const byStatus: Record<string, number> = {};
    for (const a of birthApps) byStatus[a.status] = (byStatus[a.status] ?? 0) + 1;
    const submitted = birthApps.filter((a) => a.status === 'SUBMITTED');
    const refs = submitted.map(noticeOf).filter((n): n is string => !!n).map(sandboxRef);
    const imported = new Map((await this.db.registration.findMany({ where: { notificationRef: { in: refs } } })).map((r) => [r.notificationRef, r]));
    const name = (p: SbxPerson) => ({ nameKh: [p.last_name_kh, p.first_name_kh].filter(Boolean).join(' '), nameEn: p.full_name ?? '', gender: p.gender });
    const requests = [];
    for (const a of submitted) {
      const noticeId = noticeOf(a);
      const [applicant, child, notice] = await Promise.all([
        sbx.get<SbxPerson>(`${V1.moi}/people/${a.applicant_id}`),
        a.related_person_id ? sbx.get<SbxPerson>(`${V1.moi}/people/${a.related_person_id}`) : Promise.resolve(null),
        noticeId ? sbx.get<SbxBirthNotice>(`${V1.moh}/birth-notices/${noticeId}`) : Promise.resolve(null),
      ]);
      const [area, facility] = notice
        ? await Promise.all([sbx.get<SbxGeoArea>(`${V1.mop}/geo-areas/${notice.area_id}`), sbx.get<SbxFacility>(`${V1.moh}/facilities/${notice.facility_id}`)])
        : [null, null];
      const reg = noticeId ? imported.get(sandboxRef(noticeId)) : undefined;
      requests.push({
        applicationId: a.id,
        serviceName: birthServices.get(a.service_id)?.service_name ?? a.service_id,
        submittedAt: a.submitted_at ?? null,
        status: a.status,
        applicant: name(applicant),
        child: child ? name(child) : null,
        noticeId,
        birthDate: notice?.birth_date ?? null,
        areaKh: area?.name_kh ?? null,
        areaEn: area?.name_en ?? null,
        facilityName: facility?.facility_name ?? null,
        registrationId: reg?.id ?? null,
        registrationStatus: reg?.status ?? null,
      });
    }
    return { total: birthApps.length, submitted: submitted.length, byStatus, requests, calls: sbx.calls };
  }

  /** The sandbox area and its parents (village?, commune, district, province). */
  private async areaChain(sbx: SandboxClient, areaId: string): Promise<SbxGeoArea[]> {
    const chain = [await sbx.get<SbxGeoArea>(`${V1.mop}/geo-areas/${areaId}`)];
    while (chain.length < 4 && chain[chain.length - 1].parent_code) {
      const up = await sbx.get<SbxList<SbxGeoArea>>(`${V1.mop}/geo-areas`, { code: chain[chain.length - 1].parent_code! });
      if (!up.items[0]) break;
      chain.push(up.items[0]);
    }
    return chain;
  }

  /**
   * Import a SUBMITTED birth request: its birth notice becomes our draft (as below), and the parent who asked is
   * recorded as the requester (channel CAMDX_SANDBOX), like a request made in our citizen portal.
   */
  async importRequest(applicationId: string) {
    const sbx = this.client();
    const app = await sbx.get<SbxServiceApplication>(`${V1.moi}/service-applications/${encodeURIComponent(applicationId)}`);
    const service = await sbx.get<SbxServiceDefinition>(`${V1.moi}/service-definitions/${app.service_id}`);
    if (service.service_type !== 'BIRTH') throw apiError(422, 'SANDBOX_NOT_A_BIRTH_REQUEST', `${app.id} is a ${service.service_type} request, not a birth registration`, { calls: sbx.calls });
    const noticeId = noticeOf(app);
    const existingRef = noticeId ? sandboxRef(noticeId) : null;
    const existing = existingRef ? await this.db.registration.findUnique({ where: { notificationRef: existingRef } }) : null;
    if (existing) return { registrationId: existing.id, alreadyImported: true, notes: [], calls: sbx.calls, application: this.appView(app) };
    if (app.status !== 'SUBMITTED') throw apiError(409, 'SANDBOX_REQUEST_NOT_SUBMITTED', `${app.id} is ${app.status} in the sandbox: only a submitted request waits for the commune`, { calls: sbx.calls });
    if (!noticeId) throw apiError(422, 'SANDBOX_NO_BIRTH_NOTICE', `${app.id} names no birth notice: the commune would register it at the counter (declaration)`, { calls: sbx.calls });
    return this.importNotice(sbx, noticeId, app);
  }

  private appView(a: SbxServiceApplication) {
    return { id: a.id, status: a.status, applicantId: a.applicant_id, submittedAt: a.submitted_at ?? null };
  }

  private async importNotice(sbx: SandboxClient, noticeId: string, app: SbxServiceApplication) {
    const notice = await sbx.get<SbxBirthNotice>(`${V1.moh}/birth-notices/${encodeURIComponent(noticeId)}`);
    const ref = sandboxRef(notice.id);
    const existing = await this.db.registration.findUnique({ where: { notificationRef: ref } });
    if (existing) return { registrationId: existing.id, alreadyImported: true, notes: [], calls: sbx.calls, application: this.appView(app) };

    // Not registered yet, in the sandbox either (its own civil records): otherwise it is a duplicate, not a new birth.
    const dup = await sbx.get<SbxList<{ id: string }>>(`${V1.moi}/civil-records`, { birth_notice_id: notice.id });
    if (notice.status !== 'REPORTED' || dup.items.length) {
      throw apiError(409, 'SANDBOX_ALREADY_REGISTERED', `${notice.id} is ${notice.status} in the sandbox${dup.items.length ? ` and already has civil record ${dup.items[0].id}` : ''}: nothing to register`, { calls: sbx.calls });
    }

    const [child, parent, facility] = await Promise.all([
      sbx.get<SbxPerson>(`${V1.moi}/people/${notice.child_id}`),
      sbx.get<SbxPerson>(`${V1.moi}/people/${notice.parent_id}`),
      sbx.get<SbxFacility>(`${V1.moh}/facilities/${notice.facility_id}`),
    ]);
    const residences = await sbx.get<SbxList<SbxResidence>>(`${V1.moi}/residences`, { person_id: parent.id, status: 'ACTIVE' });
    const residence = residences.items[0] ?? null;
    const household = residence ? await sbx.get<SbxHousehold>(`${V1.moi}/households/${residence.household_id}`) : null;
    const members = household
      ? await Promise.all(household.member_ids.filter((id) => id !== parent.id && id !== child.id).map((id) => sbx.get<SbxPerson>(`${V1.moi}/people/${id}`)))
      : [];
    const parents = resolveParents(notice, parent, household, members);
    const notes: ImportNote[] = [...parents.notes];

    const ours = (await this.db.adminArea.findMany()) as OurArea[];
    const homeChain = await this.areaChain(sbx, residence?.area_id ?? notice.area_id);
    const home = matchArea(homeChain, ours);
    const deliveryChain = facility.area_id === (residence?.area_id ?? notice.area_id) ? homeChain : await this.areaChain(sbx, facility.area_id);
    if (!home) {
      const names = homeChain.map((a) => `${a.name_kh} (${a.name_en})`).join(', ');
      throw apiError(422, 'SANDBOX_AREA_UNMAPPED', `No commune in our admin-area list matches the family's residence in the sandbox: ${names}`, { calls: sbx.calls });
    }
    const delivery = matchArea(deliveryChain, ours) ?? home;
    if (!residence) notes.push({ code: 'RESIDENCE_FROM_NOTICE', message: 'The parent has no active residence in the sandbox: the birth area of the notice is used as the residence' });
    if (home.villageAssumed) notes.push({ code: 'VILLAGE_ASSUMED', message: `The sandbox gives the commune only: village ${home.villageCode} is assumed, the clerk can change it` });
    notes.push({ code: 'FACILITY_FROM_SANDBOX', message: `Delivered at ${facility.facility_name} (${facility.facility_type}, sandbox ${facility.id}); not on the record` });

    // The parents go into our mock national ID register (ID number 8 + person number), so the usual checks apply.
    const nids: { mother: string | null; father: string | null } = { mother: null, father: null };
    const withoutId: { mother?: ParentNames; father?: ParentNames } = {};
    for (const role of ['mother', 'father'] as const) {
      const p = parents[role];
      if (!p) continue;
      const docs = await sbx.get<SbxList<SbxIdentityDocument>>(`${V1.moi}/identity-documents`, { person_id: p.id, document_type: 'NATIONAL_ID' });
      const card = validNationalId(docs.items, p.id);
      if (!card) {
        withoutId[role] = {
          lastNameKh: p.last_name_kh ?? '',
          firstNameKh: p.first_name_kh ?? '',
          lastNameEn: (p.last_name_en ?? '').toUpperCase(),
          firstNameEn: (p.first_name_en ?? '').toUpperCase(),
          dob: p.dob,
        };
        notes.push({ code: 'PARENT_NO_VALID_ID', message: `${p.full_name ?? p.id} (${role}) has no valid national ID card in the sandbox: names and date of birth filled in, no ID number` });
        continue;
      }
      const row = registerRow(p, card, home);
      await this.db.nationalIdCitizen.upsert({ where: { nid: row.nid }, create: row, update: row });
      nids[role] = row.nid;
      notes.push({ code: 'PARENT_MAPPED', message: `${p.full_name ?? p.id} (${role}): sandbox ${p.id}, card ${card.document_ref} → ID number ${sandboxNid(p.id)} in our register` });
    }

    const draft = await this.moi.createDraft(draftInput({ notice, child, motherNid: nids.mother, fatherNid: nids.father, home, delivery }), withoutId);

    // The parent who asked in the sandbox is the requester, as for a request in our portal (they keep their ID number).
    const role = requesterRole(app.applicant_id, parents);
    if (role && nids[role]) {
      await this.db.registration.update({
        where: { id: draft.registrationId },
        data: { requestedByNid: nids[role], requestedAt: new Date(app.submitted_at ?? Date.now()), requestChannel: SANDBOX_REQUEST_CHANNEL },
      });
      notes.unshift({ code: 'REQUESTED_BY', message: `Requested by the ${role} in the CamDX sandbox (${app.id}, submitted ${app.submitted_at ?? '?'})` });
    } else {
      notes.unshift({
        code: 'REQUESTER_NOT_RECORDED',
        message: role
          ? `${app.id} was made by the ${role}, who has no ID number here: the requester is not recorded`
          : `${app.id} was made by ${app.applicant_id}, who is neither parent on the draft: the requester is not recorded`,
      });
    }
    return { registrationId: draft.registrationId, alreadyImported: false, notes, calls: sbx.calls, application: this.appView(app) };
  }
}
