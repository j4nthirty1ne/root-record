import { RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { usePrefs } from '../../lib/prefs';
import { useExchange } from '../../realtime/ExchangeProvider';
import { cx } from '../../ui/ui';
import { KbachBand, KbachLotus } from '../kbach';

/** Live, polling, connecting or offline: the CamDX feed, as a pill on the maroon band. */
function LiveStatus() {
  const { t } = useTranslation();
  const { status } = useExchange();
  const dot = { live: 'bg-emerald-400', polling: 'bg-amber-400', connecting: 'bg-stone-300', offline: 'bg-red-400' }[status];
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-[13px] font-semibold text-white">
      <span className={cx('size-2 rounded-full', dot, status === 'live' && 'animate-pulse motion-reduce:animate-none')} />
      {t(`common.${status}`)}
    </span>
  );
}

/** Language, numerals and the lunar date as one segmented control; a pressed segment is white with maroon text. */
function PrefSegments() {
  const { t } = useTranslation();
  const { prefs, set } = usePrefs();
  const seg = (pressed: boolean) =>
    cx(
      'rounded-md px-2.5 py-1 text-[13px] font-bold transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-gold-300',
      pressed ? 'bg-white text-maroon-700 shadow-sm' : 'text-white hover:bg-white/15',
    );
  return (
    <div className="flex items-center gap-0.5 rounded-lg bg-white/10 p-0.5" role="group" aria-label={t('portal.displayOptions')}>
      <button className={seg(prefs.lang === 'en')} aria-pressed={prefs.lang === 'en'} onClick={() => set({ lang: prefs.lang === 'km' ? 'en' : 'km', khmerNumerals: prefs.lang === 'en' })} title="Language">
        EN
      </button>
      <button className={seg(!prefs.khmerNumerals)} aria-pressed={!prefs.khmerNumerals} onClick={() => set({ khmerNumerals: !prefs.khmerNumerals })} title="Numerals">
        123
      </button>
      <button className={seg(prefs.showLunar)} aria-pressed={prefs.showLunar} onClick={() => set({ showLunar: !prefs.showLunar })} title="Lunar date" lang="km">
        {t('common.lunarToggle')}
      </button>
    </div>
  );
}

/**
 * The citizen portal's header: a maroon band with a generic emblem (a lotus in a gold ring: no real coat of arms or
 * ministry logo), the portal's name, a PROTOTYPE pill, the live status, the display options and refresh, and a thin
 * Kbach band along the bottom. Sticky, with a slight blur once the page scrolls.
 */
export function PortalHeader({ title, onRefresh }: { title: string; onRefresh: () => void }) {
  const { t } = useTranslation();
  const [scrolled, setScrolled] = useState(false);
  const ref = useRef<HTMLElement>(null);
  // The sticky sub-nav and the sticky aside sit right under the header: publish its height (two rows on a phone).
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const root = document.documentElement;
    const ro = new ResizeObserver(() => root.style.setProperty('--portal-header-h', `${el.offsetHeight}px`));
    ro.observe(el);
    return () => {
      ro.disconnect();
      root.style.removeProperty('--portal-header-h');
    };
  }, []);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 4);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  return (
    <header
      ref={ref}
      data-portal-header
      className={cx(
        'no-print sticky top-0 z-40 text-white transition-[background-color,box-shadow] duration-200',
        scrolled ? 'bg-maroon-900/90 shadow-lg shadow-maroon-900/20 backdrop-blur-md' : 'bg-gradient-to-r from-maroon-900 to-maroon-700',
      )}
    >
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5 sm:flex-nowrap sm:px-6">
        <div className="grid size-11 shrink-0 place-items-center rounded-full bg-white/10 text-gold-300 ring-2 ring-gold-500/80">
          <KbachLotus size={24} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate font-portal text-lg font-bold leading-tight" lang="km">
              {title}
            </span>
            <span className="hidden shrink-0 rounded-full border border-gold-300/60 px-2 py-0.5 text-[13px] font-bold leading-snug text-gold-50 md:inline" lang="km">
              {t('portal.prototypePill')}
            </span>
          </div>
          <div className="truncate text-[13px] leading-snug text-white/80">{t('portal.headerSubtitle')}</div>
        </div>
        {/* On a phone the title keeps the first row; the controls move to a second one. */}
        <div className="order-last flex w-full items-center justify-between gap-2 sm:order-none sm:w-auto sm:justify-end sm:gap-3">
          <LiveStatus />
          <PrefSegments />
        </div>
        <button
          onClick={onRefresh}
          className="rounded-md p-2 text-white transition-colors duration-150 hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-gold-300"
          title={t('common.refresh')}
          aria-label={t('common.refresh')}
        >
          <RefreshCw className="size-4" />
        </button>
      </div>
      <KbachBand size={12} opacity={0.6} className="text-gold-500" />
    </header>
  );
}
