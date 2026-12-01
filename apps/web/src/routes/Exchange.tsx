import { useQuery } from '@tanstack/react-query';
import { Baby, Building2, GraduationCap, IdCard, KeyRound, Network, Plane, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { call, gw } from '../api/client';
import { usePrefs } from '../lib/prefs';
import { useExchange, useLiveInterval, type FeedRow } from '../realtime/ExchangeProvider';
import { Shell } from '../ui/Shell';
import { cx } from '../ui/ui';

type Node = 'MOH' | 'MOI' | 'CAMDIGIKEY' | 'MOEYS' | 'GDI' | 'PASSPORT' | 'GATEWAY';
const POS: Record<Node, [number, number]> = {
  GATEWAY: [50, 50],
  MOH: [17, 30],
  MOI: [50, 11],
  CAMDIGIKEY: [83, 30],
  MOEYS: [83, 70],
  GDI: [50, 89],
  PASSPORT: [17, 70],
};
const ICON: Record<Node, typeof Baby> = { MOH: Baby, MOI: Building2, CAMDIGIKEY: KeyRound, MOEYS: GraduationCap, GDI: IdCard, PASSPORT: Plane, GATEWAY: Network };
const COLOR: Record<Node, string> = { MOH: '#14b8a6', MOI: '#818cf8', CAMDIGIKEY: '#60a5fa', MOEYS: '#4ade80', GDI: '#fbbf24', PASSPORT: '#f472b6', GATEWAY: '#38bdf8' };

const asNode = (m: string): Node => (m in POS ? (m as Node) : 'GATEWAY');
const okStatus = (s: string) => ['OK', 'DELIVERED', 'ACCEPTED'].includes(s);
/** A published correction.rejected is a refusal even though the event itself was accepted. */
const isOk = (r: { status: string; detail: string | null }) => okStatus(r.status) && r.detail !== 'COURT_ORDER_REQUIRED';

interface Dot {
  id: string;
  path: Node[];
  color: string;
  bounce?: boolean;
}

function dotsFor(row: FeedRow): Dot[] {
  const c = asNode(row.clientMember);
  const p = asNode(row.providerMember);
  if (row.kind === 'EVENT_PUBLISH') return [{ id: row.id, path: [c, 'GATEWAY'], color: row.detail === 'COURT_ORDER_REQUIRED' ? '#ef4444' : '#f59e0b' }];
  if (row.kind === 'EVENT_DELIVERY') return [{ id: row.id, path: ['GATEWAY', p], color: okStatus(row.status) ? '#38bdf8' : '#ef4444' }];
  if (!isOk(row)) return [{ id: row.id, path: [c, 'GATEWAY', c], color: '#ef4444', bounce: true }];
  return [
    { id: row.id, path: [c, 'GATEWAY', p], color: '#e2e8f0' },
    { id: `${row.id}-r`, path: [p, 'GATEWAY', c], color: '#22c55e' },
  ];
}

function Diagram() {
  const { t } = useTranslation();
  const { subscribe } = useExchange();
  const [dots, setDots] = useState<(Dot & { delay: number })[]>([]);
  const [flash, setFlash] = useState<Record<string, { at: number; ok: boolean }>>({});

  useEffect(
    () =>
      subscribe((row) => {
        const ds = dotsFor(row);
        setDots((cur) => [...cur, ...ds.map((d, i) => ({ ...d, delay: i * 1.1 }))].slice(-40));
        const ok = isOk(row);
        setFlash((f) => ({ ...f, [row.clientMember]: { at: Date.now(), ok }, [row.providerMember]: { at: Date.now(), ok }, GATEWAY: { at: Date.now(), ok } }));
      }),
    [subscribe],
  );

  return (
    // Always fits the viewport (also inside a presenter split pane): side = min(width, height left under the counters).
    <div className="relative mx-auto aspect-square select-none" style={{ width: 'min(100%, calc(100vh - 230px), 720px)' }}>
      <svg viewBox="0 0 100 100" className="absolute inset-0 size-full" preserveAspectRatio="none" aria-hidden>
        {(Object.keys(POS) as Node[])
          .filter((n) => n !== 'GATEWAY')
          .map((n) => (
            <line key={n} x1={POS[n][0]} y1={POS[n][1]} x2={50} y2={50} stroke="#334155" strokeWidth={0.5} strokeDasharray="1.5 1.5" />
          ))}
      </svg>
      {(Object.keys(POS) as Node[]).map((n) => {
        const Icon = ICON[n];
        const f = flash[n];
        const hot = f && Date.now() - f.at < 1800;
        const big = n === 'GATEWAY';
        return (
          <div key={n} className="absolute -translate-x-1/2 -translate-y-1/2 text-center" style={{ left: `${POS[n][0]}%`, top: `${POS[n][1]}%` }}>
            <motion.div
              animate={hot ? { scale: [1, 1.12, 1] } : { scale: 1 }}
              transition={{ duration: 0.6 }}
              className={cx('mx-auto grid place-items-center rounded-full border-2 bg-slate-900', big ? 'size-28' : 'size-20')}
              style={{ borderColor: hot ? (f!.ok ? '#22c55e' : '#ef4444') : COLOR[n], boxShadow: hot ? `0 0 28px ${f!.ok ? '#22c55e' : '#ef4444'}` : `0 0 14px ${COLOR[n]}33` }}
            >
              <Icon className={big ? 'size-12' : 'size-9'} style={{ color: COLOR[n] }} />
            </motion.div>
            <div className={cx('mt-1 whitespace-nowrap font-display font-bold', big ? 'text-lg text-sky-300' : 'text-base text-slate-200')}>{t(`membersShort.${n}`)}</div>
          </div>
        );
      })}
      <AnimatePresence>
        {dots.map((d) => {
          const xs = d.path.map((n) => `${POS[n][0]}%`);
          const ys = d.path.map((n) => `${POS[n][1]}%`);
          return (
            <motion.div
              key={d.id}
              className="absolute z-10 -ml-2.5 -mt-2.5 size-5 rounded-full"
              style={{ background: d.color, boxShadow: `0 0 16px ${d.color}` }}
              initial={{ left: xs[0], top: ys[0], opacity: 0 }}
              animate={{ left: xs, top: ys, opacity: d.bounce ? [1, 1, 0.2] : [1, 1, 1] }}
              exit={{ opacity: 0 }}
              transition={{ duration: d.path.length > 2 ? 1.6 : 1, delay: d.delay, ease: 'easeInOut' }}
              onAnimationComplete={() => setDots((cur) => cur.filter((x) => x.id !== d.id))}
            />
          );
        })}
      </AnimatePresence>
    </div>
  );
}

function Counters() {
  const { t } = useTranslation();
  const { n } = usePrefs();
  const interval = useLiveInterval();
  const s = useQuery({ queryKey: ['live', 'stats'], queryFn: () => call(gw.GET('/exchange/stats')), refetchInterval: interval });
  const d = s.data;
  const tiles: [string, number | undefined, string][] = [
    [t('exchange.requests'), d?.requestsToday, 'text-sky-300'],
    [t('exchange.allowed'), d?.allowed, 'text-emerald-400'],
    [t('exchange.noConsent'), d?.rejectedNoConsent, 'text-red-400'],
    [t('exchange.acl'), d?.rejectedAcl, 'text-red-400'],
    [t('exchange.age'), d?.rejectedAge, 'text-red-400'],
    [t('exchange.court'), d?.rejectedCourtOrder, 'text-red-400'],
    [t('exchange.propagated'), d?.correctionsPropagated, 'text-sky-300'],
  ];
  return (
    <div className="grid grid-cols-7 gap-1.5">
      {tiles.map(([label, v, color]) => (
        <div key={label} className="min-w-0 rounded-xl border border-white/10 bg-white/5 px-2 py-1.5">
          <div className={cx('font-display text-[clamp(1.25rem,2.6vw,2.25rem)] font-bold leading-tight tabular-nums', color)}>{v === undefined ? '…' : n(v)}</div>
          <div className="truncate text-[clamp(0.65rem,1vw,0.875rem)] text-slate-400" title={label}>
            {label}
          </div>
        </div>
      ))}
    </div>
  );
}

function shortService(s: string): string {
  const ev = /^EVENT (\S+) \((\w+)\)$/.exec(s);
  if (ev) return `${ev[1]} · ${ev[2]}`;
  return s.split('/').pop() ?? s;
}

function DetailDrawer({ requestId, onClose }: { requestId: string; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const q = useQuery({ queryKey: ['exchange-detail', requestId], queryFn: () => call(gw.GET('/exchange/requests/{requestId}', { params: { path: { requestId } } })) });
  const r = q.data?.[0];
  const label = (f: string) => (i18n.exists(`fields.${f}`) ? t(`fields.${f}`) : f);
  return (
    <motion.aside
      initial={{ x: 480 }}
      animate={{ x: 0 }}
      exit={{ x: 480 }}
      className="fixed inset-y-0 right-0 z-30 w-[480px] max-w-full overflow-y-auto border-l border-white/10 bg-slate-950 p-5 shadow-2xl"
    >
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-xl font-bold">{t('exchange.detail')}</h2>
        <button onClick={onClose} className="rounded p-1 hover:bg-white/10" aria-label={t('common.close')}>
          <X className="size-5" />
        </button>
      </div>
      {!r ? (
        <div className="text-slate-400">{t('common.loading')}</div>
      ) : (
        <div className="space-y-4 text-base">
          <div className="font-mono text-sm text-slate-400">{r.requestId}</div>
          <div>
            <b>{r.client}</b> → <b>{r.providerMember}</b>
            <div className="text-slate-300">{r.service}</div>
            <div className={okStatus(r.status) ? 'text-emerald-400' : 'text-red-400'}>
              {r.status} {r.detail && `· ${r.detail}`} · HTTP {r.httpStatus}
            </div>
            {r.purpose && <div className="text-slate-400">{r.purpose}</div>}
          </div>
          <div>
            <div className="mb-1 text-sm font-semibold text-slate-400">{t('exchange.signedHeaders')}</div>
            {r.responseHeaders ? (
              <pre className="whitespace-pre-wrap break-all rounded-lg bg-black/50 p-3 font-mono text-xs text-emerald-300">
                {Object.entries(r.responseHeaders)
                  .map(([k, v]) => `${k}: ${v}`)
                  .join('\n')}
              </pre>
            ) : (
              <div className="text-sm text-slate-500">—</div>
            )}
          </div>
          {[
            [t('exchange.requested'), r.fieldsRequested, 'bg-white/10 text-slate-200'],
            [t('exchange.returned'), r.fieldsReturned, 'bg-emerald-500/20 text-emerald-300'],
            [t('exchange.strippedTitle'), r.fieldsStripped, 'bg-red-500/20 text-red-300 line-through'],
          ].map(([title, list, cls]) => (
            <div key={title as string}>
              <div className="mb-1 text-sm font-semibold text-slate-400">{title as string}</div>
              <div className="flex flex-wrap gap-1">
                {(list as string[]).length ? (list as string[]).map((f) => <span key={f} className={cx('rounded px-2 py-0.5 text-sm', cls as string)}>{label(f)}</span>) : <span className="text-slate-500">—</span>}
              </div>
            </div>
          ))}
        </div>
      )}
    </motion.aside>
  );
}

export default function Exchange() {
  const { t, i18n } = useTranslation();
  const { time } = usePrefs();
  const { rows } = useExchange();
  const [selected, setSelected] = useState<string | null>(null);
  const firstRender = useRef(true);
  useEffect(() => {
    firstRender.current = false;
  }, []);
  return (
    <Shell inst="exchange" dark projector wide>
      <div className="space-y-3">
        <Counters />
        <div className="grid items-start gap-3 xl:grid-cols-[min(760px,calc(100vh_-_190px))_minmax(0,1fr)]">
          <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-3 xl:sticky xl:top-3">
            <Diagram />
          </div>
          <div className="min-w-0 rounded-2xl border border-white/10 bg-white/[0.02] p-3 xl:max-h-[calc(100vh-200px)] xl:overflow-y-auto">
            <h2 className="mb-2 text-xl font-bold">{t('exchange.feed')}</h2>
            {!rows.length ? (
              <div className="p-8 text-center text-slate-500">{t('exchange.waiting')}</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[15px]">
                  <thead className="text-sm text-slate-400">
                    <tr>
                      <th className="px-2 py-1">{t('exchange.time')}</th>
                      <th className="px-2 py-1">{t('exchange.route')}</th>
                      <th className="px-2 py-1">{t('exchange.service')}</th>
                      <th className="px-2 py-1">{t('exchange.subject')}</th>
                      <th className="px-2 py-1">{t('exchange.fields')}</th>
                      <th className="px-2 py-1">{t('exchange.consent')}</th>
                      <th className="px-2 py-1">{t('exchange.status')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <AnimatePresence initial={false}>
                      {rows.slice(0, 28).map((r) => {
                        const ok = isOk(r);
                        return (
                          <motion.tr
                            key={r.id}
                            initial={firstRender.current ? false : { opacity: 0, backgroundColor: ok ? 'rgba(34,197,94,0.35)' : 'rgba(239,68,68,0.4)' }}
                            animate={{ opacity: 1, backgroundColor: 'rgba(0,0,0,0)' }}
                            transition={{ duration: 1.6 }}
                            onClick={() => setSelected(r.requestId)}
                            data-status={ok ? 'ok' : 'rejected'}
                            className="cursor-pointer border-t border-white/5 hover:bg-white/5"
                          >
                            <td className="whitespace-nowrap px-2 py-1.5 font-mono text-sm text-slate-400">{time(r.createdAt)}</td>
                            <td className="whitespace-nowrap px-2 py-1.5 font-semibold">
                              {t(`membersShort.${asNode(r.clientMember)}`)} <span className="text-slate-500">→</span> {t(`membersShort.${asNode(r.providerMember)}`)}
                            </td>
                            <td className="whitespace-nowrap px-2 py-1.5 text-slate-300">{shortService(r.service)}</td>
                            <td className="whitespace-nowrap px-2 py-1.5 font-mono text-sm text-slate-400">{r.subjectMasked ?? '—'}</td>
                            <td className="min-w-64 px-2 py-1.5">
                              <div className="flex flex-wrap gap-1">
                                {r.fieldsReturned
                                  .filter((f) => f !== 'rootRecordId')
                                  .slice(0, 4)
                                  .map((f) => (
                                    <span key={f} className="whitespace-nowrap rounded bg-emerald-500/15 px-1.5 text-xs text-emerald-300">
                                      {i18n.exists(`fields.${f}`) ? t(`fields.${f}`) : f}
                                    </span>
                                  ))}
                                {r.fieldsReturned.filter((f) => f !== 'rootRecordId').length > 4 && (
                                  <span className="rounded bg-emerald-500/15 px-1.5 text-xs text-emerald-300">+{r.fieldsReturned.filter((f) => f !== 'rootRecordId').length - 4}</span>
                                )}
                                {r.fieldsStripped.length > 0 && <span className="rounded bg-red-500/20 px-1.5 text-xs text-red-300">{t('exchange.stripped', { n: r.fieldsStripped.length })}</span>}
                              </div>
                            </td>
                            <td className="px-2 py-1.5 font-mono text-xs text-slate-400">{r.consentIdShort ?? '—'}</td>
                            <td className="whitespace-nowrap px-2 py-1.5">
                              <span className={cx('rounded-full px-2 py-0.5 text-sm font-bold', ok ? 'bg-emerald-500/20 text-emerald-300' : 'bg-red-500/25 text-red-300')}>
                                {ok ? t(`status.${r.status}`) : (r.detail ?? r.status)}
                              </span>
                            </td>
                          </motion.tr>
                        );
                      })}
                    </AnimatePresence>
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
      <AnimatePresence>{selected && <DetailDrawer requestId={selected} onClose={() => setSelected(null)} />}</AnimatePresence>
    </Shell>
  );
}
