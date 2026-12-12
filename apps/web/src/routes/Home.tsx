import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { FEATURES } from '../lib/features';
import { Shell, THEMES, type Institution } from '../ui/Shell';

const SCREENS: { path: string; key: Institution }[] = [
  { path: '/presenter', key: 'presenter' },
  { path: '/exchange', key: 'exchange' },
  { path: '/hospital', key: 'hospital' },
  { path: '/commune', key: 'commune' },
  { path: '/citizen', key: 'citizen' },
  { path: '/portal', key: 'portal' },
  { path: '/school', key: 'school' },
  { path: '/id-office', key: 'idOffice' },
  { path: '/passport', key: 'passport' },
  { path: '/police', key: 'police' },
  { path: '/verify', key: 'verify' },
];

export default function Home() {
  const { t } = useTranslation();
  return (
    <Shell inst="home" title={t('screens.home')}>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {SCREENS.filter((s) => s.key !== 'police' || FEATURES.familyBook).map(({ path, key }) => {
          const Icon = THEMES[key].icon;
          return (
            <Link key={path} to={path} className="group rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md">
              <div className="mb-3 grid size-12 place-items-center rounded-full text-white" style={{ background: THEMES[key].accent }}>
                <Icon className="size-6" />
              </div>
              <div className="font-display text-lg font-bold">{t(`screens.${key}`)}</div>
              <div className="font-mono text-sm text-slate-500">{path}</div>
            </Link>
          );
        })}
      </div>
    </Shell>
  );
}
