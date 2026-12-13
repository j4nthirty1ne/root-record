import { cx } from '../../ui/ui';
import { type KbachProps, usePatternId } from './types';

/**
 * A border strip after the Kbach Phni Tes (ក្បាច់ភ្ញីទេស) flame scroll: a pointed flame with a curling tendril,
 * mirrored around a small bud and repeated, between two fine rules. One tile is 32 × 16 units, scaled to the height.
 */
export function KbachBand({ className, size = 12, opacity = 1 }: KbachProps & { size?: 8 | 12 | 16 }) {
  const id = usePatternId('kbach-band');
  const k = size / 16;
  return (
    <svg width="100%" height={size} className={cx('block', className)} style={{ opacity }} aria-hidden="true" focusable="false">
      <defs>
        <pattern id={id} width={32 * k} height={size} patternUnits="userSpaceOnUse">
          <g transform={`scale(${k})`} fill="currentColor" stroke="currentColor" strokeLinecap="round">
            {size > 8 && (
              <>
                <rect x="0" y="0.5" width="32" height="0.8" stroke="none" />
                <rect x="0" y="14.7" width="32" height="0.8" stroke="none" />
              </>
            )}
            {/* The flame pair, leaning towards each other. */}
            <path stroke="none" d="M3 13.2C3 9 6.8 5.6 12.6 3.4C11 6.6 11.2 10 8.4 13.2Z" />
            <path stroke="none" d="M29 13.2C29 9 25.2 5.6 19.4 3.4C21 6.6 20.8 10 23.6 13.2Z" />
            {/* Their tendrils, curling back under the tips. */}
            <path fill="none" strokeWidth="1" d="M8.4 13.2C12 13.2 14.6 11.4 14.6 8.6C14.6 6.9 13.2 6.3 12.3 7.1" />
            <path fill="none" strokeWidth="1" d="M23.6 13.2C20 13.2 17.4 11.4 17.4 8.6C17.4 6.9 18.8 6.3 19.7 7.1" />
            {/* The bud between them, and the dot shared with the next tile. */}
            <path stroke="none" d="M16 3.8C17.1 5.6 17.3 7.2 16 9.4C14.7 7.2 14.9 5.6 16 3.8Z" />
            <circle stroke="none" cx="0" cy="9.4" r="1.2" />
            <circle stroke="none" cx="32" cy="9.4" r="1.2" />
          </g>
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${id})`} />
    </svg>
  );
}
