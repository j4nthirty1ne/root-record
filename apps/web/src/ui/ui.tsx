import { AlertTriangle, CheckCircle2, Info, Loader2, Lock, XCircle } from 'lucide-react';
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react';
import { useTranslation } from 'react-i18next';
import { usePortalSkin } from './skin';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'success';
const VARIANT: Record<Variant, string> = {
  primary: 'bg-accent text-accent-ink hover:brightness-110 shadow-sm',
  secondary: 'bg-white text-slate-800 border border-slate-300 hover:bg-slate-50',
  danger: 'bg-red-600 text-white hover:bg-red-700',
  success: 'bg-emerald-600 text-white hover:bg-emerald-700',
  ghost: 'text-slate-700 hover:bg-slate-100',
};

export function Button({
  variant = 'primary',
  loading,
  className,
  children,
  icon,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; loading?: boolean; icon?: ReactNode }) {
  const portal = usePortalSkin();
  return (
    <button
      {...rest}
      disabled={rest.disabled || loading}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 short:py-1.5 font-semibold transition disabled:cursor-not-allowed disabled:opacity-50',
        VARIANT[variant],
        // Portal: a 150 ms lift on hover, a gold focus ring, and a neutral disabled state (stone, never a faded pink).
        portal &&
          'rounded-xl duration-150 hover:-translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-500 motion-reduce:hover:translate-y-0 disabled:hover:translate-y-0',
        portal && rest.disabled && !loading && '!border-stone-200 !bg-stone-200 !text-stone-500 !opacity-100 !shadow-none',
        className,
      )}
    >
      {loading ? <Loader2 className="size-4 animate-spin" /> : icon}
      {children}
    </button>
  );
}

export function Card({ children, className, title, actions }: { children: ReactNode; className?: string; title?: ReactNode; actions?: ReactNode }) {
  const portal = usePortalSkin();
  return (
    <section
      className={cx(
        portal
          ? 'rr-rise rounded-[20px] border border-stone-200/80 bg-white p-6 shadow-[0_1px_2px_rgb(28_27_31/0.04),0_12px_32px_-16px_rgb(91_15_26/0.18)] lg:p-8'
          : 'rounded-xl border border-slate-200 bg-white p-4 shadow-sm short:p-3',
        className,
      )}
    >
      {(title || actions) && (
        <header className={cx('flex items-center justify-between gap-2', portal ? 'mb-5' : 'mb-3 short:mb-2')}>
          {title && <h2 className={portal ? 'text-xl font-bold text-ink-900' : 'text-lg font-bold text-slate-900'}>{title}</h2>}
          {actions}
        </header>
      )}
      {children}
    </section>
  );
}

export function Spinner({ label }: { label?: string }) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-2 text-slate-500">
      <Loader2 className="size-5 animate-spin" />
      <span>{label ?? t('common.loading')}</span>
    </div>
  );
}

export function Empty({ children }: { children?: ReactNode }) {
  const { t } = useTranslation();
  return <div className="rounded-lg border border-dashed border-slate-300 p-6 text-center text-slate-500">{children ?? t('common.empty')}</div>;
}

const TONE: Record<string, string> = {
  green: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  red: 'bg-red-100 text-red-800 border-red-200',
  amber: 'bg-amber-100 text-amber-900 border-amber-200',
  blue: 'bg-sky-100 text-sky-800 border-sky-200',
  slate: 'bg-slate-100 text-slate-700 border-slate-200',
  accent: 'bg-accent-soft text-accent border-accent/30',
};

export function Badge({ tone = 'slate', children, className }: { tone?: keyof typeof TONE; children: ReactNode; className?: string }) {
  return <span className={cx('inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-sm font-semibold', TONE[tone], className)}>{children}</span>;
}

const STATUS_TONE: Record<string, keyof typeof TONE> = {
  OK: 'green',
  CONFIRMED: 'green',
  REGISTERED: 'green',
  READY: 'green',
  DONE: 'green',
  APPROVED: 'green',
  DELIVERED: 'green',
  ACTIVE: 'green',
  AWAITING_BIOMETRICS: 'amber',
  ISSUED: 'green',
  DRAFT: 'slate',
  NEEDS_VERIFICATION: 'amber',
  AWAITING_PARENT: 'amber',
  REQUESTED: 'amber',
  PENDING: 'amber',
  RECORDED: 'blue',
  CLAIMED: 'blue',
  DRAFT_UNSUBMITTED: 'slate',
  SUBMITTED: 'blue',
  AWAITING_RECONFIRMATION: 'amber',
  ACCEPTED: 'blue',
  DENIED: 'red',
  REJECTED: 'red',
  REJECTED_TOO_YOUNG: 'red',
  FAILED: 'red',
  UPSTREAM_ERROR: 'red',
  ERROR: 'red',
  DELIVERY_FAILED: 'red',
};

export function StatusBadge({ status }: { status: string }) {
  const { t, i18n } = useTranslation();
  const key = `status.${status}`;
  return <Badge tone={STATUS_TONE[status] ?? 'slate'}>{i18n.exists(key) ? t(key) : status}</Badge>;
}

export interface IssueLike {
  code: string;
  severity: 'ERROR' | 'WARNING';
  message: string;
}

export function IssueLine({ issue }: { issue: IssueLike }) {
  const { t, i18n } = useTranslation();
  const key = `rules.${issue.code}`;
  const err = issue.severity === 'ERROR';
  return (
    <div className={cx('mt-1 flex items-start gap-1.5 text-sm', err ? 'text-red-700' : 'text-amber-800')} role="alert">
      {err ? <XCircle className="mt-0.5 size-4 shrink-0" /> : <AlertTriangle className="mt-0.5 size-4 shrink-0" />}
      <span>
        {i18n.exists(key) ? t(key) : issue.message}{' '}
        <code className="rounded bg-black/5 px-1 font-mono text-xs">{issue.code}</code>
      </span>
    </div>
  );
}

export function Field({
  label,
  children,
  issues,
  hint,
  locked,
  name,
  source,
  className,
}: {
  label: ReactNode;
  children: ReactNode;
  issues?: IssueLike[];
  hint?: ReactNode;
  locked?: boolean;
  /** data-field, so the presenter can spotlight it. */
  name?: string;
  /** Where an auto-filled value came from (SourceBadge). */
  source?: ReactNode;
  className?: string;
}) {
  const hasError = issues?.some((i) => i.severity === 'ERROR');
  return (
    <label className={cx('block', className)} data-field={name}>
      <span className="mb-1 flex flex-wrap items-center gap-1.5 text-sm font-semibold text-slate-700 short:mb-0.5">
        {locked && <Lock className="size-3.5 text-slate-400" />}
        {label}
        {source}
      </span>
      <div className={cx(hasError && 'rounded-lg ring-2 ring-red-400')}>{children}</div>
      {hint && <div className="mt-1 text-xs text-slate-500">{hint}</div>}
      {issues?.map((i) => <IssueLine key={i.code} issue={i} />)}
    </label>
  );
}

const control = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 short:py-1.5 text-base outline-none placeholder:text-slate-400 focus:border-accent focus:ring-2 focus:ring-accent/30 disabled:bg-slate-100 disabled:text-slate-700 read-only:bg-slate-50';

/** Portal: 48px controls with a gold focus ring. */
const portalControl = 'h-12 rounded-xl border-stone-300 focus:border-gold-500 focus:ring-4 focus:ring-gold-300/50';

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  const portal = usePortalSkin();
  return <input {...props} className={cx(control, portal && props.type !== 'checkbox' && props.type !== 'radio' && portalControl, props.className)} />;
}

export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) {
  const portal = usePortalSkin();
  return <select {...props} className={cx(control, portal && portalControl, props.className)} />;
}

export function Notice({ tone, title, children }: { tone: 'success' | 'error' | 'info' | 'warning'; title: ReactNode; children?: ReactNode }) {
  const map = {
    success: ['border-emerald-300 bg-emerald-50 text-emerald-900', <CheckCircle2 key="i" className="size-6 shrink-0 text-emerald-600" />],
    error: ['border-red-300 bg-red-50 text-red-900', <XCircle key="i" className="size-6 shrink-0 text-red-600" />],
    warning: ['border-amber-300 bg-amber-50 text-amber-900', <AlertTriangle key="i" className="size-6 shrink-0 text-amber-600" />],
    info: ['border-sky-300 bg-sky-50 text-sky-900', <Info key="i" className="size-6 shrink-0 text-sky-600" />],
  } as const;
  const [cls, icon] = map[tone];
  return (
    <div className={cx('flex gap-3 rounded-xl border p-4 short:p-3', cls)} role={tone === 'error' ? 'alert' : 'status'}>
      {icon}
      <div>
        <div className="font-bold">{title}</div>
        {children && <div className="mt-1 text-sm">{children}</div>}
      </div>
    </div>
  );
}

export function Chip({ children, tone = 'slate', strike }: { children: ReactNode; tone?: 'slate' | 'green' | 'red'; strike?: boolean }) {
  const c = { slate: 'bg-slate-100 text-slate-700', green: 'bg-emerald-100 text-emerald-800', red: 'bg-red-100 text-red-700' }[tone];
  return <span className={cx('inline-block rounded px-1.5 py-0.5 text-xs font-medium', c, strike && 'line-through')}>{children}</span>;
}

/** Labelled read-only value (used for data received through CamDX). */
export function ReadOnlyValue({ label, value }: { label: ReactNode; value: ReactNode }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
      <div className="flex items-center gap-1 text-xs font-semibold text-slate-500">
        <Lock className="size-3" /> {label}
      </div>
      <div className="text-base font-semibold text-slate-900">{value}</div>
    </div>
  );
}

/**
 * "ពី GDI ✓": where an auto-filled value came from. The tooltip names the CamDX service and the time.
 */
export function SourceBadge({ source, what, service, at }: { source: string; what?: string; service: string; at?: string | Date | null }) {
  const { t, i18n } = useTranslation();
  const time = at ? new Date(at).toLocaleTimeString(i18n.language === 'km' ? 'km-KH' : 'en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '';
  const tip = t('common.fromTip', { what: what ?? source, service, time });
  return (
    <span
      className="inline-flex shrink-0 items-center rounded-full border border-emerald-300 bg-emerald-50 px-2 py-px text-xs font-semibold text-emerald-800"
      title={tip}
      aria-label={tip}
      data-testid="source-badge"
      data-source={source}
    >
      {t('common.from', { source })}
    </span>
  );
}
