import { IS_EMBEDDED } from './env';

/**
 * Presenter mode: bring the field a step just filled to the middle of its pane and ring it for 1.5 s,
 * so nobody has to scroll on the projector. Does nothing outside the presenter's panes.
 */
export function spotlight(target: Element | string | null | undefined, opts: { force?: boolean; block?: ScrollLogicalPosition } = {}): void {
  if (!IS_EMBEDDED && !opts.force) return;
  const el = typeof target === 'string' ? document.querySelector(target) : target;
  if (!el) return;
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  el.scrollIntoView({ block: opts.block ?? 'center', behavior: reduce ? 'auto' : 'smooth' });
  el.classList.remove('rr-spot');
  void (el as HTMLElement).offsetWidth; // restart the animation
  el.classList.add('rr-spot');
  window.setTimeout(() => el.classList.remove('rr-spot'), 1500);
}

/** Spotlight once the element exists (it may render after the data arrives). */
export function spotlightWhenReady(selector: string, timeoutMs = 4000, opts: { block?: ScrollLogicalPosition } = {}): void {
  if (!IS_EMBEDDED) return;
  const end = Date.now() + timeoutMs;
  const tick = () => {
    const el = document.querySelector(selector);
    if (el) spotlight(el, opts);
    else if (Date.now() < end) window.setTimeout(tick, 120);
  };
  tick();
}
