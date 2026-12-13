import { cx } from '../../ui/ui';
import type { KbachProps } from './types';

const TURN = { tl: '', tr: '-scale-x-100', bl: '-scale-y-100', br: 'rotate-180' } as const;

/**
 * A corner flourish (Kbach Phni): a hollow leaf on the diagonal and two tendrils along the edges, each with a small
 * leaf and a curl. Drawn for the top-left corner; `corner` turns it.
 */
export function KbachCorner({ className, size = 48, opacity = 1, corner = 'tl' }: KbachProps & { corner?: keyof typeof TURN }) {
  return (
    <svg viewBox="0 0 48 48" width={size} height={size} className={cx(TURN[corner], className)} style={{ opacity }} aria-hidden="true" focusable="false">
      <g fill="currentColor">
        <path fillRule="evenodd" d="M3 3C12.5 4.6 19.6 10.2 21 21C10.2 19.6 4.6 12.5 3 3ZM6.6 6.6C12.2 8.2 16.4 11.8 17.6 17.6C11.8 16.4 8.2 12.2 6.6 6.6Z" />
        <path d="M24 4.6C27 6.2 28.8 9.2 28.3 12.6C25.4 11 23.8 8.2 24 4.6Z" />
        <path d="M4.6 24C6.2 27 9.2 28.8 12.6 28.3C11 25.4 8.2 23.8 4.6 24Z" />
        <circle cx="2.4" cy="2.4" r="1.6" />
      </g>
      <g fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
        <path d="M7 2.6C19 2.6 30.5 4.2 38.5 8.2C42.6 10.3 43.4 14.3 40.4 15.4C37.9 16.3 36.3 13.8 38.3 12.2" />
        <path d="M2.6 7C2.6 19 4.2 30.5 8.2 38.5C10.3 42.6 14.3 43.4 15.4 40.4C16.3 37.9 13.8 36.3 12.2 38.3" />
      </g>
    </svg>
  );
}
