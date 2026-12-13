import type { KbachProps } from './types';

/**
 * A single lotus bud (ផ្កាឈូក): a hollow centre petal, two side petals and the cup. For bullets and empty states.
 * Original drawing; colour from `currentColor`.
 */
export function KbachLotus({ className, size = 16, opacity = 1 }: KbachProps) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} className={className} style={{ opacity }} fill="currentColor" aria-hidden="true" focusable="false">
      <path fillRule="evenodd" d="M12 1.8C14.9 5.4 15.7 9.4 12 15C8.3 9.4 9.1 5.4 12 1.8ZM12 5.4C13.3 7.5 13.6 9.6 12 12.2C10.4 9.6 10.7 7.5 12 5.4Z" />
      <path d="M10.9 16C7 15.2 4.3 12.2 3.2 7.9C6.7 8.7 9.6 11.3 10.9 16Z" />
      <path d="M13.1 16C17 15.2 19.7 12.2 20.8 7.9C17.3 8.7 14.4 11.3 13.1 16Z" />
      <path d="M5 16.8C7.6 20 16.4 20 19 16.8C16.4 18.1 7.6 18.1 5 16.8Z" />
      <path d="M12 19.2L13.3 20.9L12 22.6L10.7 20.9Z" />
    </svg>
  );
}
