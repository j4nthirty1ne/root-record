import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { en } from './en';
import { km } from './km';

export type Lang = 'km' | 'en';

export function initialLang(): Lang {
  const q = new URLSearchParams(window.location.search).get('lang');
  if (q === 'km' || q === 'en') return q;
  try {
    const stored = JSON.parse(localStorage.getItem('rr:prefs') ?? '{}') as { lang?: Lang };
    if (stored.lang === 'km' || stored.lang === 'en') return stored.lang;
  } catch {
    /* storage unavailable */
  }
  return 'km';
}

void i18n.use(initReactI18next).init({
  resources: { km: { translation: km }, en: { translation: en } },
  lng: initialLang(),
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
  returnNull: false,
});

export default i18n;
