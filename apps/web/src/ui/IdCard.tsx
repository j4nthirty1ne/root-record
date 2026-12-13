import { UserRound } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { I } from '../api/client';
import { KbachBand, KbachPattern } from '../components/kbach';
import { usePrefs } from '../lib/prefs';
import { usePortalSkin } from './skin';
import { cx } from './ui';

type Card = I['NationalIdCardDto'];

/** dd.mm.yyyy, as printed on the card. */
const cardDate = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
const words = (...parts: (string | null | undefined)[]) => parts.filter((p) => p && p.trim()).join(' ');

/** A printed field: Khmer label (with a small English gloss in the English UI) and its value. */
function Row({ kh, en, gloss, children, testId }: { kh: string; en: string; gloss: boolean; children: ReactNode; testId?: string }) {
  return (
    <div className="flex gap-[1cqw]" data-testid={testId}>
      <dt className="shrink-0 font-semibold">
        {kh}
        {gloss && <span className="ml-[0.6cqw] text-[2.05cqw] font-normal text-slate-500">{en}</span>}:
      </dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

/**
 * Preview of a national ID card (អត្តសញ្ញាណប័ណ្ណ): number, photo, the printed fields in Khmer and the three
 * machine-readable lines, laid out like the card. Sized in container units so it scales from a phone to a desk
 * screen. Marked as a specimen: photo, fingerprints and signature are not modelled, and it is not a valid card.
 */
export function NationalIdCard({ card, className }: { card: Card; className?: string }) {
  const { t } = useTranslation();
  const { prefs, n } = usePrefs();
  const portal = usePortalSkin();
  const g = prefs.lang === 'en';

  return (
    <div className={cx('@container w-full', className)}>
      <figure
        data-testid="id-card"
        aria-label={t('idCard.aria', { nid: card.nid })}
        className="relative flex aspect-[85.6/54] min-h-fit w-full flex-col overflow-hidden rounded-[3.2cqw] border border-emerald-900/20 bg-[linear-gradient(135deg,#eef3ec_0%,#e3ece2_45%,#f1f1e6_100%)] text-slate-900 shadow-md"
      >
        {/* Guilloche-like background and the specimen mark. */}
        <div aria-hidden className="pointer-events-none absolute inset-0 opacity-70 [background:repeating-radial-gradient(circle_at_78%_42%,transparent_0,transparent_1.2cqw,rgb(6_95_70/0.05)_1.3cqw,transparent_1.45cqw)]" />
        <div aria-hidden className="pointer-events-none absolute inset-0 grid place-items-center">
          <span className="-rotate-[16deg] whitespace-nowrap text-[9cqw] font-black tracking-[0.2em] text-red-700/10">គំរូ · SPECIMEN</span>
        </div>
        {/* Portal: a gold Kbach frame inside the edge and a faint lattice behind the text, like a security document. */}
        {portal && (
          <>
            <KbachPattern className="text-gold-500" opacity={0.08} size={20} />
            <div aria-hidden className="pointer-events-none absolute inset-[1.2cqw] rounded-[2.4cqw] border border-gold-500/60" />
            <div aria-hidden className="pointer-events-none absolute inset-x-[4cqw] top-[0.15cqw] text-gold-500">
              <KbachBand size={8} opacity={0.85} />
            </div>
          </>
        )}

        <div className="relative flex items-start justify-between gap-[2cqw] px-[3.4cqw] pt-[2.4cqw]">
          <span className="text-[2cqw] font-semibold uppercase tracking-wide text-emerald-900/55">ព្រះរាជាណាចក្រកម្ពុជា · Kingdom of Cambodia</span>
          <span data-testid="id-card-nid" className="font-mono text-[5cqw] font-bold leading-none tracking-wider">
            {card.nid}
          </span>
        </div>

        <div className="relative grid flex-1 grid-cols-[19cqw_1fr] gap-[2.4cqw] px-[3.4cqw] pb-[1.4cqw] pt-[1.2cqw]">
          <div className="flex flex-col items-center gap-[1cqw]">
            <div className="grid aspect-[3/4] w-full place-items-center rounded-[1cqw] bg-slate-300/70 text-slate-500 ring-1 ring-slate-400/40">
              <UserRound className="size-[12cqw]" strokeWidth={1.25} />
            </div>
            <span className="text-[1.8cqw] text-slate-500">{t('idCard.photo')}</span>
          </div>
          <dl className="min-w-0 space-y-[0.45cqw] text-[2.45cqw] leading-snug">
            <Row gloss={g} kh="គោត្តនាមនិងនាម" en="Name">
              <span className="text-[3.2cqw] font-bold leading-tight">{words(card.lastNameKh, card.firstNameKh)}</span>
            </Row>
            <div className="pl-[20cqw] text-[2.4cqw] font-semibold uppercase tracking-wide">{words(card.lastNameEn, card.firstNameEn)}</div>
            <div className="flex flex-wrap gap-x-[2.4cqw]">
              <Row gloss={g} kh="ថ្ងៃខែឆ្នាំកំណើត" en="Born">{n(cardDate(card.dob))}</Row>
              <Row gloss={g} kh="ភេទ" en="Sex">{card.gender === 'F' ? 'ស្រី' : 'ប្រុស'}</Row>
              {card.heightCm !== null && (
                <Row gloss={g} kh="កំពស់" en="Height">
                  {n(card.heightCm)} ស.ម
                </Row>
              )}
            </div>
            <Row gloss={g} kh="ទីកន្លែងកំណើត" en="Place of birth">
              {words(card.placeOfBirth.commune, card.placeOfBirth.district, card.placeOfBirth.province)}
            </Row>
            <Row gloss={g} kh="អាសយដ្ឋាន" en="Address">
              {words(card.address.village, card.address.commune, card.address.district, card.address.province)}
            </Row>
            <Row gloss={g} kh="សុពលភាព" en="Valid" testId="id-card-validity">
              {n(cardDate(card.issuedDate))} ដល់ថ្ងៃ {n(cardDate(card.expiredDate))}
            </Row>
            <Row gloss={g} kh="ភិនភាគ" en="Marks">
              {card.distinguishingMarks || '—'}
            </Row>
          </dl>
        </div>

        <div data-testid="id-card-mrz" className="relative mt-auto bg-white/50 px-[3.4cqw] py-[1.4cqw] font-mono text-[3.7cqw] leading-[1.2] tracking-[0.08em]">
          {card.mrz.map((line) => (
            <div key={line} className="whitespace-pre">
              {line}
            </div>
          ))}
        </div>
      </figure>
      <p className="mt-1 text-center text-xs text-slate-500">{t('idCard.specimen')}</p>
    </div>
  );
}
