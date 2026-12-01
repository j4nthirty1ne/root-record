import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Printer } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { call, inst } from '../api/client';
import { explain } from '../lib/errors';
import { usePrefs } from '../lib/prefs';
import { areaName, useAdminAreas } from '../lib/queries';
import { Shell } from '../ui/Shell';
import { Button, Notice, Spinner } from '../ui/ui';

/** Printable A5 birth certificate (prototype). Generic layout — no national emblem, seal or motto. */
export default function Certificate() {
  const { t } = useTranslation();
  const { rootRecordId = '' } = useParams();
  const { prefs, date } = usePrefs();
  const areas = useAdminAreas();
  const q = useQuery({
    queryKey: ['live', 'certificate', rootRecordId],
    queryFn: () => call(inst.GET('/moi/clerk/records/{rootRecordId}/certificate', { params: { path: { rootRecordId } } })),
  });
  const verifyUrl = q.data ? `${window.location.origin}/verify?code=${encodeURIComponent(q.data.qrToken)}` : '';
  const km = prefs.lang === 'km';

  return (
    <Shell inst="commune" title={t('commune.certificateTitle')}>
      <div className="no-print mb-4 flex items-center justify-between">
        <Link to="/commune?tab=records" className="inline-flex items-center gap-1 font-semibold text-accent">
          <ArrowLeft className="size-4" /> {t('commune.records')}
        </Link>
        <Button icon={<Printer className="size-4" />} onClick={() => window.print()} disabled={!q.data}>
          {t('common.print')}
        </Button>
      </div>
      {q.isLoading && <Spinner />}
      {q.isError && <Notice tone="error" title={explain(q.error)} />}
      {q.data && (
        <article
          className="relative mx-auto overflow-hidden border-[3px] border-double border-indigo-900 bg-white p-[9mm] text-slate-900 shadow-xl print:shadow-none"
          style={{ width: '148mm', minHeight: '210mm', fontSize: '11pt', lineHeight: 1.75 }}
          lang="km"
        >
          <div className="pointer-events-none absolute inset-0 grid place-items-center">
            <div className="-rotate-[30deg] select-none font-display text-[44pt] font-bold tracking-widest text-indigo-900/[0.06]">{t('commune.watermark')} · PROTOTYPE</div>
          </div>
          <header className="relative text-center">
            <div className="font-display text-[11pt] text-slate-600">
              {q.data.issuingCommune.provinceKh} · {q.data.issuingCommune.districtKh} · {q.data.issuingCommune.nameKh}
            </div>
            <h1 className="mt-2 font-display text-[20pt] font-bold text-indigo-900">សំបុត្រកំណើត</h1>
            <div className="text-[10pt] uppercase tracking-[0.2em] text-slate-600">Birth certificate — prototype</div>
            <div className="mt-2 font-mono text-[10pt]">{q.data.record.rootRecordId}</div>
          </header>
          <dl className="relative mt-5 grid grid-cols-[38mm_1fr] gap-x-3 gap-y-1.5">
            <dt className="text-slate-600">ឈ្មោះ / Name</dt>
            <dd className="font-bold">
              <span className="text-[14pt]">{q.data.record.nameKh}</span>
              <div className="font-semibold tracking-wide">{q.data.record.nameLatin}</div>
            </dd>
            <dt className="text-slate-600">ភេទ / Sex</dt>
            <dd>
              {t(`common.sex_${q.data.record.sex}`, { lng: 'km' })} / {t(`common.sex_${q.data.record.sex}`, { lng: 'en' })}
            </dd>
            <dt className="text-slate-600">ថ្ងៃកំណើត / Born</dt>
            <dd>
              <b>{date(q.data.record.dateOfBirth)}</b>
              {prefs.showLunar && <div className="text-[10pt] text-slate-700">{q.data.record.lunarDateOfBirth}</div>}
            </dd>
            <dt className="text-slate-600">ទីកន្លែងកំណើត / Place</dt>
            <dd>
              {areaName(areas.data, q.data.record.placeOfBirth.communeCode, 'km')}, {areaName(areas.data, q.data.record.placeOfBirth.districtCode, 'km')},{' '}
              {areaName(areas.data, q.data.record.placeOfBirth.provinceCode, 'km')}
              <div className="text-[9pt] text-slate-600">{q.data.record.placeOfBirth.label}</div>
            </dd>
            {q.data.record.parents.map((p) => (
              <div key={p.relationship} className="contents">
                <dt className="text-slate-600">{p.relationship === 'MOTHER' ? 'ម្តាយ / Mother' : 'ឪពុក / Father'}</dt>
                <dd>
                  <b>{p.nameKh}</b> · {p.nameLatin}
                </dd>
              </div>
            ))}
            <dt className="text-slate-600">សញ្ជាតិ / Nationality</dt>
            <dd>{q.data.record.nationality === 'KHM' ? 'ខ្មែរ / Cambodian' : q.data.record.nationality}</dd>
          </dl>
          <footer className="relative mt-6 flex items-end justify-between gap-4 border-t border-indigo-900/30 pt-4">
            <div className="text-[10pt]">
              <div className="text-slate-600">{t('commune.issuedBy', { lng: 'km' })} / {t('commune.issuedBy', { lng: 'en' })}</div>
              <div className="font-bold">
                {q.data.issuingCommune.nameKh} ({km ? q.data.issuingCommune.nameEn : q.data.issuingCommune.nameEn})
              </div>
              <div className="mt-1 text-slate-600">{t('commune.issueDate', { lng: 'km' })} / Issue date</div>
              <div className="font-bold">{date(q.data.issueDate)}</div>
              <div className="mt-1 text-[8pt] text-slate-500">v{q.data.version} · Prototype — not an official document</div>
            </div>
            <div className="text-center">
              <QRCodeSVG value={verifyUrl} size={110} level="M" />
              <div className="mt-1 text-[8pt] text-slate-600">{t('commune.scanToVerify')}</div>
            </div>
          </footer>
        </article>
      )}
      {q.data && (
        <div className="no-print mx-auto mt-3 max-w-[148mm] break-all font-mono text-xs text-slate-500">
          <Link to={`/verify?code=${encodeURIComponent(q.data.qrToken)}`} className="text-accent underline">
            /verify?code=…
          </Link>
        </div>
      )}
    </Shell>
  );
}
