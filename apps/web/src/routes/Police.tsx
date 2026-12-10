import { useQuery } from '@tanstack/react-query';
import { BookUser, ClipboardList, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { call, inst, type I } from '../api/client';
import { explain } from '../lib/errors';
import { fullNameEn, fullNameKh } from '../lib/fields';
import { usePrefs } from '../lib/prefs';
import { spotlightWhenReady } from '../lib/spotlight';
import { useLiveInterval } from '../realtime/ExchangeProvider';
import { Shell } from '../ui/Shell';
import { Badge, Card, Empty, Input, Notice, Spinner, cx } from '../ui/ui';
import { KhDate } from '../ui/widgets';

/** Relationship as written in the book (Khmer) → i18n key. */
const REL: Record<string, string> = { មេគ្រួសារ: 'head', ប្រពន្ធ: 'wife', ប្តី: 'husband', កូន: 'child' };
const FAMILY_BOOK_SERVICE = 'COMMUNE_POLICE/HOUSEHOLD_REGISTRY/family-book-member-add';
/** A line added from MOI this recently counts as "new" when no child is named in the URL. */
const NEW_FOR_MS = 24 * 3600_000;

/** "ពី MOI ✓ — មិនបាច់យកសំបុត្រកំណើតមក": the line was copied from the birth record over CamDX. */
function FromMoiBadge({ m }: { m: I['FamilyBookMemberDto'] }) {
  const { t } = useTranslation();
  const ev = m.evidence;
  const tip = ev
    ? t('police.evidenceTip', { cert: ev.recordRef.certificateNo, book: ev.recordRef.registerBookNo, version: ev.recordRef.version, request: ev.gatewayRequestId, service: FAMILY_BOOK_SERVICE })
    : '';
  return (
    <span
      className="inline-flex items-center rounded-full border border-emerald-300 bg-emerald-50 px-2 py-px text-xs font-semibold text-emerald-800"
      title={tip}
      aria-label={tip}
      data-testid="from-moi-badge"
      data-source="MOI"
    >
      {t('police.fromMoi')}
    </span>
  );
}

function MemberRow({ m, isNew }: { m: I['FamilyBookMemberDto']; isNew: boolean }) {
  const { t } = useTranslation();
  const { n } = usePrefs();
  const ev = m.evidence;
  return (
    <tr
      data-testid={isNew ? 'family-member-new' : 'family-member'}
      data-kidc={m.kidc ?? undefined}
      className={cx('border-t border-slate-100 align-top', isNew && 'bg-emerald-50 outline outline-2 -outline-offset-2 outline-emerald-400')}
    >
      <td className="px-2 py-2 font-mono text-slate-500">{n(m.seq)}</td>
      <td className="px-2 py-2">
        <div className="font-semibold">{fullNameKh(m)}</div>
        <div className="text-xs text-slate-500">{fullNameEn(m)}</div>
        {m.source === 'MOI' && (
          <div className="mt-1 space-y-0.5">
            <FromMoiBadge m={m} />
            {ev && (
              <div className="text-xs text-slate-500" data-testid="family-evidence">
                {t('police.evidence', { cert: n(ev.recordRef.certificateNo), book: ev.recordRef.registerBookNo, version: n(ev.recordRef.version) })}
              </div>
            )}
          </div>
        )}
      </td>
      <td className="whitespace-nowrap px-2 py-2">
        <span className={cx('font-semibold', m.relationship === 'កូន' && isNew && 'text-emerald-800')}>{t(`police.rel.${REL[m.relationship] ?? 'other'}`, { defaultValue: m.relationship })}</span>
      </td>
      <td className="px-2 py-2">{t(`common.sex_${m.gender}`)}</td>
      <td className="px-2 py-2">
        <KhDate date={m.dob} />
      </td>
      <td className="px-2 py-2 font-mono text-xs">
        {m.nid && <div title={t('police.nid')}>{m.nid}</div>}
        {m.kidc && <div title={t('common.kidcNote')}>KIDC {m.kidc}</div>}
      </td>
    </tr>
  );
}

/** One family book as the police post keeps it: cover details, then one line per person. */
export function FamilyBookView({ book, highlightKidc }: { book: I['FamilyBookDto']; highlightKidc?: string | null }) {
  const { t } = useTranslation();
  const { n } = usePrefs();
  const latestMoi = book.members.filter((m) => m.source === 'MOI').sort((a, b) => b.addedAt.localeCompare(a.addedAt))[0];
  const isNew = (m: I['FamilyBookMemberDto']) =>
    highlightKidc ? m.kidc === highlightKidc : m === latestMoi && Date.now() - Date.parse(m.addedAt) < NEW_FOR_MS;
  return (
    <div className="space-y-3" data-testid="family-book" data-book={book.bookNo}>
      <div className="rounded-xl border-2 border-orange-900/20 bg-orange-50/60 p-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="font-display text-lg font-bold">
            {t('police.bookTitle')} <span className="font-mono">{book.bookNo}</span>
          </div>
          <div className="text-xs text-slate-500">
            {t('police.issuedOn')}{' '}
            <KhDate date={book.issuedAt} />
          </div>
        </div>
        <div className="mt-1 text-sm">{book.household.addressKh}</div>
        <div className="mt-1 flex flex-wrap gap-x-4 text-xs text-slate-500">
          <span>{book.issuedBy}</span>
          {book.residenceBookNo && (
            <span>
              {t('police.residenceBook')} <span className="font-mono">{book.residenceBookNo}</span>
            </span>
          )}
          <span>{t('police.members', { count: book.members.length, n: n(book.members.length) })}</span>
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-xs uppercase text-slate-500">
            <tr>
              <th className="px-2 py-1">{t('police.col.seq')}</th>
              <th className="px-2 py-1">{t('police.col.name')}</th>
              <th className="px-2 py-1">{t('police.col.relationship')}</th>
              <th className="px-2 py-1">{t('police.col.sex')}</th>
              <th className="px-2 py-1">{t('police.col.dob')}</th>
              <th className="px-2 py-1">{t('police.col.id')}</th>
            </tr>
          </thead>
          <tbody>
            {book.members.map((m) => (
              <MemberRow key={m.seq} m={m} isNew={isNew(m)} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Tasks({ tasks }: { tasks: I['PendingTaskDto'][] }) {
  const { t } = useTranslation();
  const { time, n } = usePrefs();
  if (!tasks.length) return <Empty>{t('police.noTasks')}</Empty>;
  return (
    <ul className="space-y-2">
      {tasks.map((x) => (
        <li key={x.id} data-testid="police-task" data-kidc={x.child.kidc} className="rounded-lg border border-amber-300 bg-amber-50 p-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Badge tone="amber">{x.titleKh}</Badge>
            <span className="text-xs text-slate-500">{time(x.createdAt)}</span>
          </div>
          <div className="mt-1 font-semibold">
            {fullNameKh(x.child)} <span className="text-sm font-normal text-slate-500">({fullNameEn(x.child)})</span>
          </div>
          <div className="text-xs text-slate-600">
            {t('police.taskParents', { nids: x.parentNids.join(', ') || '—' })} · KIDC <span className="font-mono">{x.child.kidc}</span>
          </div>
          <div className="mt-1 text-xs text-emerald-800">
            {t('police.taskFrom', { cert: n(x.evidence.recordRef.certificateNo), book: x.evidence.recordRef.registerBookNo, version: n(x.evidence.recordRef.version) })}
          </div>
        </li>
      ))}
    </ul>
  );
}

/**
 * Commune administrative police post (ប៉ុស្តិ៍នគរបាលរដ្ឋបាល): family books and the tasks CamDX calls leave.
 * ?q= a KIDC, ID number, book number or name: opens the matching book and highlights that child.
 */
export default function Police() {
  const { t } = useTranslation();
  const interval = useLiveInterval();
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const [typed, setTyped] = useState(q);
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => {
    setTyped(q);
    setPicked(null);
  }, [q]);

  const books = useQuery({
    queryKey: ['live', 'police-books', q],
    queryFn: () => call(inst.GET('/commune-police/office/family-books', { params: { query: q ? { q } : {} } })),
    refetchInterval: interval,
  });
  const tasks = useQuery({
    queryKey: ['live', 'police-tasks'],
    queryFn: () => call(inst.GET('/commune-police/office/tasks', { params: { query: { status: 'OPEN' } } })),
    refetchInterval: interval,
  });
  const bookNo = picked ?? books.data?.[0]?.bookNo ?? null;
  const book = useQuery({
    queryKey: ['live', 'police-book', bookNo],
    queryFn: () => call(inst.GET('/commune-police/office/family-books/{bookNo}', { params: { path: { bookNo: bookNo! } } })),
    enabled: !!bookNo,
    refetchInterval: interval,
  });
  const highlightKidc = q && book.data?.members.some((m) => m.kidc === q) ? q : null;
  const hasNew = !!book.data?.members.some((m) => m.source === 'MOI');
  useEffect(() => {
    if (hasNew) spotlightWhenReady('[data-testid="family-member-new"]');
  }, [hasNew, book.data?.bookNo]);

  return (
    <Shell inst="police">
      <div className="grid gap-4 lg:grid-cols-[1fr_1.6fr]">
        <div className="space-y-4">
          <Card
            title={
              <span className="inline-flex items-center gap-2">
                <ClipboardList className="size-5 text-accent" /> {t('police.tasks')}
              </span>
            }
          >
            {tasks.isLoading ? <Spinner /> : tasks.isError ? <Notice tone="error" title={explain(tasks.error)} /> : <Tasks tasks={tasks.data ?? []} />}
          </Card>
          <Card title={t('police.books')}>
            <form
              className="mb-2 flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                setParams(typed.trim() ? { q: typed.trim() } : {});
              }}
            >
              <Input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={t('police.searchPlaceholder')} aria-label={t('police.search')} />
              <button type="submit" className="rounded-lg bg-accent px-3 text-white" aria-label={t('police.search')}>
                <Search className="size-4" />
              </button>
            </form>
            {books.isLoading ? (
              <Spinner />
            ) : !books.data?.length ? (
              <Empty>{t('police.noBook')}</Empty>
            ) : (
              <ul className="divide-y divide-slate-100">
                {books.data.map((b) => (
                  <li key={b.bookNo}>
                    <button
                      type="button"
                      onClick={() => setPicked(b.bookNo)}
                      className={cx('w-full rounded-lg px-2 py-2 text-left hover:bg-slate-50', b.bookNo === bookNo && 'bg-accent-soft')}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold">{b.headNameKh}</span>
                        <span className="font-mono text-xs text-slate-500">{b.bookNo}</span>
                      </div>
                      <div className="truncate text-xs text-slate-500">{b.addressKh}</div>
                      {b.lastMoiAddAt && Date.now() - Date.parse(b.lastMoiAddAt) < NEW_FOR_MS && (
                        <Badge tone="green" className="mt-1">
                          {t('police.newFromMoi')}
                        </Badge>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
        <Card
          title={
            <span className="inline-flex items-center gap-2">
              <BookUser className="size-5 text-accent" /> {t('police.bookTitle')}
            </span>
          }
        >
          {book.data ? (
            <FamilyBookView book={book.data} highlightKidc={highlightKidc} />
          ) : book.isLoading && bookNo ? (
            <Spinner />
          ) : book.isError ? (
            <Notice tone="error" title={explain(book.error)} />
          ) : (
            <Empty>{t('police.noBook')}</Empty>
          )}
        </Card>
      </div>
    </Shell>
  );
}
