import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Printer } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams, useSearchParams } from 'react-router';
import { call, inst, type I } from '../api/client';
import { explain } from '../lib/errors';
import { fullNameEn, fullNameKh, placeText } from '../lib/fields';
import { usePrefs } from '../lib/prefs';
import { Shell } from '../ui/Shell';
import { KbachBand, KbachPattern } from '../components/kbach';
import { Button, Notice, Spinner } from '../ui/ui';

type Parent = I['ParentRecordDto'];

const nationality = (code: string | null | undefined) => (code === 'KHM' ? 'ខ្មែរ / Cambodian' : (code ?? '—'));
const gender = (g: string) => (g === 'F' ? 'ស្រី / Female' : 'ប្រុស / Male');

/** "ខ្មែរ / English" label in the left column of the form. */
function Label({ kh, en }: { kh: string; en: string }) {
  return (
    <>
      <span>{kh}</span>
      <span className="block text-[7.5pt] leading-tight text-slate-500">{en}</span>
    </>
  );
}

/** One row of the child section: label | value (the official form fills a dotted line). */
function Row({ kh, en, children }: { kh: string; en: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[46mm_1fr] items-baseline gap-x-3 border-b border-dotted border-slate-400 py-1">
      <div className="text-slate-700">
        <Label kh={kh} en={en} />
      </div>
      <div className="font-semibold">{children}</div>
    </div>
  );
}

/**
 * Copy of a birth certificate (សេចក្តីចម្លងសំបុត្រកំណើត), following the layout of the official form:
 * administrative header, register book, certificate number + date, child (Khmer and Latin names on
 * separate rows; date of birth as a Khmer solar date, no lunar date), father | mother in two columns,
 * residence at birth, "done at … on …", the commune/sangkat chief (title from the commune type) and
 * signature. Prototype: no emblem, seal or motto; watermarked; KIDC and QR added.
 */
export default function Certificate({ from = 'commune' }: { from?: 'commune' | 'portal' }) {
  const { t } = useTranslation();
  const { rootRecordId = '' } = useParams();
  const [params] = useSearchParams();
  const as = params.get('as');
  const back = from === 'portal' ? { to: as ? `/portal?as=${encodeURIComponent(as)}` : '/portal', label: t('portal.back') } : { to: '/commune?tab=records', label: t('commune.records') };
  const { date } = usePrefs();
  const q = useQuery({
    queryKey: ['live', 'certificate', rootRecordId],
    queryFn: () => call(inst.GET('/moi/clerk/records/{rootRecordId}/certificate', { params: { path: { rootRecordId } } })),
  });
  const verifyUrl = q.data ? `${window.location.origin}/verify?code=${encodeURIComponent(q.data.qrToken)}` : '';
  const r = q.data?.record;
  const c = q.data?.issuingCommune;
  const parentRows: Array<{ kh: string; en: string; value: (p: Parent) => ReactNode }> = [
    { kh: 'នាមត្រកូល និងនាមខ្លួន', en: 'Name (Khmer)', value: (p) => <span className="text-[12pt]">{fullNameKh(p)}</span> },
    { kh: 'ជាអក្សរឡាតាំង', en: 'Name (Latin)', value: (p) => <span className="tracking-wide">{fullNameEn(p)}</span> },
    { kh: 'សញ្ជាតិ', en: 'Nationality', value: (p) => nationality(p.nationality) },
    { kh: 'ថ្ងៃខែឆ្នាំកំណើត', en: 'Date of birth', value: (p) => date(p.dob) },
    { kh: 'ទីកន្លែងកំណើត', en: 'Place of birth', value: (p) => <span className="font-normal">{placeText(p.placeOfBirth, true) || '—'}</span> },
  ];

  return (
    <Shell inst={from} title={t('commune.certificateTitle')}>
      <div className="no-print mb-4 flex items-center justify-between">
        <Link to={back.to} className="inline-flex items-center gap-1 font-semibold text-accent">
          <ArrowLeft className="size-4" /> {back.label}
        </Link>
        <Button icon={<Printer className="size-4" />} onClick={() => window.print()} disabled={!q.data}>
          {t('common.print')}
        </Button>
      </div>
      {q.isLoading && <Spinner />}
      {q.isError && <Notice tone="error" title={explain(q.error)} />}
      {q.data && r && c && (
        <article
          className="relative mx-auto overflow-hidden border-[3px] border-double border-indigo-900 bg-white px-[10mm] py-[8mm] text-slate-900 shadow-xl print:shadow-none"
          style={{ width: '190mm', minHeight: '277mm', fontSize: '10.5pt', lineHeight: 1.6 }}
          lang="km"
          data-testid="certificate"
        >
          {/* Portal: a gold Kbach frame inside the edge and a faint lattice behind the text, like a security document. */}
          {from === 'portal' && (
            <>
              <KbachPattern className="text-gold-500" opacity={0.05} size={28} />
              <div aria-hidden className="pointer-events-none absolute inset-[4mm] border border-gold-500/60" />
              <div aria-hidden className="pointer-events-none absolute inset-x-[6mm] top-[1.2mm] text-gold-500">
                <KbachBand size={12} />
              </div>
              <div aria-hidden className="pointer-events-none absolute inset-x-[6mm] bottom-[1.2mm] text-gold-500">
                <KbachBand size={12} />
              </div>
            </>
          )}
          {/* Watermark */}
          <div className="pointer-events-none absolute inset-0 grid place-items-center">
            <div className="-rotate-[32deg] select-none whitespace-nowrap text-center font-display font-bold text-indigo-900/[0.07]">
              <div className="text-[46pt] tracking-widest">PROTOTYPE</div>
              <div className="text-[16pt]">Prototype — not an official document</div>
            </div>
          </div>

          {/* Administrative header (no emblem or motto) */}
          <header className="relative flex items-start justify-between gap-4 text-[10pt]">
            <div className="leading-snug">
              <div>
                ខេត្ត/រាជធានី <b>{c.provinceKh}</b>
              </div>
              <div>
                ស្រុក/ខណ្ឌ <b>{c.districtKh}</b>
              </div>
              <div>
                ឃុំ/សង្កាត់ <b>{c.nameKh}</b>
              </div>
              <div className="mt-1 text-[7.5pt] text-slate-500">
                {c.provinceEn} · {c.districtEn} · {c.nameEn}
              </div>
            </div>
            <div className="rounded border border-indigo-900/40 px-3 py-1 text-right leading-tight">
              <div className="text-[7.5pt] text-slate-500">KIDC (គំរូសាកល្បង / prototype)</div>
              <div className="font-mono text-[12pt] font-bold tracking-wider">{r.kidc}</div>
              <div className="text-[6.5pt] text-slate-500">Khmer Identification Code · NSPI 2017–2026</div>
            </div>
          </header>

          <h1 className="relative mt-4 text-center font-display text-[18pt] font-bold text-indigo-900">សេចក្តីចម្លងសំបុត្រកំណើត</h1>
          <div className="relative text-center text-[9pt] uppercase tracking-[0.2em] text-slate-600">Copy of birth certificate — prototype</div>

          {/* Register book, certificate number and date */}
          <section className="relative mt-4 grid grid-cols-2 gap-x-6 text-[10pt]">
            <div>
              សៀវភៅលេខ <b className="font-mono">{r.registerBookNo}</b>
              <span className="block text-[7.5pt] text-slate-500">Register book no.</span>
            </div>
            <div className="text-right">
              សំបុត្រកំណើតលេខ <b className="font-mono">{r.certificateNo}</b> ចុះថ្ងៃទី <b>{date(r.registeredAt)}</b>
              <span className="block text-[7.5pt] text-slate-500">Certificate no. · dated</span>
            </div>
          </section>

          {/* Child */}
          <section className="relative mt-4">
            <h2 className="mb-1 border-b-2 border-indigo-900/60 font-bold text-indigo-900">
              កុមារ <span className="text-[8pt] font-normal text-slate-500">/ Child</span>
            </h2>
            <Row kh="នាមត្រកូល និងនាមខ្លួន" en="Family name and given name">
              <span className="text-[14pt]">{fullNameKh(r)}</span>
            </Row>
            <Row kh="ជាអក្សរឡាតាំង" en="In Latin letters">
              <span className="tracking-wide">{fullNameEn(r)}</span>
            </Row>
            <Row kh="ភេទ" en="Gender">
              {gender(r.gender)}
            </Row>
            <Row kh="សញ្ជាតិ" en="Nationality">
              {nationality(r.nationality)}
            </Row>
            {/* Solar date in Khmer with Khmer numerals; the lunar date stays in the record but is not printed. */}
            <Row kh="ថ្ងៃខែឆ្នាំកំណើត" en="Date of birth">
              <span data-testid="certificate-dob">{q.data.dobKh}</span>
            </Row>
            {/* Place of birth = the parents' permanent residence at the time of birth (MoI handbook). */}
            <Row kh="ទីកន្លែងកំណើត" en="Place of birth">
              <span className="font-normal">{placeText(r.placeOfBirth, true)}</span>
            </Row>
          </section>

          {/* Parents: father | mother */}
          <section className="relative mt-4">
            <h2 className="mb-1 border-b-2 border-indigo-900/60 font-bold text-indigo-900">
              ឪពុកម្តាយ <span className="text-[8pt] font-normal text-slate-500">/ Parents</span>
            </h2>
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="text-[10pt]">
                  <th className="w-[38mm]" />
                  <th className="border-b border-slate-400 px-2 py-1">
                    ឪពុក <span className="text-[7.5pt] font-normal text-slate-500">/ Father</span>
                  </th>
                  <th className="border-b border-slate-400 px-2 py-1">
                    ម្តាយ <span className="text-[7.5pt] font-normal text-slate-500">/ Mother</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {parentRows.map((row) => (
                  <tr key={row.en} className="align-baseline">
                    <td className="border-b border-dotted border-slate-400 py-1 pr-2 text-slate-700">
                      <Label kh={row.kh} en={row.en} />
                    </td>
                    {[r.father, r.mother].map((p, i) => (
                      <td key={i} className="border-b border-dotted border-slate-400 px-2 py-1 font-semibold">
                        {p ? row.value(p) : <span className="font-normal text-slate-400">—</span>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          {/* Residence at birth */}
          <section className="relative mt-4">
            <Row kh="ទីលំនៅពេលកើត" en="Residence at birth">
              <span className="font-normal">{placeText(r.residenceAtBirth)}</span>
            </Row>
          </section>

          {/* Done at … on …, registrar, signature; QR on the left */}
          <footer className="relative mt-6 flex items-end justify-between gap-6">
            <div className="text-center">
              <QRCodeSVG value={verifyUrl} size={104} level="M" />
              <div className="mt-1 text-[7.5pt] text-slate-600">ស្កេនដើម្បីផ្ទៀងផ្ទាត់ (prototype verify page)</div>
              <div className="text-[7pt] text-slate-500">v{q.data.version}</div>
            </div>
            <div className="w-[80mm] text-center text-[10pt]">
              <div>
                ធ្វើនៅ <b>{r.issuedAtPlace}</b> ថ្ងៃទី <b>{date(r.registeredAt)}</b>
              </div>
              <div className="text-[7.5pt] text-slate-500">Done at · on</div>
              {/* ឃុំ → មេឃុំ, សង្កាត់ → ចៅសង្កាត់ (+ ស្តីទី when acting), from the issuing commune's type */}
              <div className="mt-2 font-semibold" data-testid="certificate-signer-title">
                {q.data.registrar.titleKh}
              </div>
              <div className="text-[7.5pt] text-slate-500">{q.data.registrar.titleEn}</div>
              <div className="mx-auto mt-2 grid h-[20mm] w-[60mm] place-items-center rounded border border-dashed border-slate-400 text-[7.5pt] text-slate-400">
                ហត្ថលេខា / Signature (placeholder)
              </div>
              <div className="mt-1 font-bold">{q.data.registrar.name || '…………………………'}</div>
            </div>
          </footer>
          <div className="relative mt-4 border-t border-indigo-900/30 pt-2 text-center text-[7.5pt] text-slate-500">
            Prototype — not an official document · គំរូសាកល្បង — មិនមែនជាឯកសារផ្លូវការ
          </div>
        </article>
      )}
      {q.data && (
        <div className="no-print mx-auto mt-3 max-w-[190mm] break-all font-mono text-xs text-slate-500">
          <Link to={`/verify?code=${encodeURIComponent(q.data.qrToken)}`} className="text-accent underline">
            /verify?code=…
          </Link>
        </div>
      )}
    </Shell>
  );
}
