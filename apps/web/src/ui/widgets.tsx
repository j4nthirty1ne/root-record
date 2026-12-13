import { Camera, ClipboardPaste, Info, X } from 'lucide-react';
import { Suspense, lazy, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { usePrefs } from '../lib/prefs';
import { usePortalSkin } from './skin';
import { Button, Input, cx } from './ui';

/** A KIDC with its "KIDC (prototype)" label; the NSPI 2017–2026 note is shown below or as a tooltip. */
export function Kidc({ id, note = true, className }: { id: string; note?: boolean; className?: string }) {
  const { t } = useTranslation();
  // Portal: one compact line; the long explanation is a tooltip (ⓘ) instead of being repeated on every card.
  if (usePortalSkin()) {
    return (
      <span className={cx('inline-flex items-center gap-1.5 leading-tight', className)}>
        <span className="text-[0.85em] font-semibold text-ink-600">KIDC</span>
        <span className="font-mono font-bold tracking-wide text-ink-900 tabular-nums">{id}</span>
        <span className="inline-flex cursor-help text-ink-600" title={t('common.kidcNote')}>
          <Info className="size-3.5" aria-hidden />
          <span className="sr-only">{t('common.kidcNote')}</span>
        </span>
      </span>
    );
  }
  return (
    <span className={cx('inline-flex flex-col leading-tight', className)} title={t('common.kidcNote')}>
      <span className="text-[0.7em] font-semibold tracking-wide text-slate-500">{t('common.rootRecordId')}</span>
      <span className="font-mono font-bold">{id}</span>
      {note && <span className="text-[0.65em] font-normal text-slate-500">{t('common.kidcNote')}</span>}
    </span>
  );
}

/** Mobile phone frame (max 390px) for the CamDigiKey app. */
export function PhoneFrame({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-[390px]">
      <div className="overflow-hidden rounded-[2.2rem] border-[10px] border-slate-900 bg-white shadow-2xl">
        <div className="flex justify-center bg-slate-900 pb-1">
          <div className="h-5 w-28 rounded-b-2xl bg-black" />
        </div>
        <div className="max-h-[calc(100vh-140px)] min-h-[640px] overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

/** Gregorian date with optional Khmer numerals and the Khmer lunar date next to it. */
export function KhDate({ date, lunar, className }: { date: string | null | undefined; lunar?: string | null; className?: string }) {
  const { date: fmt, prefs } = usePrefs();
  return (
    <span className={className}>
      {fmt(date)}
      {lunar && prefs.showLunar && <span className="block text-sm font-normal text-slate-500">{lunar}</span>}
    </span>
  );
}

const Scanner = lazy(() => import('@yudiel/react-qr-scanner').then((m) => ({ default: m.Scanner })));

/**
 * QR input: paste is the default (projector laptops often have poor cameras); camera on demand.
 */
export function QrInput({
  onCode,
  placeholder,
  buttonLabel,
  loading,
  initial = '',
}: {
  onCode: (text: string) => void;
  placeholder?: string;
  buttonLabel: string;
  loading?: boolean;
  initial?: string;
}) {
  const { t } = useTranslation();
  const [camera, setCamera] = useState(false);
  const [text, setText] = useState(initial);
  const [camError, setCamError] = useState(false);
  return (
    <div className="space-y-2">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) onCode(text.trim());
        }}
      >
        <div className="relative flex-1">
          <ClipboardPaste className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
          <Input value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder ?? t('qr.pastePlaceholder')} className="pl-9 font-mono" aria-label={t('qr.paste')} />
        </div>
        <Button type="submit" loading={loading} disabled={!text.trim()}>
          {buttonLabel}
        </Button>
        <Button type="button" variant="secondary" onClick={() => setCamera((c) => !c)} title={t('qr.camera')} aria-label={t('qr.camera')}>
          {camera ? <X className="size-4" /> : <Camera className="size-4" />}
        </Button>
      </form>
      {camera && (
        <div className={cx('overflow-hidden rounded-xl border border-slate-300 bg-black', camError && 'p-4 text-center text-sm text-amber-200')}>
          {camError ? (
            t('qr.cameraError')
          ) : (
            <Suspense fallback={<div className="p-6 text-center text-slate-300">{t('common.loading')}</div>}>
              <div className="mx-auto max-w-xs">
                <Scanner
                  onScan={(codes) => {
                    const v = codes[0]?.rawValue;
                    if (v) {
                      setText(v);
                      setCamera(false);
                      onCode(v);
                    }
                  }}
                  onError={() => setCamError(true)}
                  constraints={{ facingMode: 'environment' }}
                />
              </div>
            </Suspense>
          )}
        </div>
      )}
    </div>
  );
}
