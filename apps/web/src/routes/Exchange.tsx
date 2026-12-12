import { useQuery } from '@tanstack/react-query';
import { Baby, BookUser, Building2, GraduationCap, IdCard, KeyRound, Landmark, Network, Plane } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { call, gw } from '../api/client';
import { isOk, okStatus, shortService } from '../lib/exchange';
import { FEATURES } from '../lib/features';
import { useFieldLabel } from '../lib/fields';
import { usePrefs } from '../lib/prefs';
import { useExchange, useLiveInterval, type FeedRow } from '../realtime/ExchangeProvider';
import { MessageDrawer } from '../ui/MessageDrawer';
import { Shell } from '../ui/Shell';
import { cx } from '../ui/ui';

type Node = 'MOH' | 'MOI' | 'CAMDIGIKEY' | 'PORTAL' | 'MOEYS' | 'GDI' | 'PASSPORT' | 'COMMUNE_POLICE' | 'GATEWAY';
type Ring = Partial<Record<Node, [number, number]>>;
/** The MVP: seven members on a ring around CamDX, clockwise from MoI at the top (CamDigiKey next to the portal it signs people in to). */
const RING_MVP: Ring = {
  GATEWAY: [50, 50],
  MOI: [50, 11],
  CAMDIGIKEY: [80.5, 25.7],
  PORTAL: [88, 58.7],
  MOEYS: [66.9, 85.1],
  GDI: [33.1, 85.1],
  PASSPORT: [12, 58.7],
  MOH: [19.5, 25.7],
};
/** With the family book on: eight members, clockwise from MoI at the top. */
const RING_FAMILY_BOOK: Ring = {
  GATEWAY: [50, 50],
  MOI: [50, 11],
  CAMDIGIKEY: [77.6, 22.4],
  PORTAL: [89, 50],
  MOEYS: [77.6, 77.6],
  GDI: [50, 89],
  COMMUNE_POLICE: [22.4, 77.6],
  PASSPORT: [11, 50],
  MOH: [22.4, 22.4],
};
const ICON: Record<Node, typeof Baby> = { MOH: Baby, MOI: Building2, CAMDIGIKEY: KeyRound, PORTAL: Landmark, MOEYS: GraduationCap, GDI: IdCard, PASSPORT: Plane, COMMUNE_POLICE: BookUser, GATEWAY: Network };
const COLOR: Record<Node, string> = { MOH: '#14b8a6', MOI: '#818cf8', CAMDIGIKEY: '#60a5fa', PORTAL: '#fb7185', MOEYS: '#4ade80', GDI: '#fbbf24', PASSPORT: '#f472b6', COMMUNE_POLICE: '#fb923c', GATEWAY: '#38bdf8' };

const ring = (): Ring => (FEATURES.familyBook ? RING_FAMILY_BOOK : RING_MVP);
const asNode = (m: string): Node => (m in ring() ? (m as Node) : 'GATEWAY');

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
  const POS = ring() as Record<Node, [number, number]>;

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

export default function Exchange() {
  const { t } = useTranslation();
  const label = useFieldLabel();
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
                                  .filter((f) => f !== 'kidc')
                                  .slice(0, 4)
                                  .map((f) => (
                                    <span key={f} className="whitespace-nowrap rounded bg-emerald-500/15 px-1.5 text-xs text-emerald-300">
                                      {label(f)}
                                    </span>
                                  ))}
                                {r.fieldsReturned.filter((f) => f !== 'kidc').length > 4 && (
                                  <span className="rounded bg-emerald-500/15 px-1.5 text-xs text-emerald-300">+{r.fieldsReturned.filter((f) => f !== 'kidc').length - 4}</span>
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
      <AnimatePresence>{selected && <MessageDrawer requestId={selected} onClose={() => setSelected(null)} />}</AnimatePresence>
    </Shell>
  );
}
