import { Injectable, Logger } from '@nestjs/common';
import {
  type CorrectionRequestStatus,
  ErrorCode,
  MemberCode,
  type NotificationKind,
  OPEN_CORRECTION_REQUEST_STATUSES,
  type Place,
  ServiceCode,
  isOpenCorrectionRequest,
  isPortalCorrectionType,
} from '@rr/shared';
import { apiError } from '../common/api-error';
import { GatewayClient } from '../common/gateway-client';
import { type CorrectionRequest, Prisma } from './generated/prisma/client';
import { MoiPrisma } from './moi-prisma.service';
import { MoiService } from './moi.service';

const json = (v: unknown) => v as Prisma.InputJsonValue;

export type CorrectionRequesterRole = 'GUARDIAN' | 'SUBJECT';

export interface CorrectionRequestInput {
  rootRecordId: string;
  type: string;
  changes: Record<string, unknown>;
  reason: string;
  /** The ID number of the person asking, from their portal session (CamDigiKey verified it), never from a browser. */
  requesterNid: string;
  requesterRole: CorrectionRequesterRole;
}

/** The details a family may ask to correct, as on the record now (the portal shows them next to the new value). */
export interface CorrectableDetails {
  lastNameKh: string;
  firstNameKh: string;
  lastNameEn: string;
  firstNameEn: string;
  dob: string;
  placeOfBirthCode: string;
  placeOfBirth: Place;
}

const NOTIFY: Partial<Record<CorrectionRequestStatus, NotificationKind>> = {
  APPLIED: 'CORRECTION_APPLIED',
  DOCUMENTS_REQUESTED: 'CORRECTION_DOCUMENTS_REQUESTED',
  REFUSED: 'CORRECTION_REFUSED',
};

/**
 * Flow 5 (MoI must provide; mocked here): a correction requested in the citizen portal. The portal sends who asks and
 * in which role; MoI checks that against the record (a parent on it, or the person holding the ID card linked to it),
 * checks the change with the same rules as the commune's own corrections (clerical only: no court decision through the
 * portal), and keeps the request for a commune clerk, who always decides. The applied correction is an ordinary one:
 * a new version, holders told by field name and pulling the values, an issued ID card flagged.
 */
@Injectable()
export class CorrectionRequestService {
  private readonly log = new Logger('MOI corrections');
  private readonly gateway = new GatewayClient(MemberCode.MOI);

  constructor(
    private readonly db: MoiPrisma,
    private readonly moi: MoiService,
  ) {}

  /** Check who asks and what: the old → new values, as the clerk would preview them. Nothing is stored. */
  async preview(input: CorrectionRequestInput) {
    if (!isPortalCorrectionType(input.type)) {
      throw apiError(
        422,
        'NOT_IN_PORTAL',
        'Only the spelling of the name (Khmer or Latin), the date of birth and the place of birth can be asked for in the portal; other corrections are made at the commune office',
      );
    }
    const g = await this.moi.guardians(input.rootRecordId);
    if (input.requesterRole === 'GUARDIAN' && !g.guardians.some((p) => p.idNumber === input.requesterNid)) {
      throw apiError(403, ErrorCode.NOT_A_GUARDIAN, 'Only a parent on the birth record (or the person themself) may ask for a correction');
    }
    if (input.requesterRole === 'SUBJECT' && g.subjectNid !== input.requesterNid) {
      throw apiError(403, ErrorCode.ACCESS_DENIED, 'This ID number does not belong to the person on this record');
    }
    // The commune's own rules, without a court decision number: a change beyond them is refused (COURT_ORDER_REQUIRED).
    const checked = await this.moi.correct(input.rootRecordId, { type: input.type, changes: input.changes, reason: input.reason, requestedBy: `PORTAL:${input.requesterNid}` }, true);
    if (!('changedFields' in checked)) throw apiError(422, 'NOT_IN_PORTAL', 'A duplicate registration is handled at the commune office');
    return checked;
  }

  /** Keep the request for a commune clerk: one open request per record. */
  async request(input: CorrectionRequestInput) {
    const open = await this.db.correctionRequest.findFirst({ where: { rootRecordId: input.rootRecordId, status: { in: [...OPEN_CORRECTION_REQUEST_STATUSES] } } });
    if (open) throw apiError(409, 'ALREADY_REQUESTED', 'A correction of this record is already waiting for the commune');
    const checked = await this.preview(input);
    const saved = await this.db.correctionRequest.create({
      data: {
        rootRecordId: input.rootRecordId,
        correctionType: input.type,
        changes: json(input.changes),
        reason: input.reason,
        requesterNid: input.requesterNid,
        requesterRole: input.requesterRole,
        baseVersion: checked.version - 1,
        changedFields: checked.changedFields,
        before: json(checked.before),
        after: json(checked.after),
      },
    });
    return this.present(saved);
  }

  /** For the portal: the correctable details now and the requests of these records (the portal says which). */
  async list(kidcs: string[]) {
    const records = (
      await Promise.all(
        kidcs.map(async (kidc) => {
          try {
            const r = await this.moi.clerkRecord(kidc);
            if (r.status !== 'ACTIVE') return null;
            const current: CorrectableDetails = {
              lastNameKh: r.record.lastNameKh,
              firstNameKh: r.record.firstNameKh,
              lastNameEn: r.record.lastNameEn,
              firstNameEn: r.record.firstNameEn,
              dob: r.record.dob,
              placeOfBirthCode: r.internal.placeOfBirthCode,
              placeOfBirth: r.record.placeOfBirth,
            };
            return { kidc, version: r.version, current };
          } catch {
            return null;
          }
        }),
      )
    ).filter((r) => r !== null);
    const requests = await this.db.correctionRequest.findMany({ where: { rootRecordId: { in: kidcs } }, orderBy: { createdAt: 'desc' } });
    return { records, requests: requests.map((r) => this.present(r)) };
  }

  // ── the commune clerk ─────────────────────────────────────────────────────
  async clerkList(status?: string) {
    const statuses = status ? status.split(',') : [...OPEN_CORRECTION_REQUEST_STATUSES];
    const rows = await this.db.correctionRequest.findMany({ where: { status: { in: statuses } }, orderBy: { createdAt: 'asc' }, include: { record: true } });
    const nids = [...new Set(rows.map((r) => r.requesterNid))];
    const people = await this.db.nationalIdCitizen.findMany({ where: { nid: { in: nids } }, select: { nid: true, lastNameKh: true, firstNameKh: true, lastNameEn: true, firstNameEn: true } });
    const byNid = new Map(people.map((p) => [p.nid, p]));
    return {
      requests: rows.map((r) => {
        const p = byNid.get(r.requesterNid);
        return {
          ...this.present(r),
          person: { lastNameKh: r.record.lastNameKh, firstNameKh: r.record.firstNameKh, lastNameEn: r.record.lastNameEn, firstNameEn: r.record.firstNameEn },
          requester: { nid: r.requesterNid, role: r.requesterRole, nameKh: p ? `${p.lastNameKh} ${p.firstNameKh}` : null, nameEn: p ? `${p.lastNameEn} ${p.firstNameEn}` : null },
          currentVersion: r.record.version,
        };
      }),
    };
  }

  private async openRequest(id: string) {
    const r = await this.db.correctionRequest.findUnique({ where: { id } });
    if (!r) throw apiError(404, ErrorCode.NOT_FOUND, `No correction request ${id}`);
    if (!isOpenCorrectionRequest(r.status)) throw apiError(409, 'ALREADY_DECIDED', `This request was already ${r.status.toLowerCase()}`);
    return r;
  }

  /** Apply it: an ordinary correction (new version, holders told, an issued card flagged); the family is told. */
  async approve(id: string, clerk: string) {
    const r = await this.openRequest(id);
    const result = await this.moi.correct(r.rootRecordId, {
      type: r.correctionType,
      changes: r.changes as Record<string, unknown>,
      reason: `Requested in the citizen portal: ${r.reason}`,
      requestedBy: clerk,
    });
    const saved = await this.decide(r, 'APPLIED', clerk, null, result.version);
    return { request: saved, result };
  }

  /** Ask the family to bring documents to the commune office (uploading them is a future plan). */
  async askForDocuments(id: string, clerk: string, note: string) {
    const r = await this.openRequest(id);
    return this.decide(r, 'DOCUMENTS_REQUESTED', clerk, note, null);
  }

  async refuse(id: string, clerk: string, note: string) {
    const r = await this.openRequest(id);
    return this.decide(r, 'REFUSED', clerk, note, null);
  }

  private async decide(r: CorrectionRequest, status: CorrectionRequestStatus, clerk: string, note: string | null, appliedVersion: number | null) {
    const saved = await this.db.correctionRequest.update({
      where: { id: r.id },
      data: { status, clerkNote: note, decidedBy: clerk, decidedAt: new Date(), appliedVersion },
    });
    await this.tellFamily(r.rootRecordId, NOTIFY[status]!);
    return this.present(saved);
  }

  /** By record: the portal tells whoever decides for the person now (a parent, or the person from 15 with an account). */
  private async tellFamily(kidc: string, kind: NotificationKind) {
    try {
      await this.gateway.call({ method: 'POST', member: MemberCode.PORTAL, service: ServiceCode.notifyCitizen, body: { subjects: [kidc], kind, link: '/portal?correction=status' } });
    } catch (err) {
      this.log.warn(`notifyCitizen ${kind} failed: ${String(err)}`);
    }
  }

  private present(r: CorrectionRequest) {
    return {
      id: r.id,
      rootRecordId: r.rootRecordId,
      correctionType: r.correctionType,
      changes: r.changes as Record<string, unknown>,
      reason: r.reason,
      requesterRole: r.requesterRole as CorrectionRequesterRole,
      baseVersion: r.baseVersion,
      changedFields: r.changedFields,
      before: r.before as Record<string, unknown>,
      after: r.after as Record<string, unknown>,
      status: r.status as CorrectionRequestStatus,
      clerkNote: r.clerkNote,
      decidedAt: r.decidedAt?.toISOString() ?? null,
      appliedVersion: r.appliedVersion,
      createdAt: r.createdAt.toISOString(),
    };
  }
}

