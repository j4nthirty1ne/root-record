import { Body, Controller, Get, HttpCode, Injectable, Logger, Module, OnModuleDestroy, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiProperty, ApiPropertyOptional, ApiSecurity, ApiTags } from '@nestjs/swagger';
import {
  CHOOSE_FAMILY_BOOK_TASK,
  CREATE_FAMILY_BOOK_TASK,
  ErrorCode,
  FAMILY_RELATIONSHIP,
  FamilyBookMemberAddRequest,
  FamilyBookMemberAddResult,
  ServiceCode,
  dateOnly,
  parseDateOnly,
} from '@rr/shared';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Matches, Min, ValidateNested } from 'class-validator';
import { apiError } from '../common/api-error';
import { FamilyBookAddResultDto, FamilyBookDto, FamilyBookEvidenceDto, FamilyBookMemberDto } from '../common/api-docs';
import { GatewayRequest, GatewayRequestGuard, GatewayRequestInfo } from '../common/gateway-request.guard';
import { IsKidc, KIDC_DESCRIPTION, KIDC_EXAMPLE } from '../common/is-kidc';
import { pgAdapter } from '../common/prisma-adapter';
import { chooseFamilyBook, HOLDER_RELATIONSHIPS, nextSeq } from './family-book.rules';
import { Prisma, PrismaClient, type FamilyBook, type FamilyBookMember, type Household, type PendingTask, type ResidenceBook } from './generated/prisma/client';

@Injectable()
export class PolicePrisma extends PrismaClient implements OnModuleDestroy {
  constructor() {
    super({ adapter: pgAdapter() });
  }
  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}

const NID = /^\d{9}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const json = (v: unknown) => v as Prisma.InputJsonValue;

// ── request DTOs (what MOI may send: nothing else is accepted) ───────────────
class BirthRecordRefInDto {
  @ApiProperty({ example: '120101' }) @Matches(/^\d{6}$/) communeCode!: string;
  @ApiProperty({ example: '01/2026' }) @IsString() @IsNotEmpty() registerBookNo!: string;
  @ApiProperty({ example: '0001' }) @IsString() @IsNotEmpty() certificateNo!: string;
  @ApiProperty({ example: 1, description: 'Birth record version (kept as evidence)' }) @IsInt() @Min(1) version!: number;
}

/**
 * Field minimisation: the record reference, the KIDC, the child's name, sex and date of birth, the parents' ID
 * numbers. Any other field (informant, occupation, place of birth…) is rejected with 400.
 */
class FamilyBookMemberAddDto implements FamilyBookMemberAddRequest {
  @ApiProperty({ type: BirthRecordRefInDto }) @ValidateNested() @Type(() => BirthRecordRefInDto) recordRef!: BirthRecordRefInDto;
  @ApiProperty({ example: KIDC_EXAMPLE, description: KIDC_DESCRIPTION }) @IsKidc() kidc!: string;
  @ApiProperty({ example: 'កែវ' }) @IsString() @IsNotEmpty() lastNameKh!: string;
  @ApiProperty({ example: 'សុវណ្ណ' }) @IsString() @IsNotEmpty() firstNameKh!: string;
  @ApiProperty({ example: 'KEO' }) @IsString() @IsNotEmpty() lastNameEn!: string;
  @ApiProperty({ example: 'SOVANN' }) @IsString() @IsNotEmpty() firstNameEn!: string;
  @ApiProperty({ enum: ['M', 'F'] }) @IsIn(['M', 'F']) gender!: 'M' | 'F';
  @ApiProperty({ example: '2026-12-10' }) @Matches(DATE) dob!: string;
  @ApiPropertyOptional({ type: String, nullable: true, example: '100000001' }) @IsOptional() @Matches(NID) motherNid!: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, example: '100000002' }) @IsOptional() @Matches(NID) fatherNid!: string | null;
}

// ── office responses ──────────────────────────────────────────────────────
class FamilyBookSummaryDto {
  @ApiProperty({ example: 'FB-120101-0035' }) bookNo!: string;
  @ApiProperty({ example: 'កែវ រិទ្ធី' }) headNameKh!: string;
  @ApiProperty({ example: 'KEO RITHY' }) headNameEn!: string;
  @ApiProperty() addressKh!: string;
  @ApiProperty({ example: '120101' }) communeCode!: string;
  @ApiProperty() memberCount!: number;
  @ApiProperty({ type: String, nullable: true, description: 'When a line was last added from MOI over CamDX' }) lastMoiAddAt!: string | null;
}

class TaskChildDto {
  @ApiProperty() kidc!: string;
  @ApiProperty() lastNameKh!: string;
  @ApiProperty() firstNameKh!: string;
  @ApiProperty() lastNameEn!: string;
  @ApiProperty() firstNameEn!: string;
  @ApiProperty({ enum: ['M', 'F'] }) gender!: 'M' | 'F';
  @ApiProperty() dob!: string;
}

class PendingTaskDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: ['CREATE_FAMILY_BOOK', 'CHOOSE_FAMILY_BOOK'] }) type!: string;
  @ApiProperty({ example: 'ត្រូវបង្កើតសៀវភៅគ្រួសារ' }) titleKh!: string;
  @ApiProperty({ type: TaskChildDto }) child!: TaskChildDto;
  @ApiProperty({ type: [String], example: ['100000003'] }) parentNids!: string[];
  @ApiProperty({ type: FamilyBookEvidenceDto }) evidence!: FamilyBookEvidenceDto;
  @ApiProperty({ enum: ['OPEN', 'DONE'] }) status!: string;
  @ApiProperty() createdAt!: string;
}

class TaskQuery {
  @ApiPropertyOptional({ enum: ['OPEN', 'DONE'] }) @IsOptional() @IsIn(['OPEN', 'DONE']) status?: string;
}

class BookQuery {
  @ApiPropertyOptional({ description: 'Book number, ID number, KIDC or a name (Khmer or Latin)' }) @IsOptional() @IsString() q?: string;
}

type BookWithAll = FamilyBook & { household: Household & { residenceBooks: ResidenceBook[] }; members: FamilyBookMember[] };
const BOOK_INCLUDE = { household: { include: { residenceBooks: true } }, members: { orderBy: { seq: 'asc' } } } as const;

@Injectable()
export class CommunePoliceService {
  private readonly log = new Logger('COMMUNE_POLICE');
  constructor(private readonly db: PolicePrisma) {}

  /**
   * MOI registered a birth: add the child to the family book the parents hold, with the birth record (and its
   * version) as evidence. No book → a pending task for the police post, never an error.
   */
  async addMember(dto: FamilyBookMemberAddDto, gw: GatewayRequestInfo, retry = true): Promise<FamilyBookMemberAddResult> {
    const evidence: FamilyBookEvidenceDto = {
      service: ServiceCode.familyBookMemberAdd,
      client: gw.client,
      gatewayRequestId: gw.requestId,
      recordRef: { ...dto.recordRef },
      receivedAt: new Date().toISOString(),
    };
    const existing = await this.db.familyBookMember.findFirst({ where: { kidc: dto.kidc }, include: { familyBook: true } });
    if (existing) {
      return { status: 'ALREADY_MEMBER', familyBookNo: existing.familyBook.bookNo, seq: existing.seq, relationship: existing.relationship, task: null };
    }
    const parentNids = [dto.motherNid, dto.fatherNid].filter((n): n is string => !!n);
    const lines = await this.db.familyBookMember.findMany({ where: { nid: { in: parentNids } }, select: { familyBookId: true } });
    const books = await this.db.familyBook.findMany({ where: { id: { in: [...new Set(lines.map((l) => l.familyBookId))] } }, include: { members: true } });
    const choice = chooseFamilyBook(books, parentNids);
    if (choice.kind !== 'BOOK') {
      return this.openTask(choice.kind === 'NONE' ? CREATE_FAMILY_BOOK_TASK : CHOOSE_FAMILY_BOOK_TASK, dto, parentNids, evidence);
    }

    const book = books.find((b) => b.bookNo === choice.bookNo)!;
    try {
      const line = await this.db.$transaction(async (tx) => {
        const created = await tx.familyBookMember.create({
          data: {
            familyBookId: book.id,
            seq: nextSeq(book.members),
            relationship: FAMILY_RELATIONSHIP.CHILD,
            kidc: dto.kidc,
            lastNameKh: dto.lastNameKh,
            firstNameKh: dto.firstNameKh,
            lastNameEn: dto.lastNameEn,
            firstNameEn: dto.firstNameEn,
            gender: dto.gender,
            dob: parseDateOnly(dto.dob),
            source: 'MOI',
            evidence: json(evidence),
          },
        });
        await tx.familyBook.update({ where: { id: book.id }, data: { updatedAt: new Date() } });
        // A task opened earlier for this child (no book then) is done now.
        await tx.pendingTask.updateMany({ where: { kidc: dto.kidc, status: 'OPEN' }, data: { status: 'DONE', doneAt: new Date() } });
        return created;
      });
      this.log.log(`family book ${book.bookNo}: line ${line.seq} ${FAMILY_RELATIONSHIP.CHILD} added from MOI (record v${dto.recordRef.version})`);
      return { status: 'ADDED', familyBookNo: book.bookNo, seq: line.seq, relationship: line.relationship, task: null };
    } catch (err) {
      // Two calls at once: the other one took the line number or added the child. Look again, once.
      if (retry && err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return this.addMember(dto, gw, false);
      throw err;
    }
  }

  private async openTask(
    t: { type: string; titleKh: string },
    dto: FamilyBookMemberAddDto,
    parentNids: string[],
    evidence: FamilyBookEvidenceDto,
  ): Promise<FamilyBookMemberAddResult> {
    const data = { titleKh: t.titleKh, request: json({ ...dto }), parentNids, evidence: json(evidence), status: 'OPEN', doneAt: null };
    const task = await this.db.pendingTask.upsert({
      where: { type_kidc: { type: t.type, kidc: dto.kidc } },
      create: { type: t.type, kidc: dto.kidc, ...data },
      update: data,
    });
    this.log.log(`child ${dto.kidc} (parents ${parentNids.join(', ') || 'not named'}): task "${t.titleKh}" (${task.id})`);
    return { status: 'PENDING_TASK', familyBookNo: null, seq: null, relationship: null, task: { id: task.id, type: task.type, titleKh: task.titleKh } };
  }

  /** The book the holder (head of family or spouse) keeps: for the citizen portal to show the holder only. */
  async holderBook(nid: string): Promise<FamilyBookDto> {
    const line = await this.db.familyBookMember.findFirst({ where: { nid, relationship: { in: [...HOLDER_RELATIONSHIPS] } }, orderBy: { addedAt: 'desc' } });
    if (!line) throw apiError(404, ErrorCode.NOT_FOUND, `No family book is held by ${nid}`);
    return this.view(await this.db.familyBook.findUniqueOrThrow({ where: { id: line.familyBookId }, include: BOOK_INCLUDE }));
  }

  // ── police post screens ────────────────────────────────────────────────
  async listBooks(q: string | undefined): Promise<FamilyBookSummaryDto[]> {
    const books = await this.db.familyBook.findMany({ include: BOOK_INCLUDE, orderBy: { updatedAt: 'desc' } });
    const needle = q?.trim().toLowerCase();
    const matches = (b: BookWithAll) =>
      !needle ||
      b.bookNo.toLowerCase() === needle ||
      b.members.some(
        (m) =>
          m.nid === needle ||
          m.kidc === needle ||
          `${m.lastNameKh} ${m.firstNameKh}`.includes(needle) ||
          `${m.lastNameEn} ${m.firstNameEn}`.toLowerCase().includes(needle),
      );
    return books.filter(matches).map((b) => {
      const head = b.members.find((m) => m.relationship === FAMILY_RELATIONSHIP.HEAD) ?? b.members[0];
      const fromMoi = b.members.filter((m) => m.source === 'MOI').map((m) => m.addedAt.getTime());
      return {
        bookNo: b.bookNo,
        headNameKh: head ? `${head.lastNameKh} ${head.firstNameKh}` : '',
        headNameEn: head ? `${head.lastNameEn} ${head.firstNameEn}` : '',
        addressKh: b.household.addressKh,
        communeCode: b.household.communeCode,
        memberCount: b.members.length,
        lastMoiAddAt: fromMoi.length ? new Date(Math.max(...fromMoi)).toISOString() : null,
      };
    });
  }

  async book(bookNo: string): Promise<FamilyBookDto> {
    const b = await this.db.familyBook.findUnique({ where: { bookNo }, include: BOOK_INCLUDE });
    if (!b) throw apiError(404, ErrorCode.NOT_FOUND, `Family book ${bookNo} not found`);
    return this.view(b);
  }

  async tasks(status: string | undefined): Promise<PendingTaskDto[]> {
    const rows = await this.db.pendingTask.findMany({ where: status ? { status } : {}, orderBy: { createdAt: 'desc' } });
    return rows.map((t) => this.taskView(t));
  }

  private taskView(t: PendingTask): PendingTaskDto {
    const r = t.request as unknown as FamilyBookMemberAddRequest;
    return {
      id: t.id,
      type: t.type,
      titleKh: t.titleKh,
      child: { kidc: t.kidc, lastNameKh: r.lastNameKh, firstNameKh: r.firstNameKh, lastNameEn: r.lastNameEn, firstNameEn: r.firstNameEn, gender: r.gender, dob: r.dob },
      parentNids: t.parentNids,
      evidence: t.evidence as unknown as FamilyBookEvidenceDto,
      status: t.status,
      createdAt: t.createdAt.toISOString(),
    };
  }

  private view(b: BookWithAll): FamilyBookDto {
    return {
      bookNo: b.bookNo,
      issuedAt: dateOnly(b.issuedAt),
      issuedBy: b.issuedBy,
      updatedAt: b.updatedAt.toISOString(),
      household: { id: b.household.id, communeCode: b.household.communeCode, villageCode: b.household.villageCode, addressKh: b.household.addressKh },
      residenceBookNo: b.household.residenceBooks[0]?.bookNo ?? null,
      members: b.members.map(
        (m): FamilyBookMemberDto => ({
          seq: m.seq,
          relationship: m.relationship,
          nid: m.nid,
          kidc: m.kidc,
          lastNameKh: m.lastNameKh,
          firstNameKh: m.firstNameKh,
          lastNameEn: m.lastNameEn,
          firstNameEn: m.firstNameEn,
          gender: m.gender as 'M' | 'F',
          dob: dateOnly(m.dob),
          source: m.source as 'COUNTER' | 'MOI',
          evidence: (m.evidence as unknown as FamilyBookEvidenceDto | null) ?? null,
          addedAt: m.addedAt.toISOString(),
        }),
      ),
    };
  }
}

/** Provider side of CamDX: only reachable through the gateway, and only by the member each service is for. */
@ApiTags('commune-police')
@Controller('commune-police/family-books')
export class FamilyBookGatewayController {
  constructor(private readonly svc: CommunePoliceService) {}

  @Post('members')
  @HttpCode(200)
  @UseGuards(GatewayRequestGuard)
  @ApiSecurity('gateway-signature')
  @ApiOperation({
    summary: '[gateway only, MOI] family-book-member-add: add a newly registered child to the family book the parents hold',
    description: 'No family book for the parents → a pending task "ត្រូវបង្កើតសៀវភៅគ្រួសារ" for the police post (status PENDING_TASK), not an error.',
  })
  @ApiOkResponse({ type: FamilyBookAddResultDto })
  addMember(@Body() dto: FamilyBookMemberAddDto, @Req() req: GatewayRequest) {
    if (!req.gateway?.client.includes('/MOI/')) {
      throw apiError(403, ErrorCode.ACCESS_DENIED, 'Only MOI (the birth record owner) may add a child from a birth record');
    }
    return this.svc.addMember(dto, req.gateway);
  }

  @Get('holder/:nid')
  @UseGuards(GatewayRequestGuard)
  @ApiSecurity('gateway-signature')
  @ApiOperation({ summary: '[gateway only, citizen portal] family-book-get: the family book the signed-in holder keeps (head of family or spouse)' })
  @ApiOkResponse({ type: FamilyBookDto })
  holderBook(@Param('nid') nid: string, @Req() req: GatewayRequest) {
    if (!req.gateway?.client.includes('/PORTAL/')) {
      throw apiError(403, ErrorCode.ACCESS_DENIED, 'Only the citizen portal may show a family book to its holder');
    }
    return this.svc.holderBook(nid);
  }
}

/** The police post's own screens (its staff, not other institutions). */
@ApiTags('commune-police')
@Controller('commune-police/office')
export class CommunePoliceOfficeController {
  constructor(private readonly svc: CommunePoliceService) {}

  @Get('family-books')
  @ApiOperation({ summary: 'Family books at the police post, most recently changed first; q = book no., ID number, KIDC or name' })
  @ApiOkResponse({ type: [FamilyBookSummaryDto] })
  list(@Query() q: BookQuery) {
    return this.svc.listBooks(q.q);
  }

  @Get('family-books/:bookNo')
  @ApiOperation({ summary: 'One family book with every line and where it came from' })
  @ApiOkResponse({ type: FamilyBookDto })
  book(@Param('bookNo') bookNo: string) {
    return this.svc.book(bookNo);
  }

  @Get('tasks')
  @ApiOperation({ summary: 'Pending work, e.g. "ត្រូវបង្កើតសៀវភៅគ្រួសារ" when a newborn’s parents have no family book' })
  @ApiOkResponse({ type: [PendingTaskDto] })
  tasks(@Query() q: TaskQuery) {
    return this.svc.tasks(q.status);
  }
}

@Module({ controllers: [FamilyBookGatewayController, CommunePoliceOfficeController], providers: [PolicePrisma, CommunePoliceService] })
export class CommunePoliceModule {}
