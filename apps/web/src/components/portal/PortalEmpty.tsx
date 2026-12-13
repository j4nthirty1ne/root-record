import type { ReactNode } from 'react';
import { cx } from '../../ui/ui';
import { KbachLotus } from '../kbach';

/** The portal's empty state: a small gold lotus with the line below it in muted ink. */
export function PortalEmpty({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cx('flex flex-col items-center gap-2 rounded-2xl border border-dashed border-stone-200 bg-paper/70 px-4 py-6 text-center', className)}>
      <KbachLotus size={32} className="text-gold-300" />
      <p className="text-[15px] leading-relaxed text-ink-600">{children}</p>
    </div>
  );
}
