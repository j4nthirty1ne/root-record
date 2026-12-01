import { toast } from 'sonner';
import { isApiError } from '../api/client';
import i18n from '../i18n';

/** Plain-language explanation of any error (backend error codes are translated). */
export function explain(err: unknown): string {
  if (isApiError(err)) {
    const key = `errors.${err.code}`;
    return i18n.exists(key) ? i18n.t(key) : i18n.t('errors.generic', { message: err.message });
  }
  return i18n.t('errors.generic', { message: err instanceof Error ? err.message : String(err) });
}

/** Rejections are part of the demo: show them as toasts in plain words, with the rule code. */
export function toastError(err: unknown, context?: string): void {
  const code = isApiError(err) ? err.code : undefined;
  toast.error(explain(err), {
    id: code ?? undefined, // the same rejection twice shows once
    description: [context, code].filter(Boolean).join(' · ') || undefined,
    duration: 7000,
  });
}

export const errorCode = (err: unknown): string | null => (isApiError(err) ? err.code : null);
