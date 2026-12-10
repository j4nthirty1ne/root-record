/**
 * Projector zoom: scales every rem-based size through the root font-size. Persisted in localStorage, so the
 * presenter and the screens in its panes (same origin) follow the same setting.
 */
export const ZOOMS = [100, 115, 125] as const;
export type Zoom = (typeof ZOOMS)[number];
const KEY = 'rr:zoom';

export function loadZoom(): Zoom {
  try {
    const v = Number(localStorage.getItem(KEY));
    return (ZOOMS as readonly number[]).includes(v) ? (v as Zoom) : 100;
  } catch {
    return 100;
  }
}

function applyZoom(z: Zoom): void {
  document.documentElement.style.fontSize = z === 100 ? '' : `${z}%`;
}

export function saveZoom(z: Zoom): void {
  try {
    localStorage.setItem(KEY, String(z));
  } catch {
    /* storage unavailable: still apply it here */
  }
  applyZoom(z);
}

/** Apply the stored zoom now and follow changes made in another window or pane. */
export function initZoom(): void {
  applyZoom(loadZoom());
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) applyZoom(loadZoom());
  });
}
