/**
 * A small picture of a birth certificate (decorative), drawn like the copy itself: white paper in a double indigo
 * border with a title and a few lines of "text". No ornament on documents.
 */
export function CertificateThumb() {
  return (
    <div aria-hidden className="relative aspect-[1/1.414] w-20 shrink-0 self-start overflow-hidden rounded-sm border-[3px] border-double border-indigo-900/60 bg-white shadow-sm">
      <div className="flex h-full flex-col items-center gap-1 px-2 pt-3">
        <span className="block h-1 w-11 rounded-full bg-indigo-900/70" />
        <span className="mb-1 block h-0.5 w-8 rounded-full bg-stone-300" />
        {[48, 40, 48, 32, 44].map((w, i) => (
          <span key={i} className="block h-0.5 rounded-full bg-stone-300" style={{ width: w }} />
        ))}
      </div>
    </div>
  );
}
