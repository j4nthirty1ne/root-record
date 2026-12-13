import { Activity, Baby, BookUser, Building2, GraduationCap, IdCard, KeyRound, Landmark, Network, Plane, Presentation, RefreshCw, ShieldCheck } from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Toaster } from 'sonner';
import { PortalHeader } from '../components/portal/PortalHeader';
import { IS_EMBEDDED } from '../lib/env';
import { usePrefs } from '../lib/prefs';
import { useExchange } from '../realtime/ExchangeProvider';
import { PortalSkin } from './skin';
import { cx } from './ui';

export type Institution = 'hospital' | 'commune' | 'citizen' | 'portal' | 'school' | 'idOffice' | 'passport' | 'police' | 'verify' | 'exchange' | 'presenter' | 'home';

/** Each institution has its own look so it is obvious they are separate systems. Generic icons only. */
export const THEMES: Record<Institution, { accent: string; soft: string; icon: typeof Baby; member?: string }> = {
  hospital: { accent: '#0d9488', soft: '#ccfbf1', icon: Baby, member: 'MOH' },
  commune: { accent: '#4f46e5', soft: '#e0e7ff', icon: Building2, member: 'MOI' },
  citizen: { accent: '#1e3a8a', soft: '#dbeafe', icon: KeyRound, member: 'CAMDIGIKEY' },
  // The citizen portal's maroon-700 / maroon-50 tokens (styles.css).
  portal: { accent: '#8a1c2b', soft: '#fbf3f3', icon: Landmark, member: 'PORTAL' },
  school: { accent: '#15803d', soft: '#dcfce7', icon: GraduationCap, member: 'MOEYS' },
  idOffice: { accent: '#b45309', soft: '#fef3c7', icon: IdCard, member: 'GDI' },
  passport: { accent: '#0e7490', soft: '#cffafe', icon: Plane, member: 'PASSPORT' },
  police: { accent: '#9a3412', soft: '#ffedd5', icon: BookUser, member: 'COMMUNE_POLICE' },
  verify: { accent: '#475569', soft: '#f1f5f9', icon: ShieldCheck },
  exchange: { accent: '#38bdf8', soft: '#0f172a', icon: Network },
  presenter: { accent: '#7c3aed', soft: '#ede9fe', icon: Presentation },
  home: { accent: '#334155', soft: '#f1f5f9', icon: Activity },
};

export function LivePill({ dark }: { dark?: boolean }) {
  const { t } = useTranslation();
  const { status } = useExchange();
  const dot = { live: 'bg-emerald-500', polling: 'bg-amber-500', connecting: 'bg-slate-400', offline: 'bg-red-500' }[status];
  return (
    <span className={cx('inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold', dark ? 'bg-white/10 text-slate-200' : 'bg-slate-100 text-slate-700')}>
      <span className={cx('size-2 rounded-full', dot, status === 'live' && 'animate-pulse')} />
      {t(`common.${status}`)}
    </span>
  );
}

export function PrefToggles({ dark }: { dark?: boolean }) {
  const { t } = useTranslation();
  const { prefs, set } = usePrefs();
  const btn = cx('rounded-md px-2 py-1 text-xs font-bold', dark ? 'bg-white/10 hover:bg-white/20 text-slate-100' : 'bg-slate-100 hover:bg-slate-200 text-slate-700');
  return (
    <div className="flex items-center gap-1">
      <button className={btn} onClick={() => set({ lang: prefs.lang === 'km' ? 'en' : 'km', khmerNumerals: prefs.lang === 'en' })} title="Language">
        {t('common.lang')}
      </button>
      <button className={btn} onClick={() => set({ khmerNumerals: !prefs.khmerNumerals })} title="Numerals">
        {prefs.khmerNumerals ? t('common.numeralsLatin') : t('common.numeralsKh')}
      </button>
      <button className={cx(btn, !prefs.showLunar && 'opacity-50')} onClick={() => set({ showLunar: !prefs.showLunar })} title="Lunar date">
        {t('common.lunarToggle')}
      </button>
    </div>
  );
}

export function Shell({
  inst,
  title,
  children,
  wide,
  dark,
  projector,
  bare,
  fill,
}: {
  inst: Institution;
  title?: ReactNode;
  children: ReactNode;
  wide?: boolean;
  dark?: boolean;
  projector?: boolean;
  bare?: boolean;
  /** Exactly one viewport high, no page scroll (the presenter). */
  fill?: boolean;
}) {
  const { t } = useTranslation();
  const { refreshAll } = useExchange();
  const theme = THEMES[inst];
  const Icon = theme.icon;
  const style = { '--accent': theme.accent, '--accent-soft': theme.soft, '--accent-ink': dark ? '#0b1120' : '#ffffff' } as CSSProperties;
  /** The citizen portal has its own look ("Modern Khmer civic"): warm paper, its own header and type. */
  const portal = inst === 'portal';
  return (
    <div
      style={style}
      className={cx('flex flex-col', fill ? 'h-dvh overflow-hidden' : 'min-h-screen', dark ? 'dark-surface' : portal ? 'portal-ui bg-paper font-portal text-ink-900' : 'bg-slate-50', projector && 'projector')}
    >
      {portal && !bare && !IS_EMBEDDED && <PortalHeader title={typeof title === 'string' ? title : t('screens.portal')} onRefresh={refreshAll} />}
      {/* Inside the presenter's panes the presenter draws the coloured header (it is the screen picker). */}
      {!portal && !bare && !IS_EMBEDDED && (
        <header className={cx('no-print border-b', dark ? 'border-white/10 bg-[#0b1120]' : 'border-transparent bg-accent text-accent-ink')}>
          <div className={cx('mx-auto flex items-center gap-3 px-4 py-2.5', wide ? 'max-w-none' : 'max-w-6xl')}>
            {/* Mock emblem: a generic icon in a circle — no real government logos or seals. */}
            <div className={cx('grid size-10 place-items-center rounded-full ring-2', dark ? 'bg-sky-400/15 text-sky-300 ring-sky-400/40' : 'bg-white/15 ring-white/50')}>
              <Icon className="size-5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate font-display text-lg font-bold leading-tight">{title ?? t(`screens.${inst}`)}</div>
              {theme.member && <div className="truncate text-xs opacity-80">{t(`members.${theme.member}`)}</div>}
            </div>
            {/* On a phone the title needs the room: the live pill shows from sm up. */}
            <div className="hidden sm:block">
              <LivePill dark={dark} />
            </div>
            {!IS_EMBEDDED && <PrefToggles dark={dark} />}
            <button
              onClick={refreshAll}
              className={cx('rounded-md p-1.5', dark ? 'hover:bg-white/10' : 'hover:bg-white/15')}
              title={t('common.refresh')}
              aria-label={t('common.refresh')}
            >
              <RefreshCw className="size-4" />
            </button>
          </div>
        </header>
      )}
      <main
        className={cx(
          'mx-auto w-full flex-1',
          fill ? 'flex min-h-0 flex-col px-2 pt-2' : IS_EMBEDDED ? 'px-3 py-3' : portal ? 'px-4 py-6 sm:px-6' : 'px-4 py-4',
          wide ? 'max-w-none' : portal ? 'max-w-7xl' : 'max-w-6xl',
        )}
      >
        <PortalSkin.Provider value={portal}>{children}</PortalSkin.Provider>
      </main>
      {/* Shown once: the presenter has its own, so its panes leave it out. */}
      {!IS_EMBEDDED && <footer className={cx('no-print text-center', portal ? 'pb-4 text-[13px] text-ink-600' : 'text-xs text-slate-500', fill ? 'py-1' : 'py-2')}>{t('common.prototype')}</footer>}
      <Toaster richColors position={IS_EMBEDDED ? 'bottom-center' : fill ? 'top-center' : projector ? 'bottom-right' : 'top-right'} toastOptions={{ style: { fontFamily: 'var(--font-sans)', fontSize: projector ? 17 : 15 } }} />
    </div>
  );
}
