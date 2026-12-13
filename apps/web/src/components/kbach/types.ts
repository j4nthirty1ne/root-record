import { useId } from 'react';

/** Every ornament: decorative only (aria-hidden), drawn in `currentColor` so the caller picks the colour. */
export interface KbachProps {
  className?: string;
  /** Size in px (height for strips, width and height for single motifs). */
  size?: number;
  opacity?: number;
}

/** A pattern id that is unique on the page and valid inside `url(#…)`. */
export function usePatternId(prefix: string): string {
  return `${prefix}-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
}
