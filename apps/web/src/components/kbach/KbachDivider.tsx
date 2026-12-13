import { cx } from '../../ui/ui';
import type { KbachProps } from './types';

/**
 * A short centred divider: a lotus bud (ផ្កាឈូក) in the middle, a scroll curl on each side and a line tapering to a
 * dot. `size` is the width; the height follows (160 × 20 units).
 */
export function KbachDivider({ className, size = 160, opacity = 1 }: KbachProps) {
  return (
    <svg viewBox="0 0 160 20" width={size} height={(size * 20) / 160} className={cx('block', className)} style={{ opacity }} aria-hidden="true" focusable="false">
      <g fill="currentColor">
        <path d="M64 10C48 8.7 28 9.1 7 10C28 10.9 48 11.3 64 10Z" />
        <path d="M96 10C112 8.7 132 9.1 153 10C132 10.9 112 11.3 96 10Z" />
        <circle cx="4.5" cy="10" r="1.4" />
        <circle cx="155.5" cy="10" r="1.4" />
        {/* The lotus bud (the KbachLotus drawing at 20 units). */}
        <g transform="translate(70 0) scale(0.8333)">
          <path fillRule="evenodd" d="M12 1.8C14.9 5.4 15.7 9.4 12 15C8.3 9.4 9.1 5.4 12 1.8ZM12 5.4C13.3 7.5 13.6 9.6 12 12.2C10.4 9.6 10.7 7.5 12 5.4Z" />
          <path d="M10.9 16C7 15.2 4.3 12.2 3.2 7.9C6.7 8.7 9.6 11.3 10.9 16Z" />
          <path d="M13.1 16C17 15.2 19.7 12.2 20.8 7.9C17.3 8.7 14.4 11.3 13.1 16Z" />
          <path d="M5 16.8C7.6 20 16.4 20 19 16.8C16.4 18.1 7.6 18.1 5 16.8Z" />
        </g>
      </g>
      <g fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round">
        <path d="M68 11.5C64.6 6.4 58.8 6 58.2 8.9C57.8 10.8 59.9 11.8 61.2 10.5" />
        <path d="M92 11.5C95.4 6.4 101.2 6 101.8 8.9C102.2 10.8 100.1 11.8 98.8 10.5" />
      </g>
    </svg>
  );
}
