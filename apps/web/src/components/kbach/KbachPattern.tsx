import { cx } from '../../ui/ui';
import { type KbachProps, usePatternId } from './types';

/**
 * A full-area watermark: a diamond lattice with a small flame in every diamond. It fills its positioned parent; use it
 * at 4–8 % opacity behind text. `size` is the tile in px (default 36).
 */
export function KbachPattern({ className, size = 36, opacity = 0.06 }: KbachProps) {
  const id = usePatternId('kbach-pattern');
  const k = size / 36;
  const flame = 'M0 -9C3 -5.6 3.6 -2.4 0 2.4C-3.6 -2.4 -3 -5.6 0 -9Z';
  return (
    <svg className={cx('pointer-events-none absolute inset-0 size-full', className)} style={{ opacity }} aria-hidden="true" focusable="false">
      <defs>
        <pattern id={id} width={size} height={size} patternUnits="userSpaceOnUse">
          <g transform={`scale(${k})`}>
            <path d="M0 18L18 0L36 18L18 36Z" fill="none" stroke="currentColor" strokeWidth="0.7" />
            <g fill="currentColor">
              {[
                [18, 18],
                [0, 0],
                [36, 0],
                [0, 36],
                [36, 36],
              ].map(([x, y]) => (
                <g key={`${x}-${y}`} transform={`translate(${x} ${y})`}>
                  <path d={flame} />
                  <circle cx="0" cy="5.4" r="1" />
                </g>
              ))}
            </g>
          </g>
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${id})`} />
    </svg>
  );
}
