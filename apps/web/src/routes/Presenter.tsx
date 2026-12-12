import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, ChevronDown, Circle, ExternalLink, Loader2, PanelLeftClose, PanelLeftOpen, Play, RefreshCw, RotateCcw, Settings, Timer, XCircle } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { call, gw, inst } from '../api/client';
import { errorCode, explain, toastError } from '../lib/errors';
import { FEATURES } from '../lib/features';
import { usePrefs } from '../lib/prefs';
import { useDemoUsers } from '../lib/queries';
import { sendRemote } from '../lib/remote';
import { ZOOMS, loadZoom, saveZoom, type Zoom } from '../lib/zoom';
import { LivePill, Shell, THEMES } from '../ui/Shell';
import { cx } from '../ui/ui';
import { ExchangeLane } from './presenter/ExchangeLane';
import {
  PATHS,
  estimate,
  forgetSessions,
  formatSecs,
  onPath,
  resolveIds,
  scenariosFor,
  type DemoCtx,
  type DemoPath,
  type Panes,
  type PathKey,
  type Scenario,
  type Step,
} from './presenter/scenarios';

type StepState = { status: 'idle' | 'running' | 'done' | 'failed'; message?: string };
type ScenarioTimer = { scenario: string; start: number; end?: number };
interface State {
  ctx: DemoCtx;
  steps: Record<string, StepState>;
  scenario: string;
  timer?: ScenarioTimer;
}
const KEY = 'rr:presenter';
const UI_KEY = 'rr:presenter-ui';
const HOME_PANES: Panes = ['/hospital', '/commune'];

function loadState(): State {
  try {
    return { ctx: {}, steps: {}, scenario: 'A', ...(JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as object) };
  } catch {
    return { ctx: {}, steps: {}, scenario: 'A' };
  }
}

/** `path`: what "Next" walks through (3 or 5 minutes, or everything). `sidebar`: the scenario list is open (docked) on wide screens; collapsed, it is a slim rail. */
type UiPrefs = { path: PathKey; auto: boolean; single: boolean; sidebar: boolean };
function loadUi(): UiPrefs {
  const d: UiPrefs = { path: '3', auto: true, single: false, sidebar: true };
  try {
    const saved = { ...d, ...(JSON.parse(localStorage.getItem(UI_KEY) ?? '{}') as Partial<UiPrefs>) };
    return PATHS.some((p) => p.key === saved.path) ? saved : { ...saved, path: d.path };
  } catch {
    return d;
  }
}

/** The demo path picker: 3 or 5 minutes, or everything, each with its number of presses and estimated time on stage. */
function PathPicker({ value, onChange, scenarios }: { value: PathKey; onChange: (p: PathKey) => void; scenarios: Scenario[] }) {
  const { t } = useTranslation();
  const { n } = usePrefs();
  const name: Record<PathKey, string> = { '3': t('presenter.path3'), '5': t('presenter.path5'), all: t('presenter.pathAll') };
  return (
    <div role="radiogroup" aria-label={t('presenter.path')} className="flex items-stretch gap-0.5 rounded-lg bg-white/10 p-0.5" data-testid="path-picker">
      {PATHS.map((p) => {
        const e = estimate(p, scenarios);
        const active = p.key === value;
        return (
          <button
            key={p.key}
            type="button"
            role="radio"
            aria-checked={active}
            data-testid={`path-${p.key}`}
            onClick={() => onChange(p.key)}
            title={p.scenarios.join(' · ')}
            className={cx('rounded-md px-2 py-0.5 text-left leading-tight', active ? 'bg-white text-slate-900' : 'text-white/80 hover:bg-white/15')}
          >
            <span className="block whitespace-nowrap text-sm font-bold">
              {name[p.key]} <span className="font-mono text-xs font-semibold opacity-60">{p.scenarios.join('')}</span>
            </span>
            <span className="block whitespace-nowrap text-[0.7rem] font-semibold opacity-80" data-testid={`path-${p.key}-estimate`}>
              {n(e.steps)} {t('presenter.steps')} · ≈ {n(formatSecs(e.secs))}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** From this width the scenario list docks beside the screens; below it, it opens as a drawer over them. */
const DOCK_QUERY = '(min-width: 1536px)';
function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mql = window.matchMedia(query);
    const update = () => setMatches(mql.matches);
    update();
    mql.addEventListener('change', update);
    return () => mql.removeEventListener('change', update);
  }, [query]);
  return matches;
}

const withPane = (url: string, pane: 'L' | 'R') => `${url}${url.includes('?') ? '&' : '?'}pane=${pane}`;
const pathOf = (url: string) => url.split('?')[0] ?? url;

type Inst = 'hospital' | 'commune' | 'citizen' | 'portal' | 'school' | 'idOffice' | 'passport' | 'police' | 'verify' | 'exchange';
function instOf(url: string): Inst | null {
  const p = pathOf(url);
  if (p.startsWith('/hospital')) return 'hospital';
  if (p.startsWith('/commune')) return 'commune';
  if (p.startsWith('/citizen')) return 'citizen';
  if (p.startsWith('/portal')) return 'portal';
  if (p.startsWith('/school')) return 'school';
  if (p.startsWith('/id-office')) return 'idOffice';
  if (p.startsWith('/passport')) return 'passport';
  if (p.startsWith('/police')) return 'police';
  if (p.startsWith('/verify')) return 'verify';
  if (p.startsWith('/exchange')) return 'exchange';
  return null;
}

/** Close a popover on outside click, Esc, or when focus moves into a pane (iframe). */
function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && close();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', close);
    };
  }, [open, close]);
  return ref;
}

// ── pane header: the coloured bar is the screen picker ─────────────────────
function PaneHeader({ pane, url, onChange, onReload }: { pane: 'L' | 'R'; url: string; onChange: (url: string) => void; onReload: () => void }) {
  const { t } = useTranslation();
  const users = useDemoUsers();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const ref = useDismiss(open, close);
  const options: { url: string; inst: Inst; label: string }[] = [
    { url: '/hospital', inst: 'hospital', label: t('screens.hospital') },
    { url: '/commune', inst: 'commune', label: t('screens.commune') },
    ...(users.data ?? []).map((u) => ({ url: `/citizen?as=${u.id}`, inst: 'citizen' as const, label: `CamDigiKey — ${u.nameLatin}` })),
    { url: '/portal', inst: 'portal', label: t('screens.portal') },
    { url: '/school', inst: 'school', label: t('screens.school') },
    { url: '/id-office', inst: 'idOffice', label: t('screens.idOffice') },
    { url: '/passport', inst: 'passport', label: t('screens.passport') },
    // Family book: a prototype outside the MVP, offered only with the feature on.
    ...(FEATURES.familyBook ? [{ url: '/police', inst: 'police' as const, label: t('screens.police') }] : []),
    { url: '/verify', inst: 'verify', label: t('screens.verify') },
    { url: '/exchange', inst: 'exchange', label: t('screens.exchange') },
  ];
  const current = instOf(url) ?? 'verify';
  const as = new URLSearchParams(url.split('?')[1] ?? '').get('as');
  const who = current === 'citizen' ? users.data?.find((u) => u.id === as) : undefined;
  // An account opened during the demo (a teen registering with a new ID card) is not in the cached list yet.
  const unknownAccount = current === 'citizen' && !!as && !!users.data && !who;
  const { refetch: refetchUsers } = users;
  useEffect(() => {
    if (unknownAccount) void refetchUsers();
  }, [unknownAccount, refetchUsers]);
  const label = who ? `CamDigiKey — ${who.nameLatin}` : t(`screens.${current}`);
  const Icon = THEMES[current].icon;
  const bg = current === 'exchange' ? '#0f172a' : THEMES[current].accent;

  return (
    <div ref={ref} className="relative flex shrink-0 items-stretch text-white" style={{ background: bg }}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        data-testid={`pane-${pane}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${pane === 'L' ? t('presenter.left') : t('presenter.right')}: ${label} — ${t('presenter.chooseScreen')}`}
        className="flex min-w-0 flex-1 items-center gap-2 px-3 py-1.5 text-left hover:bg-white/10"
      >
        <Icon className="size-5 shrink-0" />
        <span className="min-w-0 flex-1 truncate font-display text-base font-bold">{label}</span>
        <ChevronDown className={cx('size-4 shrink-0 transition-transform', open && 'rotate-180')} />
      </button>
      <button type="button" onClick={onReload} className="px-2 hover:bg-white/10" title={t('presenter.reload')} aria-label={t('presenter.reload')}>
        <RefreshCw className="size-4" />
      </button>
      {open && (
        <div role="listbox" data-no-clicker className="absolute inset-x-1 top-full z-40 mt-1 max-h-[60vh] overflow-y-auto rounded-lg border border-slate-200 bg-white p-1 text-slate-800 shadow-xl">
          {options.map((o) => {
            const OIcon = THEMES[o.inst].icon;
            const selected = o.url === url || (o.inst === current && o.inst !== 'citizen' && pathOf(o.url) === pathOf(url));
            return (
              <button
                key={o.url}
                role="option"
                aria-selected={selected}
                type="button"
                onClick={() => {
                  setOpen(false);
                  onChange(o.url);
                }}
                className={cx('flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-slate-100', selected && 'bg-slate-100 font-semibold')}
              >
                <span className="grid size-6 shrink-0 place-items-center rounded-full text-white" style={{ background: o.inst === 'exchange' ? '#0f172a' : THEMES[o.inst].accent }}>
                  <OIcon className="size-3.5" />
                </span>
                <span className="truncate">{o.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ── bar items ──────────────────────────────────────────────────────────────
function ScenarioClock({ timer, scenario }: { timer?: ScenarioTimer; scenario: string }) {
  const { t } = useTranslation();
  const { n } = usePrefs();
  const [now, setNow] = useState(() => Date.now());
  const running = !!timer && timer.scenario === scenario && !timer.end;
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [running]);
  const ms = timer && timer.scenario === scenario ? Math.max(0, (timer.end ?? now) - timer.start) : 0;
  const s = Math.floor(ms / 1000);
  const text = `${n(Math.floor(s / 60))}:${n(String(s % 60).padStart(2, '0'))}`;
  return (
    <span
      data-testid="scenario-timer"
      title={t('presenter.timer')}
      className={cx('inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 font-mono text-sm font-semibold tabular-nums', running ? 'text-white' : 'text-slate-400')}
    >
      <Timer className="size-4" />
      {scenario} · {text}
    </span>
  );
}

/** Reset needs a 2-second press (mouse, touch or keyboard) — never a single click. */
function HoldToReset({ onConfirm, busy }: { onConfirm: () => void; busy: boolean }) {
  const { t } = useTranslation();
  const [p, setP] = useState(0);
  const raf = useRef<number | null>(null);
  const start = useRef(0);
  const stop = useCallback(() => {
    if (raf.current) cancelAnimationFrame(raf.current);
    raf.current = null;
    setP(0);
  }, []);
  const begin = () => {
    if (busy || raf.current) return;
    start.current = performance.now();
    const tick = (now: number) => {
      const v = Math.min(1, (now - start.current) / 2000);
      setP(v);
      if (v >= 1) {
        raf.current = null;
        setP(0);
        onConfirm();
        return;
      }
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
  };
  useEffect(() => stop, [stop]);
  const R = 9;
  const C = 2 * Math.PI * R;
  return (
    <button
      type="button"
      data-testid="reset-hold"
      disabled={busy}
      onPointerDown={begin}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) {
          e.preventDefault();
          begin();
        }
      }}
      onKeyUp={(e) => (e.key === 'Enter' || e.key === ' ') && stop()}
      className="flex w-full select-none items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-left text-sm font-semibold text-red-800 hover:bg-red-100 disabled:opacity-60"
    >
      <span className="relative grid size-7 shrink-0 place-items-center">
        <svg viewBox="0 0 24 24" className="absolute inset-0 size-7 -rotate-90" aria-hidden>
          <circle cx="12" cy="12" r={R} fill="none" stroke="#fecaca" strokeWidth="2.5" />
          <circle cx="12" cy="12" r={R} fill="none" stroke="#dc2626" strokeWidth="2.5" strokeDasharray={C} strokeDashoffset={C * (1 - p)} strokeLinecap="round" />
        </svg>
        {busy ? <Loader2 className="size-3.5 animate-spin" /> : <RotateCcw className="size-3.5" />}
      </span>
      {t('presenter.resetHold')}
    </button>
  );
}

function Toggle({ checked, onChange, children, testid }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode; testid?: string }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 py-1.5 text-sm text-slate-800">
      <span>{children}</span>
      <input type="checkbox" className="size-4 accent-slate-900" checked={checked} onChange={(e) => onChange(e.target.checked)} data-testid={testid} />
    </label>
  );
}

function Segmented<T extends string | number>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5 text-sm text-slate-800">
      <span>{label}</span>
      <div className="flex rounded-lg bg-slate-100 p-0.5" role="radiogroup" aria-label={label}>
        {options.map(([v, l]) => (
          <button
            key={String(v)}
            type="button"
            role="radio"
            aria-checked={v === value}
            onClick={() => onChange(v)}
            className={cx('rounded-md px-2 py-0.5 text-xs font-semibold', v === value ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-200')}
          >
            {l}
          </button>
        ))}
      </div>
    </div>
  );
}

function SettingsMenu({ ui, setUi, resetting, onReset }: { ui: UiPrefs; setUi: (p: Partial<UiPrefs>) => void; resetting: boolean; onReset: () => void }) {
  const { t } = useTranslation();
  const { prefs, set } = usePrefs();
  const [open, setOpen] = useState(false);
  const [zoom, setZoom] = useState<Zoom>(loadZoom);
  const close = useCallback(() => setOpen(false), []);
  const ref = useDismiss(open, close);
  return (
    <div ref={ref} className="relative" data-no-clicker>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        data-testid="settings"
        aria-expanded={open}
        aria-label={t('presenter.settings')}
        title={t('presenter.settings')}
        className={cx('grid size-9 place-items-center rounded-lg hover:bg-white/15', open && 'bg-white/15')}
      >
        <Settings className="size-5" />
      </button>
      {open && (
        <div className="absolute right-0 top-full z-50 mt-2 w-80 divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white p-3 text-slate-800 shadow-2xl" data-testid="settings-menu">
          <div className="pb-2">
            <Toggle checked={ui.auto} onChange={(v) => setUi({ auto: v })} testid="opt-auto">
              {t('presenter.autoLayout')}
            </Toggle>
            <Toggle checked={ui.single} onChange={(v) => setUi({ single: v })} testid="opt-single">
              {t('presenter.singlePanel')}
            </Toggle>
            <a href="/exchange" target="_blank" rel="noreferrer" className="flex items-center gap-2 py-1.5 text-sm font-semibold text-sky-700 hover:underline">
              <ExternalLink className="size-4" /> {t('presenter.openExchange')}
            </a>
          </div>
          <div className="py-2">
            <Segmented
              label={t('presenter.language')}
              value={prefs.lang}
              options={[
                ['km', 'ខ្មែរ'],
                ['en', 'EN'],
              ]}
              onChange={(lang) => set({ lang, khmerNumerals: lang === 'km' })}
            />
            <Segmented
              label={t('presenter.numerals')}
              value={prefs.khmerNumerals ? 'kh' : 'latin'}
              options={[
                ['kh', t('presenter.numeralsKh')],
                ['latin', t('presenter.numeralsLatin')],
              ]}
              onChange={(v) => set({ khmerNumerals: v === 'kh' })}
            />
            <Toggle checked={prefs.showLunar} onChange={(v) => set({ showLunar: v })}>
              {t('presenter.lunar')}
            </Toggle>
            <Segmented
              label={t('presenter.zoom')}
              value={zoom}
              options={ZOOMS.map((z) => [z, `${z}%`] as [Zoom, string])}
              onChange={(z) => {
                saveZoom(z);
                setZoom(z);
              }}
            />
          </div>
          <div className="pt-2">
            <HoldToReset busy={resetting} onConfirm={onReset} />
          </div>
        </div>
      )}
    </div>
  );
}

function StepIcon({ status, current }: { status: StepState['status']; current: boolean }) {
  const { t } = useTranslation();
  if (status === 'running') return <Loader2 className="mt-0.5 size-5 shrink-0 animate-spin text-sky-600" aria-label={t('presenter.running')} />;
  if (status === 'done') return <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-emerald-600" aria-label={t('presenter.stepDone')} />;
  if (status === 'failed') return <XCircle className="mt-0.5 size-5 shrink-0 text-red-600" aria-label="failed" />;
  if (current)
    return (
      <span className="mt-0.5 grid size-5 shrink-0 place-items-center" aria-label={t('presenter.stepCurrent')}>
        <span className="size-3.5 rounded-full bg-slate-900 ring-4 ring-sky-300" />
      </span>
    );
  return <Circle className="mt-0.5 size-5 shrink-0 text-slate-400" aria-label={t('presenter.stepUpcoming')} />;
}

// ── page ───────────────────────────────────────────────────────────────────
export default function Presenter() {
  const { t } = useTranslation();
  const { prefs } = usePrefs();
  const qc = useQueryClient();
  const lang = prefs.lang;
  const [state, setState] = useState<State>(loadState);
  const [ui, setUiState] = useState<UiPrefs>(loadUi);
  const [panes, setPanesState] = useState<Panes>(HOME_PANES);
  const [srcs, setSrcs] = useState<Panes>(HOME_PANES);
  const [reloads, setReloads] = useState<[number, number]>([0, 0]);
  const panesRef = useRef<Panes>(HOME_PANES);
  const [overlay, setOverlay] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);
  const [nonce, setNonce] = useState(0);
  const stepsRef = useRef<HTMLOListElement>(null);
  const docked = useMediaQuery(DOCK_QUERY);
  const [drawer, setDrawer] = useState(false);
  const expanded = docked ? ui.sidebar : drawer;

  // The drawer (smaller screens) closes on a click outside it, Esc, or when focus moves into a pane (iframe).
  // The toggle is marked data-sidebar too, so pressing it does not close and reopen the drawer.
  useEffect(() => {
    if (docked || !drawer) return;
    const close = () => setDrawer(false);
    const onDown = (e: PointerEvent) => !(e.target as Element | null)?.closest?.('[data-sidebar]') && close();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', close);
    };
  }, [docked, drawer]);
  useEffect(() => {
    if (docked) setDrawer(false);
  }, [docked]);

  useEffect(() => {
    try {
      sessionStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      /* ignore */
    }
  }, [state]);
  const setUi = (p: Partial<UiPrefs>) =>
    setUiState((cur) => {
      const next = { ...cur, ...p };
      try {
        localStorage.setItem(UI_KEY, JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });

  /** Show a URL in a pane. Within the commune screen, navigate in place (keeps its toasts and inbox state). */
  const setPane = useCallback(async (idx: 0 | 1, url: string) => {
    const cur = panesRef.current[idx];
    if (cur === url) return;
    panesRef.current = idx === 0 ? [url, panesRef.current[1]] : [panesRef.current[0], url];
    setPanesState(panesRef.current);
    if (pathOf(cur) === '/commune' && pathOf(url) === '/commune') {
      const r = await sendRemote('pane.navigate', { url: withPane(url, idx === 0 ? 'L' : 'R') }, idx === 0 ? 'L' : 'R', 1500, 4000);
      if (r.handled && r.ok) return;
    }
    setSrcs((s) => (idx === 0 ? [url, s[1]] : [s[0], url]));
  }, []);
  const setPanes = useCallback(
    (p: Panes) => {
      void setPane(0, p[0]);
      void setPane(1, p[1]);
    },
    [setPane],
  );

  // Steps of prototype features (the family book) appear only when the feature is on.
  const SCENARIOS = useMemo(() => scenariosFor(FEATURES), []);
  const path: DemoPath = PATHS.find((p) => p.key === ui.path) ?? PATHS[0]!;
  const scenario = SCENARIOS.find((s) => s.key === state.scenario) ?? SCENARIOS[0]!;
  const setStep = (id: string, s: StepState) => setState((cur) => ({ ...cur, steps: { ...cur.steps, [id]: s } }));

  const ensureIds = useCallback(async (ctx: DemoCtx) => {
    if (!ctx.ids?.C) ctx.ids = await resolveIds();
    return ctx;
  }, []);

  const onThisPath = (sc: Scenario) => path.scenarios.includes(sc.key);
  /** What "Next" runs in a scenario: the path's steps; in a scenario outside the path (opened from its tab), its main steps. */
  const counts = (sc: Scenario, s: Step) => (onThisPath(sc) ? onPath(path, sc, s) : !s.optional);
  const eligible = (sc: Scenario, s: Step, steps = state.steps) => counts(sc, s) && steps[s.id]?.status !== 'done';

  const runStep = async (step: Step) => {
    const ctx = await ensureIds({ ...state.ctx }).catch((e: unknown) => {
      toastError(e);
      return null;
    });
    if (!ctx) return;
    const owner = SCENARIOS.find((s) => s.steps.includes(step))!;
    setState((cur) => (cur.timer?.scenario === owner.key && !cur.timer.end ? cur : { ...cur, timer: { scenario: owner.key, start: Date.now() } }));
    if (ui.auto) setPanes(step.panes(ctx));
    if (step.overlay) {
      setOverlay(step.overlay[lang]);
      setTimeout(() => setOverlay(null), 2600);
    }
    const finish = (s: StepState, extra: Partial<State> = {}) =>
      setState((cur) => {
        const steps = { ...cur.steps, [step.id]: s };
        const left = owner.steps.some((x) => eligible(owner, x, steps));
        const timer = !left && cur.timer?.scenario === owner.key && !cur.timer.end ? { ...cur.timer, end: Date.now() } : cur.timer;
        return { ...cur, ...extra, steps, timer };
      });
    if (!step.run) {
      finish({ status: 'done', message: step.say[lang] }, { ctx });
      return;
    }
    setStep(step.id, { status: 'running' });
    // Give freshly switched panes a moment to load before acting.
    await new Promise((r) => setTimeout(r, ui.auto ? 900 : 100));
    try {
      const res = await step.run(ctx);
      finish({ status: 'done', message: res.message }, { ctx: { ...ctx } });
      if (res.panes && ui.auto) setPanes(res.panes);
      if (step.expectsRejection) toast.warning(res.message);
    } catch (e) {
      if (step.expectsRejection) {
        // The refusal IS the demo: shown in plain words in the step list, in red on the lane and in the pane
        // (no extra toast here, it would cover the pane's own).
        finish({ status: 'done', message: `${explain(e)} (${errorCode(e) ?? ''})` }, { ctx: { ...ctx } });
      } else {
        finish({ status: 'failed', message: explain(e) }, { ctx: { ...ctx } });
        toastError(e);
      }
    }
  };

  const nextStep = scenario.steps.find((s) => eligible(scenario, s));
  const scenarioIdx = SCENARIOS.findIndex((s) => s.key === state.scenario);
  const nextScenario = SCENARIOS.slice(scenarioIdx + 1).find(onThisPath);
  const nextScenarioStep = nextScenario?.steps.find((s) => eligible(nextScenario, s));

  /** "Next": run the next step; at the end of a scenario, move on and run the next scenario's first step. */
  const goNext = () => {
    if (nextStep) return void runStep(nextStep);
    if (!nextScenario) return;
    setState((cur) => ({ ...cur, scenario: nextScenario.key }));
    if (nextScenarioStep) void runStep(nextScenarioStep);
  };
  const busy = Object.values(state.steps).some((s) => s.status === 'running');
  const goNextRef = useRef(goNext);
  const busyRef = useRef(busy);
  useEffect(() => {
    goNextRef.current = goNext;
    busyRef.current = busy;
  });

  // Presentation clickers send ArrowRight / PageDown; Space works on a keyboard.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const tag = el?.tagName;
      if (tag === 'SELECT' || tag === 'INPUT' || tag === 'TEXTAREA' || el?.closest?.('[data-no-clicker]')) return;
      if (['ArrowRight', 'PageDown', ' '].includes(e.key)) {
        e.preventDefault();
        if (!busyRef.current) goNextRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Keep the current step in view in the step list (also when the list is opened again).
  const nextId = nextStep?.id;
  useEffect(() => {
    if (nextId) stepsRef.current?.querySelector(`[data-step="${nextId}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [nextId, expanded]);

  const reset = async () => {
    setResetting(true);
    try {
      await call(gw.POST('/admin/reset'));
      await call(inst.POST('/admin/reset'));
      forgetSessions();
      try {
        Object.keys(sessionStorage)
          .filter((k) => k.startsWith('cdk:') || k.startsWith('portal:'))
          .forEach((k) => sessionStorage.removeItem(k));
      } catch {
        /* ignore */
      }
      setState({ ctx: {}, steps: {}, scenario: 'A' });
      panesRef.current = HOME_PANES;
      setPanesState(HOME_PANES);
      setSrcs(HOME_PANES);
      setNonce((n) => n + 1);
      await qc.invalidateQueries();
      toast.success(t('presenter.resetDone'));
    } catch (e) {
      toastError(e);
    } finally {
      setResetting(false);
    }
  };

  const paneIdx = ui.single ? ([0] as const) : ([0, 1] as const);
  const pane = (idx: 0 | 1) => {
    const id = idx === 0 ? 'L' : 'R';
    return (
      <div key={id} className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border border-slate-300 bg-white shadow-sm">
        <PaneHeader pane={id} url={panes[idx]} onChange={(url) => void setPane(idx, url)} onReload={() => setReloads((r) => (idx === 0 ? [r[0] + 1, r[1]] : [r[0], r[1] + 1]))} />
        <iframe key={`${srcs[idx]}-${nonce}-${reloads[idx]}`} src={withPane(srcs[idx], id)} title={panes[idx]} className="min-h-0 w-full flex-1 bg-white" />
      </div>
    );
  };

  const toggleSidebar = () => (docked ? setUi({ sidebar: !ui.sidebar }) : setDrawer((d) => !d));
  const scenarioDone = (s: Scenario) => s.steps.every((st) => !counts(s, st) || state.steps[st.id]?.status === 'done');

  /** The full scenario list: docked beside the screens, or in the drawer on smaller screens. */
  const scenarioPanel = (
    <>
      <div className="grid grid-cols-2 gap-1 p-2" role="tablist">
        {SCENARIOS.map((s) => {
          const done = scenarioDone(s);
          const active = state.scenario === s.key;
          const off = !onThisPath(s);
          return (
            <button
              key={s.key}
              role="tab"
              aria-selected={active}
              data-testid={`scenario-${s.key}`}
              data-on-path={!off}
              title={off ? t('presenter.offPath') : undefined}
              onClick={() => setState((cur) => ({ ...cur, scenario: s.key }))}
              className={cx(
                'flex min-w-0 items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-sm font-semibold',
                active ? 'bg-slate-900 text-white' : done ? 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200' : 'bg-slate-100 text-slate-700 hover:bg-slate-200',
                off && !active && 'border border-dashed border-slate-300 opacity-60',
              )}
            >
              <span className={cx('grid size-6 shrink-0 place-items-center rounded-md font-display font-bold', active ? 'bg-white/15' : 'bg-white')}>{done && !active ? '✓' : s.key}</span>
              <span className="line-clamp-2 leading-tight">{s.short[lang]}</span>
            </button>
          );
        })}
      </div>
      <div className="px-3 pb-1 font-display text-base font-bold leading-snug text-slate-900">{scenario.title[lang]}</div>
      {!onThisPath(scenario) && <div className="mx-3 mb-1 rounded-md bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-800">{t('presenter.offPath')}</div>}
      <ol ref={stepsRef} className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-2 pb-2">
        {scenario.steps.map((step) => {
          const st = state.steps[step.id] ?? { status: 'idle' };
          const isNext = nextStep?.id === step.id;
          const skipped = !counts(scenario, step) && st.status !== 'done';
          return (
            <li
              key={step.id}
              data-step={step.id}
              data-status={st.status}
              aria-current={isNext ? 'step' : undefined}
              className={cx('rounded-lg border p-2', isNext ? 'border-sky-400 bg-sky-50' : 'border-slate-200', skipped && 'opacity-50')}
            >
              <div className="flex items-start gap-2">
                <StepIcon status={st.status} current={isNext} />
                <div className="min-w-0 flex-1">
                  <div className="font-semibold leading-snug text-slate-900">
                    <span className="mr-1 font-mono text-xs text-slate-500">{step.id}</span>
                    {step.label[lang]}
                    {step.optional && <span className="ml-1 rounded bg-slate-100 px-1 text-xs font-normal text-slate-600">{t('presenter.optional')}</span>}
                  </div>
                  <div className={cx('mt-0.5 text-[0.9rem] leading-snug', isNext ? 'text-slate-700' : 'text-slate-600')}>{step.say[lang]}</div>
                  {st.message && (
                    <div
                      data-testid="step-message"
                      className={cx('mt-1 text-sm font-semibold', st.status === 'failed' ? 'text-red-700' : step.expectsRejection ? 'text-red-700' : 'text-emerald-700')}
                    >
                      {st.message}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    // In the drawer, get out of the way so the screen the step acts on is visible.
                    if (!docked) setDrawer(false);
                    void runStep(step);
                  }}
                  disabled={st.status === 'running'}
                  className={cx(
                    'grid size-8 shrink-0 place-items-center rounded-full',
                    st.status === 'done' ? 'bg-emerald-100 text-emerald-700' : st.status === 'failed' ? 'bg-red-100 text-red-700' : 'bg-slate-900 text-white',
                  )}
                  title={t('presenter.run')}
                  aria-label={`${t('presenter.run')} ${step.id}`}
                >
                  {st.status === 'running' ? <Loader2 className="size-4 animate-spin" /> : st.status === 'done' || st.status === 'failed' ? <RotateCcw className="size-4" /> : <Play className="size-4" />}
                </button>
              </div>
            </li>
          );
        })}
      </ol>
    </>
  );

  /** Collapsed: a slim rail with the scenario letters and where the current scenario stands, step by step. */
  const rail = (
    <div className="flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto py-2" data-testid="scenario-rail">
      {SCENARIOS.map((s) => {
        const done = scenarioDone(s);
        const active = state.scenario === s.key;
        const off = !onThisPath(s);
        return (
          <button
            key={s.key}
            type="button"
            aria-pressed={active}
            data-on-path={!off}
            data-testid={`rail-scenario-${s.key}`}
            onClick={() => setState((cur) => ({ ...cur, scenario: s.key }))}
            title={`${s.key} · ${s.short[lang]}`}
            aria-label={`${s.key} · ${s.short[lang]}`}
            className={cx(
              'grid size-9 shrink-0 place-items-center rounded-lg font-display font-bold',
              active ? 'bg-slate-900 text-white' : done ? 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200' : 'bg-slate-100 text-slate-700 hover:bg-slate-200',
              off && !active && 'border border-dashed border-slate-300 opacity-60',
            )}
          >
            {done && !active ? '✓' : s.key}
          </button>
        );
      })}
      <div className="my-1 h-px w-7 shrink-0 bg-slate-200" />
      {scenario.steps.map((step) => {
        const st = state.steps[step.id] ?? { status: 'idle' };
        const isNext = nextStep?.id === step.id;
        const skipped = !counts(scenario, step) && st.status !== 'done';
        return (
          <span
            key={step.id}
            data-rail-step={step.id}
            data-status={st.status}
            title={`${step.id} · ${step.label[lang]}`}
            className={cx(
              'grid h-6 w-10 shrink-0 place-items-center rounded-md font-mono text-[0.7rem] font-semibold',
              st.status === 'done'
                ? 'bg-emerald-100 text-emerald-800'
                : st.status === 'failed'
                  ? 'bg-red-100 text-red-700'
                  : st.status === 'running'
                    ? 'bg-sky-100 text-sky-700'
                    : isNext
                      ? 'bg-sky-50 text-slate-900 ring-2 ring-sky-400'
                      : 'bg-slate-100 text-slate-500',
              skipped && 'opacity-40',
            )}
          >
            {st.status === 'running' ? <Loader2 className="size-3.5 animate-spin" /> : step.id}
          </span>
        );
      })}
    </div>
  );

  const gridCols =
    docked && expanded
      ? ui.single
        ? 'grid-cols-[clamp(15rem,19vw,22rem)_minmax(0,1fr)_clamp(11rem,13vw,17rem)]'
        : 'grid-cols-[clamp(15rem,19vw,22rem)_minmax(0,1fr)_clamp(11rem,13vw,17rem)_minmax(0,1fr)]'
      : ui.single
        ? 'grid-cols-[3.25rem_minmax(0,1fr)_clamp(11rem,13vw,17rem)]'
        : 'grid-cols-[3.25rem_minmax(0,1fr)_clamp(11rem,13vw,17rem)_minmax(0,1fr)]';

  return (
    <Shell inst="presenter" wide projector bare fill>
      <div className="flex min-h-0 flex-1 flex-col gap-2">
        {/* Neutral bar so the institution colours stand out. */}
        <header className="flex shrink-0 items-center gap-2 rounded-xl bg-slate-900 px-3 py-1.5 text-white" data-testid="presenter-bar">
          <button
            type="button"
            data-sidebar
            data-testid="sidebar-toggle"
            onClick={toggleSidebar}
            aria-expanded={expanded}
            aria-label={expanded ? t('presenter.sidebarHide') : t('presenter.sidebarShow')}
            title={expanded ? t('presenter.sidebarHide') : t('presenter.sidebarShow')}
            className={cx('grid size-9 shrink-0 place-items-center rounded-lg hover:bg-white/15', expanded && !docked && 'bg-white/15')}
          >
            {expanded ? <PanelLeftClose className="size-5" /> : <PanelLeftOpen className="size-5" />}
          </button>
          <LivePill dark />
          <ScenarioClock timer={state.timer} scenario={state.scenario} />
          <PathPicker value={path.key} onChange={(p) => setUi({ path: p })} scenarios={SCENARIOS} />
          <div className="ml-auto flex items-center gap-2">
            <SettingsMenu ui={ui} setUi={setUi} resetting={resetting} onReset={() => void reset()} />
            <button
              type="button"
              onClick={goNext}
              disabled={busy || (!nextStep && !nextScenario)}
              data-testid="next"
              title="→ / PageDown / Space"
              className="inline-flex items-center gap-2 rounded-lg bg-sky-500 px-4 py-1.5 font-display text-lg font-bold text-white shadow hover:bg-sky-400 disabled:opacity-50"
            >
              {busy ? <Loader2 className="size-5 animate-spin" /> : null}
              {nextStep || nextScenario ? `${t('presenter.next')} →` : '✓'}
              {(nextStep ?? nextScenarioStep) && <span className="rounded bg-white/20 px-1.5 font-mono text-sm">{(nextStep ?? nextScenarioStep)!.id}</span>}
            </button>
          </div>
        </header>

        {/* Children keep their order (sidebar, L, lane, R, drawer) so toggling never reloads a screen's iframe. */}
        <div className={cx('relative grid min-h-0 flex-1 gap-2', gridCols)}>
          <aside className="flex min-h-0 flex-col rounded-xl border border-slate-200 bg-white" data-testid="scenario-sidebar" data-expanded={expanded}>
            {docked && expanded ? scenarioPanel : rail}
          </aside>

          {pane(0)}
          <ExchangeLane panes={ui.single ? [panes[0]] : panes} />
          {paneIdx.length === 2 && pane(1)}
          <AnimatePresence>
            {!docked && drawer && (
              <motion.div
                key="scenario-drawer"
                data-sidebar
                data-testid="scenario-drawer"
                initial={{ opacity: 0, x: -24 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -24 }}
                transition={{ duration: 0.18 }}
                className="absolute inset-y-0 left-0 z-30 flex w-[min(22rem,calc(100vw-2rem))] flex-col rounded-xl border border-slate-200 bg-white shadow-2xl"
              >
                {scenarioPanel}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
      <AnimatePresence>
        {overlay && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.6 }} className="fixed inset-0 z-50 grid place-items-center bg-slate-950/90">
            <motion.div initial={{ scale: 0.8 }} animate={{ scale: 1 }} transition={{ duration: 1.2 }} className="font-display text-7xl font-bold text-white">
              {overlay}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </Shell>
  );
}
