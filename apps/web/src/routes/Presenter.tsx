import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, ChevronRight, Columns2, ExternalLink, Loader2, Play, RotateCcw, Square, XCircle } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { call, gw, inst } from '../api/client';
import { errorCode, explain, toastError } from '../lib/errors';
import { usePrefs } from '../lib/prefs';
import { useDemoUsers } from '../lib/queries';
import { LivePill, PrefToggles, Shell } from '../ui/Shell';
import { Button, Select, cx } from '../ui/ui';
import { SCENARIOS, forgetSessions, resolveIds, type DemoCtx, type Panes, type Step } from './presenter/scenarios';

type StepState = { status: 'idle' | 'running' | 'done' | 'failed'; message?: string };
const KEY = 'rr:presenter';

function loadState(): { ctx: DemoCtx; steps: Record<string, StepState>; scenario: string } {
  try {
    return { ctx: {}, steps: {}, scenario: 'A', ...(JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as object) };
  } catch {
    return { ctx: {}, steps: {}, scenario: 'A' };
  }
}

const withPane = (url: string, pane: 'L' | 'R') => `${url}${url.includes('?') ? '&' : '?'}pane=${pane}`;

function PanePicker({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const { t } = useTranslation();
  const users = useDemoUsers();
  const base = [
    ['/hospital', t('screens.hospital')],
    ['/commune', t('screens.commune')],
    ['/school', t('screens.school')],
    ['/id-office', t('screens.idOffice')],
    ['/verify', t('screens.verify')],
    ['/exchange', t('screens.exchange')],
  ];
  const citizens = (users.data ?? []).map((u) => [`/citizen?as=${u.id}`, `CamDigiKey — ${u.nameLatin}`]);
  const options = [...base, ...citizens];
  const known = options.some(([v]) => v === value);
  return (
    <Select value={known ? value : '__custom'} onChange={(e) => e.target.value !== '__custom' && onChange(e.target.value)} className="py-1 text-sm" aria-label={label}>
      {!known && <option value="__custom">{value}</option>}
      {options.map(([v, l]) => (
        <option key={v} value={v}>
          {l}
        </option>
      ))}
    </Select>
  );
}

export default function Presenter() {
  const { t } = useTranslation();
  const { prefs } = usePrefs();
  const qc = useQueryClient();
  const lang = prefs.lang;
  const [state, setState] = useState(loadState);
  const [panes, setPanes] = useState<Panes>(['/hospital', '/commune']);
  const [split, setSplit] = useState(true);
  const [auto, setAuto] = useState(true);
  const [overlay, setOverlay] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);
  const [nonce, setNonce] = useState(0);
  const [short, setShort] = useState(true);

  useEffect(() => {
    try {
      sessionStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      /* ignore */
    }
  }, [state]);

  const scenario = SCENARIOS.find((s) => s.key === state.scenario) ?? SCENARIOS[0]!;
  const setStep = (id: string, s: StepState) => setState((cur) => ({ ...cur, steps: { ...cur.steps, [id]: s } }));

  const ensureIds = useCallback(async (ctx: DemoCtx) => {
    if (!ctx.ids?.C || !ctx.ids.teenD) ctx.ids = await resolveIds();
    return ctx;
  }, []);

  const runStep = async (step: Step) => {
    const ctx = await ensureIds({ ...state.ctx }).catch((e: unknown) => {
      toastError(e);
      return null;
    });
    if (!ctx) return;
    if (auto) setPanes(step.panes(ctx));
    if (step.overlay) {
      setOverlay(step.overlay[lang]);
      setTimeout(() => setOverlay(null), 2600);
    }
    if (!step.run) {
      setStep(step.id, { status: 'done', message: step.say[lang] });
      setState((cur) => ({ ...cur, ctx }));
      return;
    }
    setStep(step.id, { status: 'running' });
    // Give freshly switched panes a moment to load before acting.
    await new Promise((r) => setTimeout(r, auto ? 900 : 100));
    try {
      const res = await step.run(ctx);
      setState((cur) => ({ ...cur, ctx: { ...ctx }, steps: { ...cur.steps, [step.id]: { status: 'done', message: res.message } } }));
      if (res.panes && auto) setPanes(res.panes);
      if (step.expectsRejection) toast.warning(res.message);
    } catch (e) {
      setState((cur) => ({ ...cur, ctx: { ...ctx } }));
      if (step.expectsRejection) {
        // The refusal IS the demo: show it in plain words.
        setStep(step.id, { status: 'done', message: `${explain(e)} (${errorCode(e) ?? ''})` });
        toastError(e);
      } else {
        setStep(step.id, { status: 'failed', message: explain(e) });
        toastError(e);
      }
    }
  };

  const eligible = (s: Step) => !(short && s.optional) && state.steps[s.id]?.status !== 'done';
  const nextStep = scenario.steps.find(eligible);
  const scenarioIdx = SCENARIOS.findIndex((s) => s.key === state.scenario);
  const nextScenario = SCENARIOS[scenarioIdx + 1];

  /** "Next": run the next step; at the end of a scenario, move on and run the next scenario's first step. */
  const goNext = () => {
    if (nextStep) return void runStep(nextStep);
    if (!nextScenario) return;
    setState((cur) => ({ ...cur, scenario: nextScenario.key }));
    const first = nextScenario.steps.find(eligible);
    if (first) void runStep(first);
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
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'SELECT' || tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (['ArrowRight', 'PageDown', ' '].includes(e.key)) {
        e.preventDefault();
        if (!busyRef.current) goNextRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const reset = async () => {
    if (!window.confirm(t('presenter.resetConfirm'))) return;
    setResetting(true);
    try {
      await call(gw.POST('/admin/reset'));
      await call(inst.POST('/admin/reset'));
      forgetSessions();
      try {
        Object.keys(sessionStorage)
          .filter((k) => k.startsWith('cdk:'))
          .forEach((k) => sessionStorage.removeItem(k));
      } catch {
        /* ignore */
      }
      setState({ ctx: {}, steps: {}, scenario: 'A' });
      setPanes(['/hospital', '/commune']);
      setNonce((n) => n + 1);
      await qc.invalidateQueries();
      toast.success(t('presenter.resetDone'));
    } catch (e) {
      toastError(e);
    } finally {
      setResetting(false);
    }
  };

  return (
    <Shell inst="presenter" wide projector bare>
      <div className="flex h-[calc(100vh-56px)] flex-col gap-3">
        <header className="flex flex-wrap items-center gap-2 rounded-xl bg-accent px-4 py-2 text-white">
          <div className="font-display text-xl font-bold">{t('presenter.title')}</div>
          <LivePill dark />
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 text-sm">
              <input type="checkbox" checked={short} onChange={(e) => setShort(e.target.checked)} /> {t('presenter.short')}
            </label>
            <label className="flex items-center gap-1.5 text-sm">
              <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> {t('presenter.autoLayout')}
            </label>
            <button onClick={() => setSplit((s) => !s)} className="inline-flex items-center gap-1 rounded-md bg-white/15 px-2 py-1 text-sm font-semibold hover:bg-white/25">
              {split ? <Square className="size-4" /> : <Columns2 className="size-4" />} {split ? t('presenter.single') : t('presenter.split')}
            </button>
            <a href="/exchange" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-md bg-white/15 px-2 py-1 text-sm font-semibold hover:bg-white/25">
              <ExternalLink className="size-4" /> {t('presenter.openExchange')}
            </a>
            <PrefToggles dark />
            <Button variant="danger" icon={<RotateCcw className="size-4" />} loading={resetting} onClick={() => void reset()}>
              {t('presenter.reset')}
            </Button>
          </div>
        </header>

        <div className="grid min-h-0 flex-1 grid-cols-[360px_1fr] gap-3">
          <aside className="flex min-h-0 flex-col rounded-xl border border-slate-200 bg-white">
            <div className="grid grid-cols-6 gap-1 p-2">
              {SCENARIOS.map((s) => {
                const done = s.steps.every((st) => state.steps[st.id]?.status === 'done');
                return (
                  <button
                    key={s.key}
                    onClick={() => setState((cur) => ({ ...cur, scenario: s.key }))}
                    className={cx('rounded-lg py-2 font-display text-lg font-bold', state.scenario === s.key ? 'bg-accent text-white' : done ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-700')}
                  >
                    {s.key}
                  </button>
                );
              })}
            </div>
            <div className="px-3 pb-2 font-display text-lg font-bold">{scenario.title[lang]}</div>
            <ol className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 pb-3">
              {scenario.steps.map((step, i) => {
                const st = state.steps[step.id] ?? { status: 'idle' };
                const isNext = nextStep?.id === step.id;
                return (
                  <li
                    key={step.id}
                    data-step={step.id}
                    data-status={st.status}
                    className={cx('rounded-lg border p-2.5', isNext ? 'border-accent bg-accent-soft' : 'border-slate-200', short && step.optional && st.status !== 'done' && 'opacity-50')}
                  >
                    <div className="flex items-start gap-2">
                      <span className="mt-0.5 font-mono text-sm text-slate-400">{i + 1}</span>
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold leading-snug">
                          {step.label[lang]}
                          {step.optional && <span className="ml-1 rounded bg-slate-100 px-1 text-xs font-normal text-slate-500">{t('presenter.optional')}</span>}
                        </div>
                        <div className="text-sm leading-snug text-slate-500">{step.say[lang]}</div>
                        {st.message && (
                          <div className={cx('mt-1 text-sm font-semibold', st.status === 'failed' ? 'text-red-700' : step.expectsRejection ? 'text-amber-700' : 'text-emerald-700')}>{st.message}</div>
                        )}
                      </div>
                      <button
                        onClick={() => void runStep(step)}
                        disabled={st.status === 'running'}
                        className={cx('grid size-9 shrink-0 place-items-center rounded-full', st.status === 'done' ? 'bg-emerald-100 text-emerald-700' : st.status === 'failed' ? 'bg-red-100 text-red-700' : 'bg-accent text-white')}
                        title={t('presenter.run')}
                        aria-label={`${t('presenter.run')} ${step.id}`}
                      >
                        {st.status === 'running' ? <Loader2 className="size-4 animate-spin" /> : st.status === 'done' ? <CheckCircle2 className="size-5" /> : st.status === 'failed' ? <XCircle className="size-5" /> : <Play className="size-4" />}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ol>
            <div className="border-t border-slate-100 p-3">
              <Button
                className="w-full py-3 text-lg"
                icon={<ChevronRight className="size-5" />}
                disabled={busy || (!nextStep && !nextScenario)}
                onClick={goNext}
                data-testid="next"
              >
                {nextStep ? `${t('presenter.next')}: ${nextStep.label[lang]}` : nextScenario ? `${t('presenter.next')}: ${nextScenario.title[lang]}` : '✓'}
              </Button>
              <div className="mt-1 text-center text-xs text-slate-400">→ / PageDown / Space</div>
            </div>
          </aside>

          <section className={cx('grid min-h-0 gap-3', split ? 'grid-cols-2' : 'grid-cols-1')}>
            {(split ? ([0, 1] as const) : ([0] as const)).map((idx) => {
              const pane = idx === 0 ? 'L' : 'R';
              return (
                <div key={idx} className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-slate-300 bg-white shadow-sm">
                  <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-2 py-1">
                    <span className="font-mono text-xs text-slate-400">{pane}</span>
                    <PanePicker value={panes[idx]} label={idx === 0 ? t('presenter.left') : t('presenter.right')} onChange={(v) => setPanes((p) => (idx === 0 ? [v, p[1]] : [p[0], v]))} />
                  </div>
                  <iframe key={`${panes[idx]}-${nonce}`} src={withPane(panes[idx], pane)} title={panes[idx]} className="min-h-0 w-full flex-1 bg-white" />
                </div>
              );
            })}
          </section>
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
