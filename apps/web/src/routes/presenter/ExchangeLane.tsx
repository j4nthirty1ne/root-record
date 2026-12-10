import { Network, ShieldCheck } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { MEMBER_CODE, MEMBER_COLOR, consentState, hopsOf, isOk, laneService, memberOfPane, type Member } from '../../lib/exchange';
import { usePrefs } from '../../lib/prefs';
import { useExchange, type FeedRow } from '../../realtime/ExchangeProvider';
import { MessageDrawer } from '../../ui/MessageDrawer';
import { cx } from '../../ui/ui';

/** Track positions (% of the track) of: sender · its security server · CamDX · receiver's security server · receiver. */
const STOPS = [0, 25, 50, 75, 100];
type Side = 'L' | 'R' | null;
type SideOf = (m: Member) => Side;

function Who({ m, side }: { m: Member; side: Side }) {
  const { t } = useTranslation();
  return (
    <span
      className="inline-flex items-center gap-0.5 whitespace-nowrap rounded px-1.5 py-0.5 text-[0.8rem] font-bold leading-tight text-white"
      style={{ background: MEMBER_COLOR[m] }}
      title={t(`members.${m}`)}
    >
      {side === 'L' && <span aria-hidden>◀</span>}
      {MEMBER_CODE[m]}
      {side === 'R' && <span aria-hidden>▶</span>}
    </span>
  );
}

function Chip({ children, tone, testid, state, title }: { children: ReactNode; tone: 'ok' | 'bad' | 'muted' | 'info'; testid?: string; state?: string; title?: string }) {
  return (
    <span
      data-testid={testid}
      data-state={state}
      title={title}
      className={cx(
        'max-w-full break-all rounded px-1.5 py-0.5 text-[0.75rem] font-semibold leading-tight',
        tone === 'ok' && 'bg-emerald-500/20 text-emerald-300',
        tone === 'bad' && 'bg-red-600 text-white',
        tone === 'muted' && 'bg-white/10 text-slate-300',
        tone === 'info' && 'bg-sky-500/20 text-sky-200',
      )}
    >
      {children}
    </span>
  );
}

/** One CamDX message: who → who, the service, and what CamDX checked. */
function PacketCard({ r, sideOf, onOpen, moving }: { r: FeedRow; sideOf: SideOf; onOpen: () => void; moving?: boolean }) {
  const { t } = useTranslation();
  const { n } = usePrefs();
  const h = hopsOf(r);
  const ok = isOk(r);
  const consent = consentState(r);
  const total = r.fieldsReturned.length + r.fieldsStripped.length;
  const showCode = !ok && consent !== 'missing';
  return (
    <button
      type="button"
      onClick={onOpen}
      data-testid={moving ? 'lane-packet-moving' : 'lane-packet'}
      data-status={ok ? 'ok' : 'rejected'}
      title={t('lane.open')}
      className={cx(
        'block w-full rounded-lg border p-2 text-left shadow-lg transition-colors',
        ok ? 'border-white/15 bg-slate-800 hover:bg-slate-700' : 'border-red-500 bg-red-950 hover:bg-red-900',
        moving && (ok ? 'ring-2 ring-sky-400/70' : 'ring-2 ring-red-500'),
      )}
    >
      <div className="flex flex-wrap items-center gap-1">
        <Who m={h.sender} side={sideOf(h.sender)} />
        <span className="text-sm text-slate-400" aria-hidden>
          →
        </span>
        <Who m={h.receiver} side={sideOf(h.receiver)} />
      </div>
      <div className="mt-1 break-all font-mono text-[0.75rem] leading-snug text-sky-200" data-testid="chip-service">
        {laneService(r.service)}
      </div>
      <div className="mt-1.5 flex flex-wrap gap-1">
        {r.signed && (
          <Chip tone="ok" testid="chip-signed">
            {t('lane.signed')}
          </Chip>
        )}
        {consent === 'ok' && (
          <Chip tone="ok" testid="chip-consent" state="ok">
            {t('lane.consentOk')}
          </Chip>
        )}
        {consent === 'missing' && (
          <Chip tone="bad" testid="chip-consent" state="missing">
            {t('lane.consentMissing')}
          </Chip>
        )}
        {consent === 'holder' && (
          <Chip tone="ok" testid="chip-consent" state="holder" title={t('lane.holderTip')}>
            {t('lane.holder')}
          </Chip>
        )}
        {consent === 'notNeeded' && (
          <Chip tone="muted" testid="chip-consent" state="notNeeded" title={t('lane.consentNotNeededTip')}>
            {t('lane.consentNotNeeded')}
          </Chip>
        )}
        {total > 0 ? (
          <Chip tone="info" testid="chip-fields">
            {t('lane.fields', { n: n(r.fieldsReturned.length), total: n(total) })}
          </Chip>
        ) : r.fieldsSent.length > 0 ? (
          <Chip tone="info" testid="chip-fields">
            {t('lane.fieldsSent', { n: n(r.fieldsSent.length) })}
          </Chip>
        ) : null}
        {showCode && (
          <Chip tone="bad" testid="chip-rejected">
            ✗ {r.detail ?? r.status}
          </Chip>
        )}
      </div>
    </button>
  );
}

/**
 * The packet travelling down the lane. Full speed (~1.5 s sender → receiver) when the lane is idle; when
 * messages pile up (one click can send five), later ones travel faster so the lane keeps pace with the panes.
 */
function MovingPacket({ r, backlog, sideOf, onDone, onOpen }: { r: FeedRow; backlog: number; sideOf: SideOf; onDone: () => void; onOpen: () => void }) {
  const h = hopsOf(r);
  const ok = isOk(r);
  const path = STOPS.slice(h.from, h.to + 1);
  const [duration] = useState(() => (backlog === 0 ? Math.max(0.9, (1.5 * (h.to - h.from)) / 4) : backlog < 3 ? 0.7 : 0.4));
  const [arrived, setArrived] = useState(false);
  const doneRef = useRef(onDone);
  const backlogRef = useRef(backlog);
  useEffect(() => {
    doneRef.current = onDone;
    backlogRef.current = backlog;
  });

  useEffect(() => {
    // Safety net: never let the queue stall if the animation callback does not fire (hidden tab).
    const id = window.setTimeout(() => setArrived(true), duration * 1000 + 400);
    return () => window.clearTimeout(id);
  }, [duration]);
  useEffect(() => {
    if (!arrived) return;
    // Rest at the receiver (or, refused, at CamDX) long enough to read — shorter when others are waiting.
    const waiting = backlogRef.current > 0;
    const id = window.setTimeout(() => doneRef.current(), ok ? (waiting ? 100 : 450) : waiting ? 600 : 1200);
    return () => window.clearTimeout(id);
  }, [arrived, ok]);

  return (
    <motion.div
      className="absolute inset-x-2 z-10 -mt-3"
      initial={{ top: `${path[0]}%`, opacity: 0.4 }}
      animate={{ top: path.map((p) => `${p}%`), opacity: 1 }}
      transition={{ duration, ease: 'easeInOut' }}
      onAnimationComplete={() => setArrived(true)}
    >
      <motion.div animate={arrived && !ok ? { x: [0, -6, 6, -4, 4, 0] } : { x: 0 }} transition={{ duration: 0.45 }}>
        <PacketCard r={r} sideOf={sideOf} onOpen={onOpen} moving />
      </motion.div>
    </motion.div>
  );
}

function Stop({ at, children, dim }: { at: number; children: ReactNode; dim?: boolean }) {
  return (
    <div className={cx('absolute inset-x-0 flex -translate-y-1/2 items-center gap-2 pl-1 transition-opacity', dim && 'opacity-30')} style={{ top: `${at}%` }}>
      {children}
    </div>
  );
}

/**
 * The CamDX lane between the two institution panes: every message crossing the exchange, animated
 * sender → its security server → CamDX → receiver's security server → receiver, with what was checked.
 */
export function ExchangeLane({ panes }: { panes: readonly string[] }) {
  const { t } = useTranslation();
  const { rows, subscribe, status } = useExchange();
  const reduce = useReducedMotion();
  const [queue, setQueue] = useState<FeedRow[]>([]);
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(
    () =>
      subscribe((row) => {
        if (!reduce) setQueue((q) => [...q, row].slice(-12));
      }),
    [subscribe, reduce],
  );
  useEffect(() => {
    if (!rows.length) setQueue([]); // demo reset
  }, [rows.length]);

  const done = useCallback(() => setQueue((q) => q.slice(1)), []);
  const sideOf = useCallback<SideOf>(
    (m) => {
      if (m === 'GATEWAY') return null;
      if (panes[0] && memberOfPane(panes[0]) === m) return 'L';
      if (panes[1] && memberOfPane(panes[1]) === m) return 'R';
      return null;
    },
    [panes],
  );

  const active = queue[0];
  const pending = new Set(queue.map((r) => r.id));
  const history = rows.filter((r) => !pending.has(r.id)).slice(0, 24);
  const shown = active ?? history[0];
  const h = shown ? hopsOf(shown) : null;
  const ok = shown ? isOk(shown) : true;
  const hubTone = !active ? 'idle' : ok ? 'ok' : 'bad';

  return (
    <div className="flex h-full min-h-0 w-full flex-col overflow-hidden rounded-xl bg-slate-950 text-slate-100" data-testid="exchange-lane" aria-label={t('lane.title')}>
      <div className="flex items-center justify-center gap-1.5 border-b border-white/10 px-2 py-2 font-display text-base font-bold text-sky-300">
        <span className={cx('size-2 rounded-full', status === 'live' ? 'animate-pulse bg-emerald-400' : status === 'polling' ? 'bg-amber-400' : 'bg-slate-500')} aria-hidden />
        {t('lane.title')}
      </div>

      {/* The route: five stops, the moving packet on top. */}
      <div className="relative shrink-0 basis-[46%]">
        <div className="absolute inset-x-0 bottom-24 top-4">
          {/* Track line centred at 1.25rem; each stop's marker is shifted so its centre sits on it (pl-1 = 0.25rem). */}
          <div className="absolute bottom-0 left-[1.1875rem] top-0 w-0.5 bg-linear-to-b from-white/5 via-sky-400/40 to-white/5" aria-hidden />
          <Stop at={STOPS[0]!} dim={!!h && h.from > 0}>
            <span className="z-0 size-4 shrink-0 rounded-full border-2 border-slate-950" style={{ background: h ? MEMBER_COLOR[h.sender] : '#475569', marginLeft: '0.5rem' }} />
            <span className="min-w-0 truncate text-sm font-bold">{h && h.from === 0 ? MEMBER_CODE[h.sender] : t('lane.sender')}</span>
          </Stop>
          <Stop at={STOPS[1]!} dim={!!h && h.from > 1}>
            <ShieldCheck className="z-0 size-5 shrink-0 rounded bg-slate-950 text-slate-400" style={{ marginLeft: '0.375rem' }} />
            <span className="truncate text-xs text-slate-400">{t('lane.securityServer')}</span>
          </Stop>
          <Stop at={STOPS[2]!}>
            <motion.span
              animate={hubTone === 'idle' ? { scale: 1 } : { scale: [1, 1.15, 1] }}
              transition={{ duration: 0.6 }}
              className={cx(
                'z-0 grid size-9 shrink-0 place-items-center rounded-full border-2 bg-slate-900',
                hubTone === 'bad' ? 'border-red-500 shadow-[0_0_18px_#ef4444]' : hubTone === 'ok' ? 'border-sky-400 shadow-[0_0_18px_#38bdf8]' : 'border-sky-700',
              )}
              style={{ marginLeft: '-0.125rem' }}
            >
              <Network className="size-5 text-sky-300" />
            </motion.span>
            <span className="text-base font-bold text-sky-300">{t('lane.hub')}</span>
          </Stop>
          <Stop at={STOPS[3]!} dim={!!h && h.to < 3}>
            <ShieldCheck className="z-0 size-5 shrink-0 rounded bg-slate-950 text-slate-400" style={{ marginLeft: '0.375rem' }} />
            <span className="truncate text-xs text-slate-400">{t('lane.securityServer')}</span>
          </Stop>
          <Stop at={STOPS[4]!} dim={!!h && h.to < 4}>
            <span className="z-0 size-4 shrink-0 rounded-full border-2 border-slate-950" style={{ background: h ? MEMBER_COLOR[h.receiver] : '#475569', marginLeft: '0.5rem' }} />
            <span className="min-w-0 truncate text-sm font-bold">{h && h.to === 4 ? MEMBER_CODE[h.receiver] : t('lane.receiver')}</span>
          </Stop>
          <AnimatePresence>
            {active && <MovingPacket key={active.id} r={active} backlog={queue.length - 1} sideOf={sideOf} onDone={done} onOpen={() => setSelected(active.requestId)} />}
          </AnimatePresence>
        </div>
      </div>

      {/* Every message so far, newest first. */}
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto border-t border-white/10 p-2" data-testid="lane-history">
        {!history.length && !active ? (
          <div className="flex flex-col items-center gap-2 px-1 py-4 text-center text-sm text-slate-400">
            <span className="rr-breathe inline-block size-2.5 rounded-full bg-sky-400" aria-hidden />
            {t('lane.waiting')}
          </div>
        ) : (
          <AnimatePresence initial={false}>
            {history.map((r) => (
              <motion.div key={r.id} layout={!reduce} initial={reduce ? false : { opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}>
                <PacketCard r={r} sideOf={sideOf} onOpen={() => setSelected(r.requestId)} />
              </motion.div>
            ))}
          </AnimatePresence>
        )}
      </div>

      <AnimatePresence>{selected && <MessageDrawer requestId={selected} onClose={() => setSelected(null)} />}</AnimatePresence>
    </div>
  );
}
