import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import i18n, { initialLang, type Lang } from '../i18n';
import { formatDate, formatTime, num, type FormatPrefs } from './format';

export interface Prefs {
  lang: Lang;
  khmerNumerals: boolean;
  showLunar: boolean;
}

const KEY = 'rr:prefs';

function load(): Prefs {
  const lang = initialLang();
  let stored: Partial<Prefs> = {};
  try {
    stored = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Prefs>;
  } catch {
    /* storage unavailable */
  }
  return { lang, khmerNumerals: stored.khmerNumerals ?? lang === 'km', showLunar: stored.showLunar ?? true };
}

interface Ctx {
  prefs: Prefs;
  set: (p: Partial<Prefs>) => void;
  date: (v: string | null | undefined) => string;
  time: (v: string | null | undefined) => string;
  n: (v: string | number) => string;
}

const PrefsContext = createContext<Ctx | null>(null);

export function PrefsProvider({ children }: { children: ReactNode }) {
  const [prefs, setPrefs] = useState<Prefs>(load);

  useEffect(() => {
    void i18n.changeLanguage(prefs.lang);
    document.documentElement.lang = prefs.lang;
  }, [prefs.lang]);

  // Keep iframes in the presenter's split view in sync (storage events fire in other same-origin windows).
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === KEY && e.newValue) {
        try {
          setPrefs((cur) => ({ ...cur, ...(JSON.parse(e.newValue!) as Partial<Prefs>) }));
        } catch {
          /* ignore */
        }
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const set = useCallback((p: Partial<Prefs>) => {
    setPrefs((cur) => {
      const next = { ...cur, ...p };
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        /* storage unavailable */
      }
      return next;
    });
  }, []);

  const value = useMemo<Ctx>(() => {
    const f: FormatPrefs = { lang: prefs.lang, khmerNumerals: prefs.khmerNumerals };
    return { prefs, set, date: (v) => formatDate(v, f), time: (v) => formatTime(v, f), n: (v) => num(v, f) };
  }, [prefs, set]);

  return <PrefsContext.Provider value={value}>{children}</PrefsContext.Provider>;
}

export function usePrefs(): Ctx {
  const c = useContext(PrefsContext);
  if (!c) throw new Error('PrefsProvider missing');
  return c;
}
