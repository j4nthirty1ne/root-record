import type { LucideIcon } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { cx } from '../../ui/ui';

export interface SubNavItem {
  id: string;
  icon: LucideIcon;
  label: string;
  /** A count badge (things waiting for the person). */
  count?: number;
}

const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
/** From lg up the aside is sticky, so its sections are always in view: they do not take part in the scroll-spy. */
const stickyAside = (el: Element) => !!el.closest('aside') && window.matchMedia('(min-width: 1024px)').matches;

/**
 * The portal's section nav: a sticky white bar under the header. Scroll-spy marks the section in view (maroon text and
 * a gold underline); on small screens it scrolls sideways with snap and fades at the edges that have more.
 */
export function PortalSubNav({ items, label, className }: { items: SubNavItem[]; label: string; className?: string }) {
  const [active, setActive] = useState(items[0]?.id ?? '');
  const [fade, setFade] = useState({ left: false, right: false });
  const bar = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const ids = items.map((i) => i.id).join(',');

  // Publish the bar's height: the aside sticks below it, and sections scroll to just under it.
  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    const root = document.documentElement;
    const ro = new ResizeObserver(() => root.style.setProperty('--portal-subnav-h', `${el.offsetHeight}px`));
    ro.observe(el);
    return () => {
      ro.disconnect();
      root.style.removeProperty('--portal-subnav-h');
    };
  }, []);

  // Scroll-spy: the last section whose top has passed under the bars.
  useEffect(() => {
    let raf = 0;
    const update = () => {
      raf = 0;
      const offset = (bar.current?.getBoundingClientRect().bottom ?? 0) + 24;
      let current = ids.split(',')[0] ?? '';
      let best = -Infinity;
      for (const id of ids.split(',')) {
        const el = document.getElementById(id);
        if (!el || stickyAside(el)) continue;
        const top = el.getBoundingClientRect().top - offset;
        if (top <= 0 && top > best) {
          best = top;
          current = id;
        }
      }
      setActive(current);
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [ids]);

  // Edge fades: only where there is more to scroll to.
  const measure = useCallback(() => {
    const s = scroller.current;
    if (!s) return;
    setFade({ left: s.scrollLeft > 4, right: s.scrollLeft + s.clientWidth < s.scrollWidth - 4 });
  }, []);
  useEffect(() => {
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [measure, ids]);

  // Keep the active tab in view sideways (never scrolls the page).
  useEffect(() => {
    const s = scroller.current;
    const tab = s?.querySelector<HTMLElement>(`[data-nav="${active}"]`);
    if (!s || !tab) return;
    const left = tab.offsetLeft - s.clientWidth / 2 + tab.clientWidth / 2;
    s.scrollTo({ left, behavior: reduceMotion() ? 'auto' : 'smooth' });
  }, [active]);

  const go = (id: string) => {
    setActive(id);
    document.getElementById(id)?.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'start' });
  };
  const mask = `linear-gradient(to right, ${fade.left ? 'transparent' : 'black'} 0, black 32px, black calc(100% - 32px), ${fade.right ? 'transparent' : 'black'} 100%)`;

  return (
    <nav
      ref={bar}
      aria-label={label}
      className={cx('portal-subnav no-print sticky z-30 ml-[calc(50%-50vw)] w-screen border-b border-stone-200 bg-white/95 shadow-[0_6px_16px_-12px_rgb(28_27_31/0.25)] backdrop-blur', className)}
    >
      <div
        ref={scroller}
        onScroll={measure}
        className="mx-auto flex max-w-7xl snap-x snap-mandatory gap-1 overflow-x-auto px-4 [scrollbar-width:none] sm:px-6 [&::-webkit-scrollbar]:hidden"
        style={{ maskImage: mask, WebkitMaskImage: mask }}
      >
        {items.map(({ id, icon: Icon, label: text, count }) => {
          const on = id === active;
          return (
            <button
              key={id}
              data-nav={id}
              onClick={() => go(id)}
              aria-current={on ? 'true' : undefined}
              className={cx(
                'relative inline-flex shrink-0 snap-start items-center gap-1.5 whitespace-nowrap px-3 py-3.5 text-[15px] font-semibold transition-colors duration-150 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gold-500',
                'after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:rounded-full after:transition-colors',
                on ? 'text-maroon-700 after:bg-gold-500' : 'text-ink-600 after:bg-transparent hover:text-ink-900',
              )}
            >
              <Icon className="size-4" aria-hidden /> {text}
              {!!count && <span className="grid min-w-5 place-items-center rounded-full bg-maroon-700 px-1.5 text-xs font-bold leading-5 text-white">{count}</span>}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
