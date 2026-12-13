import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Baby,
  BadgeCheck,
  Ban,
  Bell,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Eye,
  FileText,
  FlaskConical,
  GraduationCap,
  History,
  IdCard,
  Inbox,
  Info,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  PenLine,
  Plane,
  QrCode,
  RefreshCw,
  Send,
  ShieldCheck,
  Smartphone,
  XCircle,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { call, gw, inst, isApiError, type I } from '../api/client';
import { explain, toastError } from '../lib/errors';
import { fullNameEn, fullNameKh, useFieldLabel } from '../lib/fields';
import { camDigiKeyAssertion, forgetPortalSession, openPortalSession, portalHeader, usePortalSession } from '../lib/portal';
import { usePrefs } from '../lib/prefs';
import { useDemoUsers } from '../lib/queries';
import { useRemoteCommand } from '../lib/remote';
import { spotlight, spotlightWhenReady } from '../lib/spotlight';
import { useExchange, useLiveInterval } from '../realtime/ExchangeProvider';
import { NationalIdCard } from '../ui/IdCard';
import { KbachCorner, KbachDivider, KbachLotus, KbachPattern } from '../components/kbach';
import { CertificateThumb } from '../components/portal/CertificateThumb';
import { PortalEmpty } from '../components/portal/PortalEmpty';
import { PortalSubNav } from '../components/portal/PortalSubNav';
import { IS_EMBEDDED } from '../lib/env';
import { BirthRequestPreview } from '../ui/BirthRequestPreview';
import { IdCardReminder, IdCards } from '../ui/PortalIdCard';
import { Corrections } from '../ui/PortalCorrections';
import { Passport } from '../ui/PortalPassport';
import { SchoolApplications, SchoolEnrolmentForm } from '../ui/PortalSchool';
import { Shell } from '../ui/Shell';
import { KhDate, Kidc } from '../ui/widgets';
import { Badge, Button, Card, Chip, Field, Input, Notice, Select, Spinner, cx } from '../ui/ui';

/**
 * Citizen portal: the government's online service for people, a CamDX member of its own. People sign in with
 * CamDigiKey, which only proves who they are (eKYC); the portal keeps its own session. Here they ask for birth
 * certificates, confirm birth registrations, approve or refuse requests to use their family's data (the portal signs
 * the consent), withdraw a consent, and see who used the data.
 */

const H = portalHeader;

// ── Sign in: Login with CamDigiKey (QR code + 6-digit code, approved on the phone) ──
const PORTAL_CLIENT = 'Citizen portal';
const CONFIRM_CLIENT = 'Citizen portal · confirm birth request';

/**
 * Approve on the phone with CamDigiKey (QR code + 6-digit code): CamDigiKey hands over a signed identity assertion.
 * Used to sign in, and again as the informant's confirmation when submitting a birth request.
 */
function CamDigiKeyApproval({
  client,
  startLabel,
  hint,
  onAssertion,
  testid,
}: {
  client: string;
  startLabel: string;
  hint?: string;
  onAssertion: (assertion: string) => Promise<unknown>;
  testid: string;
}) {
  const { t } = useTranslation();
  const { n } = usePrefs();
  const [requestId, setRequestId] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const open = useMutation({
    mutationFn: () => call(inst.POST('/camdigikey/login-requests', { body: { client } })),
    onSuccess: (r) => setRequestId(r.requestId),
    onError: (e) => toastError(e),
  });
  const poll = useQuery({
    queryKey: ['portal-login', requestId],
    enabled: !!requestId,
    gcTime: 0,
    queryFn: () => call(inst.GET('/camdigikey/login-requests/{id}', { params: { path: { id: requestId! } } })),
    refetchInterval: (q) => (!q.state.data || q.state.data.status === 'PENDING' ? 1000 : false),
  });
  const r = poll.data;
  const handedOver = useRef<string | null>(null);
  // CamDigiKey hands over who the holder is (a signed identity assertion, used once).
  useEffect(() => {
    if (r?.status !== 'APPROVED' || !r.identityAssertion || handedOver.current === r.requestId) return;
    handedOver.current = r.requestId;
    onAssertion(r.identityAssertion).catch((e: unknown) => toastError(e));
  }, [r, onAssertion]);
  useEffect(() => {
    if (!requestId) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [requestId]);

  if (!requestId || !r) {
    return (
      <div className="space-y-4">
        {hint && <p className="text-sm text-slate-600">{hint}</p>}
        <Button className="h-14 w-full !bg-[#1e3a8a] text-base" icon={<KeyRound className="size-5" />} loading={open.isPending || (!!requestId && poll.isLoading)} onClick={() => open.mutate()} data-testid={testid}>
          {startLabel}
        </Button>
      </div>
    );
  }
  const left = Math.max(0, Math.round((Date.parse(r.expiresAt) - now) / 1000));
  const closed = r.status === 'REJECTED' || r.status === 'EXPIRED' || (r.status === 'PENDING' && left === 0);
  if (closed) {
    return (
      <div className="space-y-3">
        <Notice tone="warning" title={t(r.status === 'REJECTED' ? 'portal.loginRefused' : 'portal.loginExpired')} />
        <Button className="w-full !bg-[#1e3a8a]" icon={<RefreshCw className="size-4" />} loading={open.isPending} onClick={() => open.mutate()}>
          {t('portal.newCode')}
        </Button>
      </div>
    );
  }
  return (
    <div className="space-y-4" data-testid="portal-login-qr">
      <div className="flex flex-col items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-4">
        <QRCodeSVG value={r.qrPayload} size={176} level="M" fgColor="#1e3a8a" />
        <div className="text-xs text-slate-500">{t('portal.orCode')}</div>
        <div className="font-mono text-3xl font-bold tracking-[0.25em] text-[#1e3a8a]" data-testid="portal-login-code">
          {r.code.slice(0, 3)} {r.code.slice(3)}
        </div>
        <div className="flex items-center gap-1 text-xs text-slate-500">
          <Loader2 className="size-3.5 animate-spin" /> {t('portal.waitingApproval', { s: n(left) })}
        </div>
      </div>
      <ol className="space-y-1 text-sm text-slate-700">
        {(['loginStep1', 'loginStep2', 'loginStep3'] as const).map((k, i) => (
          <li key={k} className="flex gap-2">
            <span className="grid size-5 shrink-0 place-items-center rounded-full bg-[#1e3a8a] text-xs font-bold text-white">{n(i + 1)}</span> {t(`portal.${k}`)}
          </li>
        ))}
      </ol>
      <a href={`/citizen?login=${encodeURIComponent(r.requestId)}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm font-semibold text-[#1e3a8a] underline">
        <Smartphone className="size-4" /> {t('portal.openOnThisDevice')}
      </a>
    </div>
  );
}

function LoginWithCamDigiKey({ onSignedIn }: { onSignedIn: (userId: string) => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const signIn = useCallback(
    async (assertion: string) => {
      // The portal opens its own session with the assertion.
      const s = await openPortalSession(assertion);
      qc.setQueryData(['portal-session', s.user.id], s);
      toast.success(t('portal.signedIn', { name: s.user.nameLatin }));
      onSignedIn(s.user.id);
    },
    [qc, onSignedIn, t],
  );
  return <CamDigiKeyApproval client={PORTAL_CLIENT} startLabel={t('portal.signIn')} hint={t('portal.signInHint')} onAssertion={signIn} testid="portal-login-cdk" />;
}

/**
 * Confirm with CamDigiKey: the informant's confirmation of a birth request (submit, or re-confirm a clerk's change).
 * On the phone (QR), or with the demo shortcut on this device.
 */
function ConfirmWithCamDigiKey({ userId, label, onConfirm, testid }: { userId: string; label: string; onConfirm: (assertion: string) => Promise<unknown>; testid: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const done = useCallback(
    async (assertion: string) => {
      await onConfirm(assertion);
      setOpen(false);
    },
    [onConfirm],
  );
  if (!open) {
    return (
      <Button className="!bg-[#1e3a8a]" icon={<KeyRound className="size-4" />} onClick={() => setOpen(true)} data-testid={testid}>
        {label}
      </Button>
    );
  }
  return (
    <div className="w-full space-y-3 rounded-xl border border-[#1e3a8a]/30 bg-[#eff6ff] p-4" data-testid={`${testid}-panel`}>
      <p className="text-sm text-slate-700">{t('birth.confirmHint')}</p>
      <CamDigiKeyApproval client={CONFIRM_CLIENT} startLabel={label} onAssertion={done} testid={`${testid}-qr`} />
      <div className="flex flex-wrap gap-2 border-t border-slate-200 pt-2">
        <Button
          variant="secondary"
          className="text-sm"
          loading={busy}
          onClick={() => {
            setBusy(true);
            camDigiKeyAssertion(userId)
              .then(done)
              .catch((e: unknown) => toastError(e))
              .finally(() => setBusy(false));
          }}
          data-testid={`${testid}-demo`}
        >
          {t('birth.confirmDemo')}
        </Button>
        <Button variant="secondary" className="text-sm" onClick={() => setOpen(false)}>
          {t('portal.cancel')}
        </Button>
      </div>
    </div>
  );
}

function SignIn({ onPick }: { onPick: (userId: string) => void }) {
  const { t } = useTranslation();
  const { n, prefs } = usePrefs();
  const users = useDemoUsers();
  const [demo, setDemo] = useState(false);
  return (
    // Full height: the two cards sit in the middle of the viewport, side by side and equally tall (stacked on a phone).
    <div className="grid min-h-[calc(100dvh-13rem)] place-items-center">
      <div className="grid w-full max-w-5xl items-stretch gap-6 md:grid-cols-[1.1fr_1fr]">
        <section className="rr-rise relative overflow-hidden rounded-[20px] bg-gradient-to-br from-maroon-900 to-maroon-700 p-6 text-white shadow-xl shadow-maroon-900/20 sm:px-14 sm:py-16">
          <KbachPattern className="text-gold-500" opacity={0.06} />
          {/* The corners stay clear of the text: hidden on a phone, where the hero is short. */}
          <KbachCorner corner="tr" size={56} className="absolute right-3 top-3 hidden text-gold-300 sm:block" />
          <KbachCorner corner="bl" size={56} className="absolute bottom-3 left-3 hidden text-gold-300 sm:block" />
          <div className="relative flex h-full flex-col justify-center">
            {/* Moul is a Khmer display face: Khmer titles only (an English title is Inter, bold). */}
            {/* Khmer has no spaces between words: each phrase stays whole, so a line breaks only between phrases. */}
            <h2 className={cx('text-2xl leading-[1.7] text-balance sm:text-3xl', prefs.lang === 'km' ? 'font-moul' : 'font-portal font-bold')}>
              {t('portal.heroTitle')
                .split(' ')
                .map((phrase, i) => (
                  <span key={i} className="inline-block whitespace-nowrap">
                    {phrase}
                    {'\u00a0'}
                  </span>
                ))}
            </h2>
            <KbachDivider size={180} className="mt-3 text-gold-300" />
            <p className="mt-4 hidden text-white/90 sm:block">{t('portal.heroText')}</p>
            <ul className="mt-4 space-y-1.5 sm:mt-5 sm:space-y-2.5">
              {(['heroPoint1', 'heroPoint2', 'heroPoint3'] as const).map((k) => (
                <li key={k} className="flex items-start gap-2.5 text-white/95">
                  <KbachLotus size={20} className="mt-1 shrink-0 text-gold-300" /> {t(`portal.${k}`)}
                </li>
              ))}
            </ul>
          </div>
        </section>
        <section className="rr-rise flex flex-col justify-center rounded-[20px] border border-stone-200 bg-white p-6 shadow-sm [animation-delay:60ms] sm:p-10" data-testid="portal-sign-in">
          <h3 className="mb-4 flex items-center gap-2 text-xl font-bold text-ink-900">
            <KeyRound className="size-5 text-[#1e3a8a]" /> {t('portal.signInTitle')}
          </h3>
          <LoginWithCamDigiKey onSignedIn={onPick} />
          <details className="group mt-3 text-[15px] text-ink-600">
            <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 font-semibold text-[#1e3a8a] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-500">
              <Info className="size-4" /> {t('portal.whatIsCdk')}
            </summary>
            <p className="mt-2 rounded-xl bg-stone-50 p-3 leading-relaxed">{t('portal.whatIsCdkText')}</p>
          </details>
          <ul className="mt-5 flex flex-wrap gap-2" aria-label={t('portal.trustTitle')}>
            {(
              [
                [Lock, 'trustEncrypted'],
                [BadgeCheck, 'trustVerified'],
                [Eye, 'trustControl'],
              ] as const
            ).map(([Icon, k]) => (
              <li key={k} className="inline-flex items-center gap-1.5 rounded-full border border-stone-200 bg-stone-50 px-3 py-1 text-[13px] font-semibold text-ink-600">
                <Icon className="size-4 text-emerald-700" aria-hidden /> {t(`portal.${k}`)}
              </li>
            ))}
          </ul>
          <div className="mt-6 border-t border-stone-100 pt-4">
            <button
              onClick={() => setDemo((d) => !d)}
              title={t('portal.demoShortcut')}
              aria-expanded={demo}
              className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-stone-400 px-3 py-1 text-[13px] font-semibold text-ink-600 transition-colors duration-150 hover:border-maroon-700 hover:text-maroon-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-500"
              data-testid="portal-demo-toggle"
            >
              <FlaskConical className="size-4" aria-hidden /> {t('portal.demoChip')}
            </button>
            {demo && <p className="mt-2 text-[13px] text-ink-600">{t('portal.demoShortcut')}</p>}
            {demo &&
              (users.isLoading ? (
                <Spinner />
              ) : users.isError ? (
                <Notice tone="error" title={explain(users.error)} />
              ) : (
                <ul className="mt-2 space-y-1.5">
                  {(users.data ?? []).map((u) => (
                    <li key={u.id}>
                      <button
                        onClick={() => onPick(u.id)}
                        className="flex w-full items-center gap-3 rounded-xl border border-stone-200 p-2.5 text-left text-sm transition duration-150 hover:-translate-y-px hover:border-[#1e3a8a] hover:bg-[#eff6ff] motion-reduce:hover:translate-y-0"
                      >
                        <div className="grid size-8 shrink-0 place-items-center rounded-full bg-[#1e3a8a] text-xs font-bold text-white">{u.nameLatin.slice(0, 1)}</div>
                        <div className="min-w-0 flex-1 truncate">
                          <b lang="km">{u.nameKh}</b> · {u.nameLatin} · {t('common.years', { n: n(u.age) })}
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
              ))}
          </div>
        </section>
      </div>
    </div>
  );
}

// ── Waiting for this person: consent requests and birth registrations to confirm ──
type Inbox = I['InboxDto'];

function ConsentCard({ c, token, onDone }: { c: I['InboxConsentDto']; token: string; onDone: () => void }) {
  const { t, i18n } = useTranslation();
  const label = useFieldLabel();
  const { n } = usePrefs();
  const approve = useMutation({
    mutationFn: () => call(inst.POST('/portal/consent-requests/{id}/approve', { params: { path: { id: c.id }, ...H(token) } })),
    onSuccess: () => {
      toast.success(t('portal.approved'));
      onDone();
    },
    onError: (e) => toastError(e),
  });
  const deny = useMutation({
    mutationFn: () => call(inst.POST('/portal/consent-requests/{id}/reject', { params: { path: { id: c.id }, ...H(token) } })),
    onSuccess: () => {
      toast(t('portal.denied'));
      onDone();
    },
    onError: (e) => toastError(e),
  });
  const subjectName = i18n.language === 'km' ? (c.subject.nameKh ?? '') : (c.subject.nameLatin ?? '');
  return (
    <article className="overflow-hidden rounded-xl border border-slate-200 shadow-sm" data-testid="portal-consent" data-consent={c.id}>
      <div className="flex items-center gap-3 bg-accent-soft p-3">
        <div className="grid size-11 place-items-center rounded-xl bg-white text-accent ring-1 ring-accent/20">
          <Building2 className="size-6" />
        </div>
        <div className="min-w-0">
          <div className="font-bold leading-snug">{t(`members.${c.requesterMember}`)}</div>
          <div className="text-xs text-slate-600">{t('portal.asks')}</div>
        </div>
      </div>
      <div className="space-y-2 p-3 text-sm">
        <div>
          <span className="text-slate-500">{t('portal.purpose')}: </span>
          <b>{i18n.exists(`purposes.${c.purpose}`) ? t(`purposes.${c.purpose}`) : c.purpose}</b>
        </div>
        <div>
          <span className="text-slate-500">{t('portal.about')}: </span>
          <b>{subjectName}</b> {c.subject.isMe && <Badge tone="accent">{t('common.you')}</Badge>}
          {c.subject.age !== null && <span className="text-slate-500"> · {t('common.years', { n: n(c.subject.age) })}</span>}
        </div>
        {c.approverRule === 'GUARDIAN' && (c.subject.age ?? 0) >= 15 && (
          <div className="flex items-start gap-1.5 rounded-lg bg-sky-50 p-2 text-xs text-sky-900" data-testid="parent-approves">
            <Info className="mt-0.5 size-3.5 shrink-0" />
            {t('portal.parentApproves', { name: subjectName, age: n(c.subject.age ?? 15) })}
          </div>
        )}
        <div>
          <div className="mb-1 text-slate-500">{t('portal.fieldsAsked')}:</div>
          <ul className="flex flex-wrap gap-1">
            {c.fields.map((f) => (
              <li key={f} className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold">
                {label(f)}
              </li>
            ))}
          </ul>
        </div>
        <div className="flex items-start gap-1.5 text-xs text-slate-600">
          <Clock className="mt-0.5 size-3.5 shrink-0" /> {t('portal.validity', { n: n(c.validForMinutes) })}
        </div>
      </div>
      {c.canApprove ? (
        <div className="grid grid-cols-2 gap-2 border-t border-slate-100 p-3">
          <Button variant="secondary" loading={deny.isPending} onClick={() => deny.mutate()} data-testid="portal-consent-deny">
            {t('common.deny')}
          </Button>
          <Button loading={approve.isPending} onClick={() => approve.mutate()} data-testid="portal-consent-approve">
            {t('common.approve')}
          </Button>
        </div>
      ) : (
        <div className="flex items-start gap-2 border-t border-amber-200 bg-amber-50 p-3 text-sm font-semibold text-amber-900">
          <Lock className="mt-0.5 size-4 shrink-0" />
          {c.blockedReason === 'ONLY_SUBJECT' ? t('portal.onlySubject', { name: subjectName, age: n(c.subject.age ?? 15) }) : t('portal.notGuardian')}
        </div>
      )}
    </article>
  );
}

/** Confirm a birth registration: MOI then assigns the KIDC, the register entry and the signed QR. */
function useConfirm(token: string, onDone: () => void) {
  const { t } = useTranslation();
  return useMutation({
    mutationFn: (id: string) => call(inst.POST('/portal/me/registrations/{id}/confirm', { params: { path: { id }, ...H(token) } })),
    onSuccess: (r) => {
      toast.success(t('portal.confirmedBirth', { id: r.kidc }));
      onDone();
    },
    onError: (e) => toastError(e),
  });
}

function ConfirmCard({ r, token, onDone }: { r: I['InboxRegistrationDto']; token: string; onDone: () => void }) {
  const { t } = useTranslation();
  const confirm = useConfirm(token, onDone);
  return (
    <article className="overflow-hidden rounded-xl border-2 border-accent shadow-sm" data-testid="portal-confirm" data-registration={r.registrationId}>
      <div className="flex items-center gap-2 bg-accent p-3 text-white">
        <Baby className="size-5" /> <b>{t(r.confirmerRole === 'SUBJECT' ? 'portal.confirmOwnBirth' : 'portal.confirmBirth')}</b>
      </div>
      <div className="space-y-1 p-3 text-sm">
        <div className="text-lg font-bold" lang="km">
          {r.child.nameKh}
        </div>
        <div className="font-semibold text-slate-600">{r.child.nameEn}</div>
        <div>
          {t(`common.sex_${r.child.gender}`)} · <KhDate date={r.child.dob} />
        </div>
        {r.placeOfBirth && <div className="text-slate-500">{r.placeOfBirth}</div>}
        <p className="pt-1 text-xs text-slate-500">{t('portal.confirmBirthHint')}</p>
        <Button className="mt-2 w-full" loading={confirm.isPending} onClick={() => confirm.mutate(r.registrationId)} data-testid="portal-confirm-button">
          {t('common.confirm')}
        </Button>
      </div>
    </article>
  );
}

function Waiting({ inbox, token, onDone }: { inbox: Inbox; token: string; onDone: () => void }) {
  const { t } = useTranslation();
  const regs = inbox.registrations.filter((r) => r.status === 'PENDING');
  if (!regs.length && !inbox.consents.length) return <Empty className="portal-waiting-empty">{t('portal.waitingEmpty')}</Empty>;
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {regs.map((r) => (
        <ConfirmCard key={r.registrationId} r={r} token={token} onDone={onDone} />
      ))}
      {inbox.consents.map((c) => (
        <ConsentCard key={c.id} c={c} token={token} onDone={onDone} />
      ))}
    </div>
  );
}

// ── Birth registrations of this person ─────────────────────────────────────
const STEPS = ['stepRecorded', 'stepChecked', 'stepConfirm', 'stepRegistered'] as const;

/**
 * The pipeline of a birth registration: one track filled in gold up to where the record is now, with the steps on it.
 * Done steps are green checks, the current one has a maroon ring (and "now"), the next ones are stone. Horizontal from
 * sm up; stacked on a phone so the labels never wrap.
 */
function Steps({ done, keys = STEPS }: { done: number; keys?: readonly string[] }) {
  const { t } = useTranslation();
  const { n } = usePrefs();
  const count = keys.length;
  /** How far the gold reaches: up to the current step (all the way once everything is done). */
  const fill = done >= count ? 1 : Math.min(done, count - 1) / (count - 1);
  const state = (i: number) => (i < done ? 'done' : i === done ? 'now' : 'next');
  const dot = (i: number) => {
    const st = state(i);
    return (
      <span
        className={cx(
          'relative z-10 grid size-8 shrink-0 place-items-center rounded-full text-sm font-bold ring-4 ring-stone-50',
          st === 'done' && 'bg-emerald-600 text-white',
          st === 'now' && 'border-2 border-maroon-700 bg-white text-maroon-700',
          st === 'next' && 'border-2 border-stone-300 bg-white text-stone-500',
        )}
      >
        {st === 'now' && <span aria-hidden className="absolute inset-0 animate-ping rounded-full bg-maroon-700/20 motion-reduce:animate-none" />}
        {st === 'done' ? <Check className="size-4" strokeWidth={3} aria-hidden /> : n(i + 1)}
      </span>
    );
  };
  const text = (k: string, i: number) => {
    const st = state(i);
    return (
      <span className="flex flex-col leading-snug">
        <span className={cx('text-sm', st === 'now' ? 'font-bold text-maroon-700' : st === 'done' ? 'font-semibold text-ink-900' : 'text-ink-600')}>{t(`portal.${k}`)}</span>
        {st === 'now' ? <span className="text-[13px] font-semibold text-maroon-700">{t('portal.stepNow')}</span> : <span className="sr-only">{t(st === 'done' ? 'portal.stepDone' : 'portal.stepNext')}</span>}
      </span>
    );
  };
  return (
    <div className="mt-5 rounded-2xl bg-stone-50 px-4 py-4 sm:px-2 sm:py-5">
      {/* Phone: stacked, the track on the left. */}
      <div className="relative sm:hidden">
        <div aria-hidden className="absolute bottom-4 left-4 top-4 w-1 -translate-x-1/2 rounded-full bg-stone-200">
          <div className="w-full rounded-full bg-gold-500 transition-[height] duration-500" style={{ height: `${fill * 100}%` }} />
        </div>
        <ol className="relative space-y-4">
          {keys.map((k, i) => (
            <li key={k} className="flex items-center gap-3" aria-current={i === done ? 'step' : undefined}>
              {dot(i)}
              {text(k, i)}
            </li>
          ))}
        </ol>
      </div>
      {/* From sm up: horizontal, the track from the first step to the last. */}
      <div className="relative hidden sm:block">
        <div aria-hidden className="absolute top-4 h-1 -translate-y-1/2 rounded-full bg-stone-200" style={{ left: `${50 / count}%`, right: `${50 / count}%` }}>
          <div className="h-full rounded-full bg-gold-500 transition-[width] duration-500" style={{ width: `${fill * 100}%` }} />
        </div>
        <ol className="relative grid text-center" style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}>
          {keys.map((k, i) => (
            <li key={k} className="flex flex-col items-center gap-2 px-1" aria-current={i === done ? 'step' : undefined}>
              {dot(i)}
              {text(k, i)}
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

/** "Waiting for your confirmation": the confirm button itself, or who confirms when it is someone else. */
function ConfirmHere({ registrationId, canConfirm, token, onDone }: { registrationId: string; canConfirm: boolean; token: string; onDone: () => void }) {
  const { t } = useTranslation();
  const confirm = useConfirm(token, onDone);
  return (
    <div className="mt-3 flex flex-wrap items-center gap-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
      <Baby className="size-5 shrink-0" />
      <span className="flex-1">{t(canConfirm ? 'portal.pendingHint' : 'portal.pendingOther')}</span>
      {canConfirm && (
        <Button loading={confirm.isPending} onClick={() => confirm.mutate(registrationId)} data-testid="portal-confirm-inline">
          {t('common.confirm')}
        </Button>
      )}
    </div>
  );
}

function Registrations({ regs, token, onDone }: { userId: string; regs: I['InboxRegistrationDto'][]; token: string; onDone: () => void }) {
  const { t } = useTranslation();
  if (!regs.length) return <Empty>{t('portal.noRegistrations')}</Empty>;
  return (
    <div className="space-y-3">
      {regs.map((r) => {
        const pending = r.status === 'PENDING';
        return (
          <article key={r.registrationId} className="rounded-2xl border border-stone-200 p-4 sm:p-5" data-testid="portal-registration">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-ink-600">{t(r.confirmerRole === 'SUBJECT' ? 'portal.ownRegistration' : 'portal.childRegistration')}</div>
                <div className="text-lg font-bold text-ink-900" lang="km">
                  {r.child.nameKh}
                </div>
                <div className="font-semibold text-ink-600">{r.child.nameEn}</div>
                <div className="text-sm text-ink-600">
                  {t(`common.sex_${r.child.gender}`)} · <KhDate date={r.child.dob} />
                </div>
              </div>
              <Badge tone={pending ? 'amber' : 'green'}>{t(pending ? 'portal.statusPending' : 'portal.statusRegistered')}</Badge>
            </div>
            <Steps done={pending ? 2 : 4} />
            {pending ? (
              <ConfirmHere registrationId={r.registrationId} canConfirm token={token} onDone={onDone} />
            ) : (
              // The certificate itself is in the birth records below: here only the number, once.
              r.kidc && <Kidc id={r.kidc} className="mt-4 text-sm" />
            )}
          </article>
        );
      })}
    </div>
  );
}

// ── Request a birth certificate online (confirmed Flow 1) ──────────────────
// The parent starts with the slip's reference; MoI pulls the notice (MOH) and the parents (GDI) for each view. The
// parent types the child's name, checks the full preview and submits with CamDigiKey: that is the confirmation.
type BirthRequest = I['BirthRequestDto'];
type Names = I['ChildNameDto'];
const NAME_KEYS = ['lastNameKh', 'firstNameKh', 'lastNameEn', 'firstNameEn'] as const;
/** Steps: started → you confirmed → commune checks → registered. */
const REQUEST_STEPS = ['stepStarted', 'stepConfirm', 'stepChecked', 'stepRegistered'] as const;
const requestDone = (status: BirthRequest['status']) =>
  status === 'CONFIRMED' ? 4 : status === 'SUBMITTED' ? 2 : status === 'AWAITING_RECONFIRMATION' ? 1 : 0;
const STATUS_TONE: Record<BirthRequest['status'], 'blue' | 'amber' | 'green' | 'slate'> = {
  DRAFT_UNSUBMITTED: 'slate',
  SUBMITTED: 'blue',
  AWAITING_RECONFIRMATION: 'amber',
  CONFIRMED: 'green',
};

/** The child's name (Khmer + Latin): the only thing the parent types. Saved under the same rules as at the commune. */
function NamesForm({ req, token, onSaved }: { req: BirthRequest; token: string; onSaved: (r: BirthRequest) => void }) {
  const { t } = useTranslation();
  const [names, setNames] = useState<Names>(() => ({ ...req.child }));
  const [issues, setIssues] = useState<I['ValidationIssueDto'][]>([]);
  const save = useMutation({
    mutationFn: () => {
      const changed = Object.fromEntries(NAME_KEYS.filter((k) => names[k].trim() !== req.child[k]).map((k) => [k, names[k].trim()]));
      return call(inst.PATCH('/portal/me/birth-requests/{id}', { params: { ...H(token), path: { id: req.registrationId } }, body: changed }));
    },
    onSuccess: (r) => {
      setIssues([]);
      toast.success(t('portal.namesSaved'));
      onSaved(r);
    },
    onError: (e) => {
      const found = isApiError(e) ? (e.details as { issues?: I['ValidationIssueDto'][] } | undefined)?.issues : undefined;
      if (found) setIssues(found);
      else toastError(e);
    },
  });
  // A fresh request has no name yet: "missing" is not an error until the parent has typed something.
  const stored = req.issues.filter((i) => !i.code.endsWith('_MISSING'));
  const issuesOf = (k: string) => (issues.length ? issues : stored).filter((i) => i.field === k);
  return (
    <form
      className="grid gap-3 rounded-lg bg-slate-50 p-3 sm:grid-cols-2"
      data-testid="portal-names-form"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      {NAME_KEYS.map((k) => (
        <Field key={k} label={t(`portal.${k}`)} issues={issuesOf(k)} name={k}>
          <Input
            value={names[k]}
            lang={k.endsWith('Kh') ? 'km' : undefined}
            onChange={(e) => setNames((n) => ({ ...n, [k]: k.endsWith('En') ? e.target.value.toUpperCase() : e.target.value }))}
            data-testid={`portal-${k}`}
            required
          />
        </Field>
      ))}
      <p className="text-xs text-slate-500 sm:col-span-2">{t('portal.namesHint')}</p>
      <div className="sm:col-span-2">
        <Button type="submit" loading={save.isPending} data-testid="portal-names-save">
          {t('portal.saveNames')}
        </Button>
      </div>
    </form>
  );
}

/** The father's ID number, when the hospital notice has none (his identity then comes from GDI). */
function FatherIdForm({ req, token, onSaved }: { req: BirthRequest; token: string; onSaved: (r: BirthRequest) => void }) {
  const { t } = useTranslation();
  const [nid, setNid] = useState(req.parents.father?.idNumber ?? '');
  const save = useMutation({
    mutationFn: () => call(inst.PATCH('/portal/me/birth-requests/{id}', { params: { ...H(token), path: { id: req.registrationId } }, body: { fatherIdNumber: nid } })),
    onSuccess: onSaved,
    onError: (e) => toastError(e),
  });
  return (
    <div className="mt-2 flex flex-wrap items-end gap-2">
      <Field label={t('birth.fatherId')} className="min-w-48 flex-1">
        <Input value={nid} onChange={(e) => setNid(e.target.value.replace(/\D/g, '').slice(0, 9))} inputMode="numeric" className="font-mono" data-testid="portal-father-id" />
      </Field>
      <Button variant="secondary" loading={save.isPending} disabled={nid.length !== 0 && nid.length !== 9} onClick={() => save.mutate()}>
        {t('common.save')}
      </Button>
    </div>
  );
}

function BirthRequestItem({ initial, token, userId, highlight }: { initial: BirthRequest; token: string; userId: string; highlight: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  // Each open shows a fresh preview: MOH and GDI data are pulled again (the portal stores none of it).
  const q = useQuery({
    queryKey: ['portal-request', initial.registrationId],
    queryFn: () => call(inst.GET('/portal/me/birth-requests/{id}', { params: { ...H(token), path: { id: initial.registrationId } } })),
    initialData: initial,
  });
  const req = q.data;
  const update = (r: BirthRequest) => {
    qc.setQueryData(['portal-request', r.registrationId], r);
    void qc.invalidateQueries({ queryKey: ['portal-requests', userId] });
  };
  const report = useMutation({
    mutationFn: (p: I['ReportMistakeInDto']) =>
      call(inst.POST('/portal/me/birth-requests/{id}/report-mistake', { params: { ...H(token), path: { id: req.registrationId } }, body: p })),
    onSuccess: () => {
      toast.success(t('birth.reported'));
      void q.refetch();
    },
    onError: (e) => toastError(e),
  });
  const submit = async (assertion: string) => {
    const r = await call(inst.POST('/portal/me/birth-requests/{id}/submit', { params: { ...H(token), path: { id: req.registrationId } }, body: { assertion } }));
    toast.success(t('birth.submitted'));
    update(r);
  };
  const reconfirm = async (assertion: string) => {
    const r = await call(inst.POST('/portal/me/birth-requests/{id}/reconfirm', { params: { ...H(token), path: { id: req.registrationId } }, body: { assertion } }));
    toast.success(t('birth.reconfirmed'));
    update(r);
  };
  const named = req.child.lastNameKh || req.child.firstNameKh;
  const editable = req.canEdit;
  const openCorrection = req.notice?.corrections.some((c) => c.status === 'OPEN');
  return (
    <article className={cx('rounded-xl border p-4', highlight ? 'border-accent ring-2 ring-accent/30' : 'border-slate-200')} data-testid="portal-request" data-request={req.registrationId} data-status={req.status}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="text-xs font-semibold uppercase text-slate-500">
            {t(req.requestedByYou ? 'portal.requestedByYou' : 'portal.requestedByOther')} · <span className="font-mono normal-case">{req.noticeRef}</span>
          </div>
          <div className="text-lg font-bold" lang="km">
            {named ? `${req.child.lastNameKh} ${req.child.firstNameKh}` : t('birth.nameMissing')}
          </div>
          {named && (
            <div className="font-semibold text-slate-600">
              {req.child.lastNameEn} {req.child.firstNameEn}
            </div>
          )}
        </div>
        <Badge tone={STATUS_TONE[req.status]}>{t(`birth.status_${req.status}`)}</Badge>
      </div>
      <Steps done={requestDone(req.status)} keys={REQUEST_STEPS} />
      {/* Where the request stands comes first (registered: the KIDC, the certificate and its QR); the details follow. */}
      {req.status === 'SUBMITTED' && <p className="mt-3 rounded-lg bg-blue-50 p-3 text-sm text-blue-900" data-testid="portal-submitted">{t('birth.submittedHint')}</p>}
      {req.status === 'AWAITING_RECONFIRMATION' && (
        <div className="mt-3 flex flex-wrap items-center gap-3 rounded-lg bg-amber-50 p-3">
          <p className="min-w-60 flex-1 text-sm text-amber-900">
            {t('birth.reconfirmHint')}
            {req.channel === 'COMMUNE_OFFICE' && <span className="mt-1 block">{t('birth.reconfirmOfficeHint')}</span>}
          </p>
          {req.requestedByYou && <ConfirmWithCamDigiKey userId={userId} label={t('birth.reconfirm')} onConfirm={reconfirm} testid="portal-reconfirm" />}
        </div>
      )}
      {req.status === 'CONFIRMED' && req.kidc && (
        <div className="mt-3 flex flex-wrap items-center gap-4 rounded-lg bg-emerald-50 p-3" data-testid="portal-registered">
          <Kidc id={req.kidc} />
          {req.qrToken && <QRCodeSVG value={`${window.location.origin}/verify?code=${encodeURIComponent(req.qrToken)}`} size={88} level="M" />}
          <div className="flex flex-col gap-1">
            <Link to={`/portal/certificate/${encodeURIComponent(req.kidc)}?as=${encodeURIComponent(userId)}`} className="inline-flex items-center gap-1 font-semibold text-accent underline">
              <FileText className="size-4" /> {t('portal.viewCertificate')}
            </Link>
            {req.qrToken && (
              <Link to={`/verify?code=${encodeURIComponent(req.qrToken)}`} className="inline-flex items-center gap-1 text-sm font-semibold text-accent underline">
                <QrCode className="size-4" /> {t('portal.checkQr')}
              </Link>
            )}
          </div>
        </div>
      )}
      <div className="mt-4">
        <BirthRequestPreview
          req={req}
          onReport={editable ? (field, note) => report.mutate({ field: field as I['ReportMistakeInDto']['field'], note }) : undefined}
          reporting={report.isPending}
          childSlot={editable ? <NamesForm key={`${req.registrationId}:${NAME_KEYS.map((k) => req.child[k]).join('|')}`} req={req} token={token} onSaved={update} /> : undefined}
          fatherSlot={editable && !req.parents.fatherFromNotice ? <FatherIdForm req={req} token={token} onSaved={update} /> : undefined}
        />
      </div>
      {req.status === 'DRAFT_UNSUBMITTED' && editable && (
        <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3">
          {req.canSubmit ? (
            <>
              <p className="min-w-60 flex-1 text-sm text-slate-700">{t('birth.submitHint')}</p>
              <ConfirmWithCamDigiKey userId={userId} label={t('birth.submit')} onConfirm={submit} testid="portal-submit" />
            </>
          ) : (
            <p className="text-sm text-amber-800">{t(openCorrection ? 'birth.waitHospital' : 'birth.notReady')}</p>
          )}
        </div>
      )}
    </article>
  );
}

/** Start: the reference on the slip the hospital gave (BN-…), or, without it, the mother's ID + birth date + hospital. */
function StartRequest({ token, userId, nid, initialRef }: { token: string; userId: string; nid: string | null; initialRef: string }) {
  const { t } = useTranslation();
  const { prefs } = usePrefs();
  const qc = useQueryClient();
  const [ref, setRef] = useState(initialRef);
  const [noSlip, setNoSlip] = useState(false);
  const [match, setMatch] = useState({ motherNid: nid ?? '', birthDate: '', hospitalId: 'H-PP-001' });
  const [problem, setProblem] = useState<{ code: string; days?: number } | null>(null);
  const hospitals = useQuery({ queryKey: ['hospitals'], queryFn: () => call(inst.GET('/moh/hospitals')), enabled: noSlip });
  const start = useMutation({
    mutationFn: (body: { noticeRef?: string; match?: typeof match }) => call(inst.POST('/portal/me/birth-requests', { params: H(token), body })),
    onSuccess: (r) => {
      setProblem(null);
      spotlightWhenReady(`[data-request="${r.registrationId}"]`, 4000, { block: 'start' });
      qc.setQueryData(['portal-request', r.registrationId], r);
      void qc.invalidateQueries({ queryKey: ['portal-requests', userId] });
      toast.success(t('birth.started'));
    },
    onError: (e) => {
      if (isApiError(e) && ['NO_BIRTH_NOTICE', 'NOT_FOUND', 'LATE_REGISTRATION', 'NOTICE_ALREADY_CLAIMED'].includes(e.code)) {
        setProblem({ code: e.code === 'NOT_FOUND' ? 'NO_BIRTH_NOTICE' : e.code, days: (e.details as { daysSinceBirth?: number } | undefined)?.daysSinceBirth });
      } else toastError(e);
    },
  });
  // Presenter remote: the parent types the slip's reference in this pane.
  useRemoteCommand<{ userId: string; noticeRef: string }>('portal.request', async (p) => {
    if (p.userId !== userId) throw new Error(`The portal is signed in as ${userId}, not ${p.userId}`);
    setRef(p.noticeRef);
    spotlight('[data-testid="portal-request-birth"]');
    return start.mutateAsync({ noticeRef: p.noticeRef });
  });
  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-600">{t('birth.startHint')}</p>
      {!noSlip ? (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (ref.trim()) start.mutate({ noticeRef: ref.trim().toUpperCase() });
          }}
        >
          <Field label={t('birth.slipRef')} className="min-w-56 flex-1">
            <Input value={ref} onChange={(e) => setRef(e.target.value.toUpperCase())} placeholder="BN-XXXXXXXX" className="font-mono" data-testid="portal-notice-ref" />
          </Field>
          <Button type="submit" icon={<Send className="size-4" />} loading={start.isPending} disabled={!ref.trim()} data-testid="portal-request-birth">
            {t('birth.start')}
          </Button>
        </form>
      ) : (
        <form
          className="grid gap-2 sm:grid-cols-[1fr_1fr_1.4fr_auto] sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            start.mutate({ match });
          }}
        >
          <Field label={t('fields.motherNid')}>
            <Input value={match.motherNid} onChange={(e) => setMatch((m) => ({ ...m, motherNid: e.target.value.replace(/\D/g, '').slice(0, 9) }))} className="font-mono" />
          </Field>
          <Field label={t('fields.dob')}>
            <Input type="date" value={match.birthDate} onChange={(e) => setMatch((m) => ({ ...m, birthDate: e.target.value }))} required />
          </Field>
          <Field label={t('hospital.hospital')}>
            <Select value={match.hospitalId} onChange={(e) => setMatch((m) => ({ ...m, hospitalId: e.target.value }))}>
              {(hospitals.data ?? []).map((h) => (
                <option key={h.id} value={h.id}>
                  {prefs.lang === 'km' ? h.nameKh : h.name}
                </option>
              ))}
            </Select>
          </Field>
          <Button type="submit" icon={<Send className="size-4" />} loading={start.isPending} disabled={match.motherNid.length !== 9 || !match.birthDate} data-testid="portal-request-match">
            {t('birth.find')}
          </Button>
        </form>
      )}
      <button type="button" className="text-sm font-semibold text-accent underline" onClick={() => setNoSlip((v) => !v)} data-testid="portal-no-slip">
        {t(noSlip ? 'birth.haveSlip' : 'birth.noSlip')}
      </button>
      {problem && (
        <Notice tone={problem.code === 'LATE_REGISTRATION' ? 'warning' : 'info'} title={t(`birth.problem_${problem.code}`)}>
          {t(`birth.problemHint_${problem.code}`, { n: problem.days ?? 0 })}
        </Notice>
      )}
    </div>
  );
}

function BirthRequests({ userId, token, nid }: { userId: string; token: string; nid: string | null }) {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  // Deep links from notifications: ?notice=BN-… (a reminder) prefills the reference, ?request=<id> highlights it.
  const noticeParam = params.get('notice') ?? '';
  const requestParam = params.get('request');
  const q = useQuery({
    queryKey: ['portal-requests', userId],
    queryFn: () => call(inst.GET('/portal/me/birth-requests', { params: H(token) })),
  });
  const requests = q.data?.requests ?? [];
  const qc = useQueryClient();
  // Not 'live' (the preview pulls MOH and GDI over CamDX): refresh when MoI moves a request on — claimed or registered at
  // MOH, or the commune asks for a re-confirmation (notifyCitizen).
  const { subscribe } = useExchange();
  useEffect(
    () =>
      subscribe((row) => {
        if (!REQUEST_CHANGES.test(row.service)) return;
        void qc.invalidateQueries({ queryKey: ['portal-request'] });
        void qc.invalidateQueries({ queryKey: ['portal-requests', userId] });
      }),
    [subscribe, qc, userId],
  );
  const asked = (who: string) => {
    if (who !== userId) throw new Error(`The portal is signed in as ${userId}, not ${who}`);
  };
  const shown = (r: BirthRequest, part?: string) => {
    qc.setQueryData(['portal-request', r.registrationId], r);
    void qc.invalidateQueries({ queryKey: ['portal-requests', userId] });
    spotlightWhenReady(`[data-request="${r.registrationId}"]${part ? ` ${part}` : ''}`, 4000, { block: 'start' });
    return r;
  };
  // Presenter remote: the parent types the child's name, then approves in CamDigiKey (submit or re-confirm).
  useRemoteCommand<{ userId: string; registrationId: string; names: Partial<Names> }>('portal.fixNames', async (p) => {
    asked(p.userId);
    return shown(await call(inst.PATCH('/portal/me/birth-requests/{id}', { params: { ...H(token), path: { id: p.registrationId } }, body: p.names })), '[data-testid="child-name"]');
  });
  useRemoteCommand<{ userId: string; registrationId: string; action: 'submit' | 'reconfirm' }>('portal.confirm', async (p) => {
    asked(p.userId);
    const params = { ...H(token), path: { id: p.registrationId } };
    const body = { assertion: await camDigiKeyAssertion(userId) };
    return shown(
      await call(
        p.action === 'submit'
          ? inst.POST('/portal/me/birth-requests/{id}/submit', { params, body })
          : inst.POST('/portal/me/birth-requests/{id}/reconfirm', { params, body }),
      ),
    );
  });
  return (
    <div className="space-y-4">
      <StartRequest key={noticeParam} token={token} userId={userId} nid={nid} initialRef={noticeParam} />
      {q.isLoading ? (
        <Spinner />
      ) : q.isError ? (
        <Notice tone="error" title={explain(q.error)} />
      ) : (
        requests.map((r) => <BirthRequestSummaryItem key={r.registrationId} id={r.registrationId} token={token} userId={userId} highlight={requestParam === r.registrationId} />)
      )}
      <p className="flex items-center gap-1 text-xs text-slate-500">
        <ShieldCheck className="size-4" /> {t('birth.privacy')}
      </p>
    </div>
  );
}

/** One request from the list: its full preview is fetched (and pulled from MOH and GDI) when it is shown. */
function BirthRequestSummaryItem({ id, token, userId, highlight }: { id: string; token: string; userId: string; highlight: boolean }) {
  const q = useQuery({
    queryKey: ['portal-request', id],
    queryFn: () => call(inst.GET('/portal/me/birth-requests/{id}', { params: { ...H(token), path: { id } } })),
  });
  if (q.isLoading) return <Spinner />;
  if (q.isError || !q.data) return <Notice tone="error" title={explain(q.error)} />;
  return <BirthRequestItem initial={q.data} token={token} userId={userId} highlight={highlight} />;
}

// ── Notifications: a kind and a link only (the portal keeps no personal data) ──
function Notifications({ token, userId }: { token: string; userId: string }) {
  const { t } = useTranslation();
  const { time } = usePrefs();
  const [, setParams] = useSearchParams();
  const interval = useLiveInterval();
  const q = useQuery({ queryKey: ['live', 'portal-notifications', userId], queryFn: () => call(inst.GET('/portal/me/notifications', { params: H(token) })), refetchInterval: interval });
  const read = useMutation({
    mutationFn: (id: string) => call(inst.POST('/portal/me/notifications/{id}/read', { params: { ...H(token), path: { id } } })),
    onSuccess: () => void q.refetch(),
  });
  const items = q.data?.notifications ?? [];
  if (!items.length) return null;
  return (
    <div className="mt-4">
    <h3 className="mb-1 flex items-center gap-1.5 text-sm font-bold text-slate-600">
      <Bell className="size-4" /> {t('birth.notifications')}
    </h3>
    <ul className="divide-y divide-slate-100" data-testid="portal-notifications">
      {items.map((n) => (
        <li key={n.id} className={cx('flex flex-wrap items-center gap-3 py-2', !n.read && 'font-semibold')} data-kind={n.kind}>
          <Bell className={cx('size-4', n.read ? 'text-slate-300' : 'text-accent')} />
          <span className="min-w-48 flex-1">{t(`birth.notif_${n.kind}`)}</span>
          <span className="text-xs text-slate-500">{time(n.createdAt)}</span>
          <Button
            variant="secondary"
            className="text-sm"
            onClick={() => {
              read.mutate(n.id);
              const url = new URL(n.link, window.location.origin);
              setParams((p) => {
                const next = new URLSearchParams(p);
                for (const k of ['notice', 'request', 'confirm', 'school', 'enrol', 'idcard', 'passport', 'correction']) next.delete(k);
                url.searchParams.forEach((v, k) => next.set(k, v));
                return next;
              });
            }}
          >
            {t('birth.open')}
          </Button>
        </li>
      ))}
    </ul>
    </div>
  );
}

// ── My consents: decisions taken, an approved one can be withdrawn ──────────
function Decision({ c, token, onDone }: { c: I['InboxConsentDto']; token: string; onDone: () => void }) {
  const { t, i18n } = useTranslation();
  const { date } = usePrefs();
  const revoke = useMutation({
    mutationFn: () => call(inst.POST('/portal/consent-requests/{id}/revoke', { params: { path: { id: c.id }, ...H(token) } })),
    onSuccess: () => {
      toast.success(t('portal.withdrawn'));
      onDone();
    },
    onError: (e) => toastError(e),
  });
  const approved = c.status === 'APPROVED';
  const revoked = c.status === 'REVOKED';
  const subjectName = i18n.language === 'km' ? (c.subject.nameKh ?? '') : (c.subject.nameLatin ?? '');
  return (
    <li data-testid="portal-decision" data-status={c.status} data-consent={c.id} className={cx('flex items-center gap-2 rounded-lg p-2', approved ? 'bg-emerald-50' : revoked ? 'bg-amber-50' : 'bg-red-50')}>
      {approved ? <CheckCircle2 className="size-4 shrink-0 text-emerald-600" /> : revoked ? <Ban className="size-4 shrink-0 text-amber-700" /> : <XCircle className="size-4 shrink-0 text-red-600" />}
      <span className="min-w-0 flex-1 truncate">
        <b>{t(`membersShort.${c.requesterMember}`)}</b> · {t(`purposes.${c.purpose}`, { defaultValue: c.purpose })} · {subjectName}
        {c.decidedAt && <span className="text-slate-500"> · {date(c.decidedAt)}</span>}
        <span className={cx('ml-1 font-semibold', approved ? 'text-emerald-700' : revoked ? 'text-amber-800' : 'text-red-700')}>
          · {t(approved ? 'portal.statusApproved' : revoked ? 'portal.withdrawnShort' : 'portal.statusRefused')}
        </span>
      </span>
      {approved && c.canRevoke && (
        <Button variant="secondary" className="shrink-0 px-2 py-0.5 text-xs" loading={revoke.isPending} onClick={() => revoke.mutate()} data-testid="portal-revoke">
          {t('portal.withdraw')}
        </Button>
      )}
    </li>
  );
}

function Consents({ inbox, token, onDone }: { inbox: Inbox; token: string; onDone: () => void }) {
  const { t } = useTranslation();
  if (!inbox.recentDecisions.length) return <Empty>{t('portal.consentsEmpty')}</Empty>;
  return (
    <ul className="space-y-1 text-sm">
      {inbox.recentDecisions.map((c) => (
        <Decision key={c.id} c={c} token={token} onDone={onDone} />
      ))}
    </ul>
  );
}

// ── Birth records of the family (getChildren through CamDX) ────────────────
/** MoI moved a birth request on: claimed or registered at MOH, re-confirmed, or the family was notified. */
const REQUEST_CHANGES = /setBirthNoticeStatus|reconfirmBirthRequest|notifyCitizen/;

/** A consent request was made, decided or withdrawn, or a birth waits for confirmation: the inbox may have changed. */
const INBOX_CHANGES = /storeConsentRequest|decideStoredConsent|revokeStoredConsent|registration\.awaiting_parent|confirmRegistration/;

/** A birth record is issued or corrected: the family list may have changed. */
const FAMILY_CHANGES = /^EVENT record\.(created|corrected) \(publish\)$/;

/**
 * Not a 'live' query: reading the family is itself a CamDX message (getChildren), which would invalidate every live
 * query and so call getChildren again. It refreshes only when a record is created or corrected.
 */
function useFamily(userId: string, token: string) {
  const { subscribe } = useExchange();
  const q = useQuery({ queryKey: ['portal-family', userId], queryFn: () => call(inst.GET('/portal/me/family', { params: H(token) })) });
  const { refetch } = q;
  useEffect(() => subscribe((row) => FAMILY_CHANGES.test(row.service) && void refetch()), [subscribe, refetch]);
  return q;
}

interface Person {
  kidc: string;
  nameKh: string;
  nameEn: string;
  dob: string;
  gender: string | null;
  qrToken: string | null;
}
function peopleOf(data: I['FamilyDto'] | undefined): Person[] {
  if (!data) return [];
  return [
    ...(data.self ? [{ kidc: data.self.rootRecordId, nameKh: data.self.nameKh, nameEn: data.self.nameLatin, dob: data.self.dateOfBirth, gender: null, qrToken: null }] : []),
    ...data.children.map((c) => ({ kidc: c.kidc, nameKh: fullNameKh(c), nameEn: fullNameEn(c), dob: c.dob, gender: c.gender, qrToken: c.qrToken })),
  ];
}

/** A link styled as a small button (the document tiles' actions). */
const tileAction = (primary: boolean) =>
  cx(
    'inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-sm font-semibold transition duration-150 hover:-translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-500 motion-reduce:hover:translate-y-0',
    primary ? 'bg-maroon-700 text-white shadow-sm hover:bg-maroon-900' : 'border border-stone-300 bg-white text-ink-900 hover:bg-stone-50',
  );

/** The family's birth records as document tiles: a certificate thumbnail, the name, birth date and sex, and actions. */
function Records({ userId, token }: { userId: string; token: string }) {
  const { t } = useTranslation();
  const q = useFamily(userId, token);
  if (q.isLoading) return <Spinner />;
  if (q.isError) return <Notice tone="error" title={explain(q.error)} />;
  const rows = peopleOf(q.data);
  if (!rows.length) return <Empty>{t('portal.noRecords')}</Empty>;
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {rows.map((p) => (
        <article
          key={p.kidc}
          className="flex gap-4 rounded-2xl border border-stone-200 bg-white p-4 transition duration-150 hover:-translate-y-0.5 hover:shadow-md motion-reduce:hover:translate-y-0"
          data-testid="portal-record"
        >
          <CertificateThumb />
          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate text-lg font-bold text-ink-900" lang="km">
                  {p.nameKh}
                </div>
                <div className="truncate text-sm font-semibold text-ink-600">{p.nameEn}</div>
              </div>
              <Badge tone="slate" className="shrink-0 text-[13px]">
                {p.gender ? t(`common.sex_${p.gender}`) : t('portal.myRecord')}
              </Badge>
            </div>
            <div className="mt-1 text-sm text-ink-600">
              <KhDate date={p.dob} />
            </div>
            <Kidc id={p.kidc} className="mt-1 text-sm" />
            <div className="mt-3 flex flex-wrap gap-2">
              <Link to={`/portal/certificate/${encodeURIComponent(p.kidc)}?as=${encodeURIComponent(userId)}`} className={tileAction(true)} title={t('portal.viewCertificate')}>
                <FileText className="size-4" aria-hidden /> {t('portal.view')}
              </Link>
              {p.qrToken && (
                <Link to={`/verify?code=${encodeURIComponent(p.qrToken)}`} className={tileAction(false)}>
                  <QrCode className="size-4" aria-hidden /> {t('portal.checkQr')}
                </Link>
              )}
            </div>
          </div>
        </article>
      ))}
    </div>
  );
}

// ── Who used my data: the CamDX audit for the person and their children ─────
const actionOf = (service: string): string => {
  if (service.includes('(delivery)')) {
    if (service.includes('consent.decided')) return 'action_deliveryConsent';
    if (service.includes('national_id.issued')) return 'action_deliveryNationalId';
    return service.includes('record.corrected') ? 'action_delivery' : 'action_deliveryOther';
  }
  if (service.includes('(publish)')) return 'action_publish';
  for (const k of ['getRecord', 'getGuardians', 'createConsentRequest', 'getConsentToken', 'registerNationalId']) if (service.endsWith(k)) return `action_${k}`;
  return 'action_other';
};
const memberOf = (client: string) => (client.includes('/') ? client.split('/')[2]! : client);

function DataUse({ userId, token }: { userId: string; token: string }) {
  const { t, i18n } = useTranslation();
  const label = useFieldLabel();
  const { time, date } = usePrefs();
  const interval = useLiveInterval();
  const family = useFamily(userId, token);
  const people = peopleOf(family.data);
  const [subject, setSubject] = useState<string | null>(null);
  const active = subject ?? people[0]?.kidc ?? null;
  const audit = useQuery({
    queryKey: ['live', 'audit', active],
    enabled: !!active,
    queryFn: () => call(gw.GET('/audit', { params: { query: { subject: active! } } })),
    refetchInterval: interval,
  });
  if (family.isLoading) return <Spinner />;
  if (!people.length) return <Empty>{t('portal.noRecords')}</Empty>;
  return (
    <div className="space-y-3" data-testid="portal-data-use">
      <div className="flex flex-wrap gap-1.5">
        {people.map((p) => (
          <button
            key={p.kidc}
            onClick={() => setSubject(p.kidc)}
            aria-pressed={active === p.kidc}
            className={cx(
              'rounded-full px-3 py-1 text-sm font-semibold transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-500',
              active === p.kidc ? 'bg-maroon-700 text-white' : 'bg-stone-100 text-ink-600 hover:bg-stone-200',
            )}
          >
            {i18n.language === 'km' ? p.nameKh : p.nameEn}
          </button>
        ))}
      </div>
      {audit.isLoading ? (
        <Spinner />
      ) : !audit.data?.length ? (
        <Empty />
      ) : (
        <ol className="relative max-h-[28rem] space-y-4 overflow-y-auto py-1 pl-7 pr-1 lg:max-h-none lg:overflow-visible before:absolute before:bottom-2 before:left-[9px] before:top-2 before:w-0.5 before:rounded-full before:bg-stone-200">
          {[...audit.data].reverse().map((a) => {
            const ok = ['OK', 'DELIVERED', 'ACCEPTED'].includes(a.status);
            return (
              <li key={a.id} className="relative">
                <span aria-hidden className={cx('absolute -left-[23px] top-1.5 size-3 rounded-full ring-4 ring-white', ok ? 'bg-emerald-500' : 'bg-red-500')} />
                <div className="text-[13px] text-ink-600 tabular-nums">
                  {date(a.createdAt)} · {time(a.createdAt)}
                </div>
                <div className="text-sm text-ink-900">
                  <b className="font-bold">{t(`membersShort.${memberOf(a.client)}`)}</b> {t(`portal.${actionOf(a.service)}`)} {ok ? <Chip tone="green">{t('portal.allowed')}</Chip> : <Chip tone="red">{t('portal.refused')}</Chip>}
                </div>
                {!ok && a.detail && <div className="text-xs text-red-700">{i18n.exists(`errors.${a.detail}`) ? t(`errors.${a.detail}`) : a.detail}</div>}
                {a.fieldsReturned.length > 0 && (
                  <div className="mt-0.5 flex flex-wrap gap-1">
                    {a.fieldsReturned
                      .filter((f) => f !== 'rootRecordId')
                      .map((f) => (
                        <Chip key={f}>{label(f)}</Chip>
                      ))}
                  </div>
                )}
                {a.purpose && <div className="text-xs text-ink-600">{i18n.exists(`purposes.${a.purpose}`) ? t(`purposes.${a.purpose}`) : a.purpose}</div>}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

// ── The signed-in person's ID card (getIdCard through CamDX) ───────────────
function MyIdCard({ userId, token }: { userId: string; token: string }) {
  const { t } = useTranslation();
  const label = useFieldLabel();
  const q = useQuery({ queryKey: ['portal-id-card', userId], queryFn: () => call(inst.GET('/portal/me/id-card', { params: H(token) })) });
  if (q.isLoading) return <Spinner />;
  if (q.isError) return <Notice tone="error" title={explain(q.error)} />;
  if (!q.data?.card) return <Empty>{t('portal.noIdCard')}</Empty>;
  const outdated = q.data.card.outdatedFields ?? [];
  return (
    <div className="space-y-3">
      {/* A birth-record correction changed what is printed: the card stays valid until it is replaced at the ID office. */}
      {outdated.length > 0 && (
        <div data-testid="id-card-outdated">
          <Notice tone="warning" title={t('correctionFollowUp.cardTitle')}>
            {t('correctionFollowUp.cardText', { fields: outdated.map((f) => label(f)).join(', ') })}
          </Notice>
        </div>
      )}
      <NationalIdCard card={q.data.card} />
    </div>
  );
}

/** The portal's empty state: a small gold lotus with the line below it. */
function Empty({ children, className }: { children?: ReactNode; className?: string }) {
  const { t } = useTranslation();
  return <PortalEmpty className={className}>{children ?? t('common.empty')}</PortalEmpty>;
}

// ── The signed-in person: who they are; the sections are in the sticky sub-nav ──
/** The page's sections, in page order (main column, then the aside): the sub-nav's tabs. */
const SECTIONS = [
  { id: 'for-you', icon: Inbox, key: 'portal.forYou' },
  { id: 'request', icon: Send, key: 'portal.requestOnline' },
  { id: 'registrations', icon: Baby, key: 'portal.registrations' },
  { id: 'records', icon: FileText, key: 'portal.records' },
  { id: 'corrections', icon: PenLine, key: 'correctionRequest.title' },
  { id: 'school', icon: GraduationCap, key: 'school.myApplications' },
  { id: 'idcards', icon: IdCard, key: 'idApply.title' },
  { id: 'passport', icon: Plane, key: 'passport.title' },
  { id: 'id-card', icon: IdCard, key: 'portal.idCard' },
  { id: 'consents', icon: ShieldCheck, key: 'portal.consentsTitle' },
  { id: 'data-use', icon: History, key: 'portal.dataUseTitle' },
] as const;

function AccountHeader({ user, onSignOut }: { user: { nameKh: string; nameLatin: string; nid: string | null }; waiting: number; onSignOut: () => void }) {
  const { t } = useTranslation();
  const { prefs } = usePrefs();
  return (
    <section className="rr-rise relative overflow-hidden rounded-[20px] bg-gradient-to-br from-maroon-900 to-maroon-700 p-6 text-white shadow-xl shadow-maroon-900/20 sm:p-8" data-testid="portal-account">
      <KbachPattern className="text-gold-500" opacity={0.06} />
      <KbachCorner corner="tr" size={56} className="absolute right-3 top-3 hidden text-gold-300 sm:block" />
      <KbachCorner corner="bl" size={56} className="absolute bottom-3 left-3 hidden text-gold-300 sm:block" />
      <div className="relative flex flex-wrap items-center gap-5 sm:px-8">
        {/* On a phone the name and the badge get the whole width: no avatar, sign-out in the corner. */}
        <div className="hidden size-16 shrink-0 place-items-center rounded-full bg-white text-2xl font-bold text-maroon-700 shadow-sm ring-4 ring-gold-300/60 sm:grid">{user.nameLatin.slice(0, 1)}</div>
        <div className="min-w-0 flex-1">
          <div className={cx('pr-12 leading-relaxed text-gold-50 sm:pr-0', prefs.lang === 'km' ? 'font-moul text-base' : 'text-lg font-bold')}>{t('portal.welcome')}</div>
          <KbachDivider size={140} className="my-1 text-gold-300" />
          <div className="truncate font-koulen text-3xl leading-snug sm:text-4xl" lang="km">
            {user.nameKh}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-white/85 tabular-nums">
            <span className="font-semibold tracking-wide">{user.nameLatin}</span>
            {user.nid && <span className="font-mono">ID {user.nid}</span>}
          </div>
          <div
            className="mt-3 inline-flex items-center gap-1.5 rounded-2xl border border-gold-500 bg-gold-50 px-3 py-1 text-[13px] font-semibold text-maroon-900 sm:rounded-full"
            title={t('portal.verifiedHint')}
          >
            <BadgeCheck className="size-4" aria-hidden /> {t('portal.verified')}
          </div>
        </div>
        <button
          onClick={onSignOut}
          aria-label={t('portal.signOut')}
          className="absolute right-0 top-0 inline-flex shrink-0 items-center gap-1.5 self-start rounded-xl border border-white/40 px-3 py-1.5 text-sm font-semibold transition duration-150 hover:-translate-y-px hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-300 motion-reduce:hover:translate-y-0 sm:static"
        >
          <LogOut className="size-4" /> <span className="hidden sm:inline">{t('portal.signOut')}</span>
        </button>
      </div>
    </section>
  );
}

// ── Page ────────────────────────────────────────────────────────────────────
const title = (Icon: typeof Inbox, text: string, count?: number) => (
  <span className="flex items-center gap-3">
    <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-xl bg-gold-50 text-ink-900 ring-1 ring-gold-300/70">
      <Icon className="size-5" />
    </span>
    {text}
    {!!count && <span className="grid size-6 place-items-center rounded-full bg-maroon-700 text-xs text-white">{count}</span>}
  </span>
);

export default function Portal() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const userId = params.get('as');
  const session = usePortalSession(userId);
  const token = session.data?.token;
  const user = session.data?.user;
  const qc = useQueryClient();
  const interval = useLiveInterval();
  // Not 'live': reading the inbox is itself CamDX traffic (consents and confirmations are kept at MoI), so refreshing
  // it on every message would loop. It refreshes on the messages that change it (polling mode: on its interval).
  const inbox = useQuery({
    queryKey: ['portal-inbox', userId],
    enabled: !!token,
    queryFn: () => call(inst.GET('/portal/me/inbox', { params: H(token!) })),
    refetchInterval: interval,
  });
  const { subscribe } = useExchange();
  const refetchInbox = inbox.refetch;
  useEffect(() => subscribe((row) => INBOX_CHANGES.test(row.service) && void refetchInbox()), [subscribe, refetchInbox]);
  const refresh = () => {
    void inbox.refetch();
    void qc.invalidateQueries({ queryKey: ['portal-family', userId] });
  };

  // A demo reset wipes the portal sessions: sign in again transparently.
  useEffect(() => {
    if (isApiError(inbox.error) && inbox.error.status === 401 && userId) {
      forgetPortalSession(userId);
      void qc.invalidateQueries({ queryKey: ['portal-session', userId] });
    }
  }, [inbox.error, userId, qc]);

  // Flow 2: the school's QR opens the portal on its form (?enrol=EF-…); a school's answer links to ?school=<application>.
  const enrolForm = params.get('enrol');
  const schoolParam = params.get('school');
  const requestParam = params.get('request');
  // Flow 3: ?idcard=<KIDC> opens the application for that child; ?idcard=status (a notification) shows the applications.
  const idcardParam = params.get('idcard');
  // Flow 4: ?passport=status (a notification from the passport office) shows the passport section.
  const passportParam = params.get('passport');
  // Flow 5: ?correction=status (the commune's answer to a correction request) shows the corrections section.
  const correctionParam = params.get('correction');
  const openIdCard = (kidc: string | null) => {
    const next = new URLSearchParams(params);
    if (kidc) next.set('idcard', kidc);
    else next.delete('idcard');
    setParams(next, { replace: true });
  };
  // Opened from a school's QR, or from a school's answer: bring that part of the page into view once it is there.
  useEffect(() => {
    if (!token) return;
    if (enrolForm) spotlightWhenReady('[data-testid="school-enrol-form"]', 6000, { block: 'start' });
    else if (schoolParam) spotlightWhenReady('[data-testid="school-applications"]', 6000, { block: 'start' });
    else if (requestParam) spotlightWhenReady(`[data-request="${requestParam}"]`, 8000, { block: 'start' });
    else if (idcardParam) spotlightWhenReady(idcardParam === 'status' ? '[data-testid="id-cards"]' : '[data-testid="id-apply-form"]', 8000, { block: 'start' });
    else if (passportParam) spotlightWhenReady('[data-testid="passport"]', 8000, { block: 'start' });
    else if (correctionParam) spotlightWhenReady('[data-testid="correction-requests"]', 8000, { block: 'start' });
  }, [token, enrolForm, schoolParam, requestParam, idcardParam, passportParam, correctionParam]);
  const closeParam = (k: string) => {
    const next = new URLSearchParams(params);
    next.delete(k);
    setParams(next, { replace: true });
  };
  const setAs = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set('as', id);
    else next.delete('as');
    setParams(next, { replace: true });
  };
  const signOut = () => {
    if (token) void call(inst.POST('/portal/me/sign-out', { params: H(token) })).catch(() => undefined);
    if (userId) {
      forgetPortalSession(userId);
      qc.removeQueries({ queryKey: ['portal-session', userId] });
    }
    setAs(null);
  };
  const waiting = (inbox.data?.consents.length ?? 0) + (inbox.data?.registrations.filter((r) => r.status === 'PENDING').length ?? 0);

  return (
    <Shell inst="portal" title={t('screens.portal')}>
      {!userId ? (
        <>
          {enrolForm && (
            <div className="mx-auto mb-4 max-w-5xl">
              <Notice tone="info" title={t('school.signInToEnrol')} />
            </div>
          )}
          <SignIn onPick={setAs} />
        </>
      ) : session.isLoading ? (
        <Spinner />
      ) : session.isError || !token || !user ? (
        <Notice tone="error" title={explain(session.error)} />
      ) : (
        <div className="space-y-6">
          {/* A direct child of the page column, so it can stay stuck under the header the whole way down. */}
          <PortalSubNav
            className={IS_EMBEDDED ? '-mt-3' : '-mt-6'}
            label={t('portal.sections')}
            items={SECTIONS.map((x) => ({ id: x.id, icon: x.icon, label: t(x.key), count: x.id === 'for-you' ? waiting : undefined }))}
          />
          <AccountHeader user={user} waiting={waiting} onSignOut={signOut} />

          <div className="grid items-start gap-6 lg:grid-cols-12">
            <div className="min-w-0 space-y-6 lg:col-span-8">
              {enrolForm && (
                <div id="enrol" className="scroll-mt-4">
                  <Card title={title(GraduationCap, t('school.enrolTitle'))} className="border-emerald-300 ring-1 ring-emerald-200">
                    <SchoolEnrolmentForm formId={enrolForm} token={token} userId={userId} onClose={() => closeParam('enrol')} />
                  </Card>
                </div>
              )}
              <div id="for-you" className="scroll-mt-4">
                <Card title={title(Inbox, t('portal.forYou'), waiting)}>
                  {/* The suggestion first; the generic empty line is hidden while there is one (styles.css). */}
                  <div className="portal-foryou space-y-3">
                    <IdCardReminder token={token} userId={userId} onApply={openIdCard} />
                    {inbox.isLoading ? <Spinner /> : inbox.isError ? <Notice tone="error" title={explain(inbox.error)} /> : <Waiting inbox={inbox.data!} token={token} onDone={refresh} />}
                    <Notifications token={token} userId={userId} />
                  </div>
                </Card>
              </div>

              <div id="request" className="scroll-mt-4">
                <Card title={title(Send, t('portal.requestOnline'))} className="border-accent/40 ring-1 ring-accent/10">
                  <BirthRequests userId={userId} token={token} nid={user.nid} />
                </Card>
              </div>

              <div id="registrations" className="scroll-mt-4">
                <Card title={title(Baby, t('portal.registrations'))}>
                  {inbox.isLoading ? <Spinner /> : inbox.isError ? <Notice tone="error" title={explain(inbox.error)} /> : <Registrations userId={userId} regs={inbox.data?.registrations ?? []} token={token} onDone={refresh} />}
                </Card>
              </div>

              <div id="records" className="scroll-mt-4">
                <Card title={title(FileText, t('portal.records'))}>
                  <Records userId={userId} token={token} />
                </Card>
              </div>

              <div id="corrections" className="scroll-mt-4">
                <Card title={title(PenLine, t('correctionRequest.title'))}>
                  <Corrections token={token} userId={userId} />
                </Card>
              </div>

              <div id="school" className="scroll-mt-4">
                <Card title={title(GraduationCap, t('school.myApplications'))}>
                  <SchoolApplications token={token} userId={userId} highlight={schoolParam} />
                </Card>
              </div>

              <div id="idcards" className="scroll-mt-4">
                <Card title={title(IdCard, t('idApply.title'))}>
                  <IdCards token={token} userId={userId} openFor={idcardParam && idcardParam !== 'status' ? idcardParam : null} onOpen={openIdCard} />
                </Card>
              </div>

              <div id="passport" className="scroll-mt-4">
                <Card title={title(Plane, t('passport.title'))}>
                  <Passport token={token} userId={userId} />
                </Card>
              </div>
            </div>

            <aside className="portal-aside min-w-0 space-y-6 lg:col-span-4">
              <div id="id-card" className="scroll-mt-4">
                <Card title={title(IdCard, t('portal.idCard'))}>
                  <MyIdCard userId={userId} token={token} />
                </Card>
              </div>
              <div id="consents" className="scroll-mt-4">
                <Card title={title(ShieldCheck, t('portal.consentsTitle'))}>
                  {inbox.isLoading ? <Spinner /> : inbox.isError ? <Notice tone="error" title={explain(inbox.error)} /> : <Consents inbox={inbox.data!} token={token} onDone={refresh} />}
                </Card>
              </div>
              <div id="data-use" className="scroll-mt-4">
                <Card title={title(History, t('portal.dataUseTitle'))}>
                  <DataUse userId={userId} token={token} />
                </Card>
              </div>
            </aside>
          </div>
        </div>
      )}
    </Shell>
  );
}
