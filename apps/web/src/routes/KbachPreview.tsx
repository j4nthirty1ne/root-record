import type { ReactNode } from 'react';
import { KbachBand, KbachCorner, KbachDivider, KbachLotus, KbachPattern } from '../components/kbach';

/** Dev page: every Kbach ornament at several sizes, on cream and on maroon, to check the drawings. */
function Row({ title, children, dark }: { title: string; children: ReactNode; dark?: boolean }) {
  return (
    <section className={dark ? 'rounded-[20px] bg-gradient-to-br from-maroon-900 to-maroon-700 p-6 text-white' : 'rounded-[20px] border border-gold-50 bg-white p-6 shadow-sm'}>
      <h2 className={`mb-4 font-portal text-xl font-bold ${dark ? 'text-white' : 'text-ink-900'}`}>{title}</h2>
      {children}
    </section>
  );
}

export default function KbachPreview() {
  return (
    <div className="min-h-screen bg-paper px-6 py-8 font-portal text-ink-900">
      <div className="mx-auto max-w-5xl space-y-6">
        <header>
          <h1 className="font-moul text-3xl text-maroon-900" lang="km">
            ក្បាច់ខ្មែរ
          </h1>
          <p className="text-ink-600">Kbach Khmer ornaments for the citizen portal · original drawings · currentColor</p>
        </header>

        <Row title="KbachBand · 8 / 12 / 16 px">
          <div className="space-y-4 text-gold-500">
            {([8, 12, 16] as const).map((h) => (
              <div key={h}>
                <div className="mb-1 text-sm text-ink-600">{h}px</div>
                <KbachBand size={h} />
              </div>
            ))}
          </div>
        </Row>
        <Row title="KbachBand on the maroon header (gold-500, 60 %)" dark>
          <div className="space-y-4 text-gold-500">
            {([8, 12, 16] as const).map((h) => (
              <KbachBand key={h} size={h} opacity={0.6} />
            ))}
          </div>
        </Row>

        <Row title="KbachCorner · tl / tr / bl / br · 32 / 48 / 72 px">
          <div className="space-y-4 text-gold-500">
            {[32, 48, 72].map((s) => (
              <div key={s} className="flex items-end gap-6">
                {(['tl', 'tr', 'bl', 'br'] as const).map((c) => (
                  <div key={c} className="text-center">
                    <KbachCorner corner={c} size={s} />
                    <div className="text-xs text-ink-600">{c}</div>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </Row>

        <Row title="KbachDivider · 120 / 160 / 240 px">
          <div className="space-y-4 text-gold-500">
            {[120, 160, 240].map((w) => (
              <KbachDivider key={w} size={w} className="mx-auto" />
            ))}
          </div>
        </Row>

        <Row title="KbachLotus · 12 / 16 / 24 / 32 / 48 px">
          <div className="flex items-end gap-6 text-gold-500">
            {[12, 16, 24, 32, 48].map((s) => (
              <KbachLotus key={s} size={s} />
            ))}
            <span className="flex items-center gap-2 text-maroon-700">
              <KbachLotus size={24} /> maroon
            </span>
          </div>
        </Row>

        <div className="grid gap-6 md:grid-cols-2">
          <Row title="KbachPattern · 6 % (as used)">
            <div className="relative h-40 overflow-hidden rounded-xl bg-paper text-gold-500">
              <KbachPattern opacity={0.06} />
            </div>
          </Row>
          <Row title="KbachPattern · 30 % (to see the drawing)">
            <div className="relative h-40 overflow-hidden rounded-xl bg-paper text-gold-500">
              <KbachPattern opacity={0.3} />
            </div>
          </Row>
        </div>

        <Row title="Composed: the hero card" dark>
          <div className="relative overflow-hidden rounded-[20px] p-8 text-gold-300">
            <KbachPattern className="text-gold-500" opacity={0.08} />
            <KbachCorner corner="tr" size={64} className="absolute right-2 top-2" />
            <KbachCorner corner="bl" size={64} className="absolute bottom-2 left-2" />
            <div className="relative text-center text-white">
              <div className="font-moul text-2xl" lang="km">
                សេវាសាធារណៈ នៅលើដៃអ្នក
              </div>
              <KbachDivider size={180} className="mx-auto mt-3 text-gold-300" />
              <ul className="mx-auto mt-4 max-w-sm space-y-2 text-left">
                {['ស្នើសុំសំបុត្រកំណើត', 'ចុះឈ្មោះចូលរៀន', 'អត្តសញ្ញាណប័ណ្ណ'].map((x) => (
                  <li key={x} className="flex items-center gap-2" lang="km">
                    <KbachLotus size={18} className="text-gold-300" /> {x}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </Row>
      </div>
    </div>
  );
}
