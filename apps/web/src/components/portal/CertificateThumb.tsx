import { KbachBand, KbachLotus, KbachPattern } from '../kbach';

/** A small picture of a birth certificate (decorative): paper with a Kbach frame and a few lines of "text". */
export function CertificateThumb() {
  return (
    <div aria-hidden className="relative aspect-[1/1.414] w-20 shrink-0 self-start overflow-hidden rounded-md border border-gold-300 bg-paper shadow-sm">
      <KbachPattern className="text-gold-500" opacity={0.1} size={16} />
      <div className="absolute inset-x-1 top-1 text-gold-500">
        <KbachBand size={8} />
      </div>
      <div className="absolute inset-x-1 bottom-1 text-gold-500">
        <KbachBand size={8} />
      </div>
      <div className="relative flex h-full flex-col items-center gap-1 px-2.5 pt-4">
        <KbachLotus size={14} className="text-gold-500" />
        <span className="mt-0.5 block h-1 w-10 rounded-full bg-ink-900/60" />
        {[44, 36, 44, 28].map((w, i) => (
          <span key={i} className="block h-0.5 rounded-full bg-stone-300" style={{ width: w }} />
        ))}
      </div>
    </div>
  );
}
