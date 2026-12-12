import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Ban,
  Baby,
  BadgeCheck,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  FileText,
  History,
  IdCard,
  Inbox,
  Info,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  QrCode,
  RefreshCw,
  Send,
  ShieldCheck,
  Smartphone,
  XCircle,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { call, gw, inst, isApiError, type I } from '../api/client';
import { explain, toastError } from '../lib/errors';
import { fullNameEn, fullNameKh, useFieldLabel } from '../lib/fields';
import { forgetPortalSession, openPortalSession, portalHeader, usePortalSession } from '../lib/portal';
import { usePrefs } from '../lib/prefs';
import { useDemoUsers } from '../lib/queries';
import { useRemoteCommand } from '../lib/remote';
import { spotlight } from '../lib/spotlight';
import { useExchange, useLiveInterval } from '../realtime/ExchangeProvider';
import { NationalIdCard } from '../ui/IdCard';
import { Shell } from '../ui/Shell';
import { KhDate, Kidc } from '../ui/widgets';
import { Badge, Button, Card, Chip, Empty, Field, Input, IssueLine, Notice, Spinner, cx } from '../ui/ui';

/**
 * Citizen portal: the government's online service for people, a CamDX member of its own. People sign in with
 * CamDigiKey, which only proves who they are (eKYC); the portal keeps its own session. Here they ask for birth
 * certificates, confirm birth registrations, approve or refuse requests to use their family's data (the portal signs
 * the consent), withdraw a consent, and see who used the data.
 */

const H = portalHeader;

// ── Sign in: Login with CamDigiKey (QR code + 6-digit code, approved on the phone) ──
const PORTAL_CLIENT = 'Citizen portal';

function LoginWithCamDigiKey({ onSignedIn }: { onSignedIn: (userId: string) => void }) {
  const { t } = useTranslation();
  const { n } = usePrefs();
  const qc = useQueryClient();
  const [requestId, setRequestId] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const open = useMutation({
    mutationFn: () => call(inst.POST('/camdigikey/login-requests', { body: { client: PORTAL_CLIENT } })),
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
  // CamDigiKey hands over who the holder is (a signed identity assertion); the portal opens its own session with it.
  useEffect(() => {
    if (r?.status !== 'APPROVED' || !r.identityAssertion || handedOver.current === r.requestId) return;
    handedOver.current = r.requestId;
    openPortalSession(r.identityAssertion).then(
      (s) => {
        qc.setQueryData(['portal-session', s.user.id], s);
        toast.success(t('portal.signedIn', { name: s.user.nameLatin }));
        onSignedIn(s.user.id);
      },
      (e: unknown) => toastError(e),
    );
  }, [r, qc, onSignedIn, t]);
  useEffect(() => {
    if (!requestId) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [requestId]);

  if (!requestId || !r) {
    return (
      <div className="space-y-4">
        <p className="text-sm text-slate-600">{t('portal.signInHint')}</p>
        <Button className="w-full !bg-[#1e3a8a] py-3 text-base" icon={<KeyRound className="size-5" />} loading={open.isPending || (!!requestId && poll.isLoading)} onClick={() => open.mutate()} data-testid="portal-login-cdk">
          {t('portal.signIn')}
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

function SignIn({ onPick }: { onPick: (userId: string) => void }) {
  const { t } = useTranslation();
  const { n } = usePrefs();
  const users = useDemoUsers();
  const [demo, setDemo] = useState(false);
  return (
    <div className="mx-auto grid max-w-5xl gap-6 md:grid-cols-[1.1fr_1fr]">
      <section className="rounded-2xl bg-accent p-8 text-white shadow-sm">
        <h2 className="font-display text-3xl font-bold leading-tight">{t('portal.heroTitle')}</h2>
        <p className="mt-3 text-white/90">{t('portal.heroText')}</p>
        <ul className="mt-6 space-y-2 text-sm">
          {(['heroPoint1', 'heroPoint2', 'heroPoint3'] as const).map((k) => (
            <li key={k} className="flex items-start gap-2">
              <Check className="mt-0.5 size-4 shrink-0" /> {t(`portal.${k}`)}
            </li>
          ))}
        </ul>
      </section>
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm" data-testid="portal-sign-in">
        <h3 className="mb-3 flex items-center gap-2 font-display text-xl font-bold">
          <KeyRound className="size-5 text-[#1e3a8a]" /> {t('portal.signInTitle')}
        </h3>
        <LoginWithCamDigiKey onSignedIn={onPick} />
        <div className="mt-5 border-t border-slate-100 pt-3">
          <button onClick={() => setDemo((d) => !d)} className="text-xs font-semibold text-slate-500 underline" data-testid="portal-demo-toggle">
            {t('portal.demoShortcut')}
          </button>
          {demo &&
            (users.isLoading ? (
              <Spinner />
            ) : users.isError ? (
              <Notice tone="error" title={explain(users.error)} />
            ) : (
              <ul className="mt-2 space-y-1.5">
                {(users.data ?? []).map((u) => (
                  <li key={u.id}>
                    <button onClick={() => onPick(u.id)} className="flex w-full items-center gap-3 rounded-lg border border-slate-200 p-2 text-left text-sm hover:border-[#1e3a8a] hover:bg-[#dbeafe]">
                      <div className="grid size-7 place-items-center rounded-full bg-[#1e3a8a] text-xs font-bold text-white">{u.nameLatin.slice(0, 1)}</div>
                      <div className="min-w-0 flex-1 truncate">
                        <b>{u.nameKh}</b> · {u.nameLatin} · {t('common.years', { n: n(u.age) })}
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            ))}
        </div>
      </section>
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
  if (!regs.length && !inbox.consents.length) return <Empty>{t('portal.waitingEmpty')}</Empty>;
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
/** A request made in the portal: the hospital's notice stays at MoH until the parent asks. */
const REQUEST_STEPS = ['stepRequested', 'stepChecked', 'stepConfirm', 'stepRegistered'] as const;

function Steps({ done, keys = STEPS }: { done: number; keys?: readonly string[] }) {
  const { t } = useTranslation();
  return (
    <ol className="mt-3 grid grid-cols-4 gap-1 text-center text-xs">
      {keys.map((k, i) => (
        <li key={k} className="flex flex-col items-center gap-1">
          <span
            className={cx(
              'grid size-7 place-items-center rounded-full border-2 font-bold',
              i < done ? 'border-emerald-600 bg-emerald-600 text-white' : i === done ? 'border-accent bg-accent-soft text-accent' : 'border-slate-200 text-slate-400',
            )}
          >
            {i < done ? <Check className="size-4" /> : i + 1}
          </span>
          <span className={cx('leading-tight', i === done ? 'font-bold text-accent' : 'text-slate-600')}>{t(`portal.${k}`)}</span>
        </li>
      ))}
    </ol>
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

function Registrations({ userId, regs, token, onDone }: { userId: string; regs: I['InboxRegistrationDto'][]; token: string; onDone: () => void }) {
  const { t } = useTranslation();
  if (!regs.length) return <Empty>{t('portal.noRegistrations')}</Empty>;
  return (
    <div className="space-y-3">
      {regs.map((r) => {
        const pending = r.status === 'PENDING';
        return (
          <article key={r.registrationId} className="rounded-xl border border-slate-200 p-4" data-testid="portal-registration">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div className="text-xs font-semibold uppercase text-slate-500">{t(r.confirmerRole === 'SUBJECT' ? 'portal.ownRegistration' : 'portal.childRegistration')}</div>
                <div className="text-lg font-bold" lang="km">
                  {r.child.nameKh}
                </div>
                <div className="font-semibold text-slate-600">{r.child.nameEn}</div>
                <div className="text-sm">
                  {t(`common.sex_${r.child.gender}`)} · <KhDate date={r.child.dob} />
                </div>
              </div>
              <Badge tone={pending ? 'amber' : 'green'}>{t(pending ? 'portal.statusPending' : 'portal.statusRegistered')}</Badge>
            </div>
            <Steps done={pending ? 2 : 4} />
            {pending ? (
              <ConfirmHere registrationId={r.registrationId} canConfirm token={token} onDone={onDone} />
            ) : (
              r.kidc && (
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <Kidc id={r.kidc} />
                  <Link to={`/portal/certificate/${encodeURIComponent(r.kidc)}?as=${encodeURIComponent(userId)}`} className="inline-flex items-center gap-1 font-semibold text-accent underline">
                    <FileText className="size-4" /> {t('portal.viewCertificate')}
                  </Link>
                </div>
              )
            )}
          </article>
        );
      })}
    </div>
  );
}

// ── Request a birth certificate online (portal → CamDX → MoI, which pulls the notice from MoH) ──
type BirthRequest = I['BirthRequestDto'];
type Names = Pick<BirthRequest, 'lastNameKh' | 'firstNameKh' | 'lastNameEn' | 'firstNameEn'>;
const NAME_KEYS = ['lastNameKh', 'firstNameKh', 'lastNameEn', 'firstNameEn'] as const;
const requestDone = (status: string) => (status === 'CONFIRMED' ? 4 : status === 'AWAITING_PARENT' ? 2 : 1);

/** The parent who asked fixes the child's names while the commune is still checking (same rules as the clerk). */
function NamesForm({ req, token, userId, onDone }: { req: BirthRequest; token: string; userId: string; onDone: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [names, setNames] = useState<Names>(() => Object.fromEntries(NAME_KEYS.map((k) => [k, req[k]])) as Names);
  const [issues, setIssues] = useState<I['ValidationIssueDto'][]>(req.issues);
  const save = useMutation({
    mutationFn: () => {
      const changed = Object.fromEntries(NAME_KEYS.filter((k) => names[k].trim() !== req[k]).map((k) => [k, names[k].trim()]));
      return call(inst.PATCH('/portal/me/birth-requests/{id}', { params: { ...H(token), path: { id: req.registrationId } }, body: changed }));
    },
    onSuccess: (r) => {
      setIssues(r.issues);
      toast.success(t('portal.namesSaved'));
      void qc.invalidateQueries({ queryKey: ['portal-requests', userId] });
      onDone();
    },
    onError: (e) => {
      const found = isApiError(e) ? (e.details as { issues?: I['ValidationIssueDto'][] } | undefined)?.issues : undefined;
      if (found) setIssues(found.filter((i) => (NAME_KEYS as readonly string[]).includes(i.field)));
      else toastError(e);
    },
  });
  const issuesOf = (k: string) => issues.filter((i) => i.field === k);
  return (
    <form
      className="mt-3 grid gap-3 rounded-lg bg-slate-50 p-3 sm:grid-cols-2"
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
      <div className="flex gap-2 sm:col-span-2">
        <Button type="submit" loading={save.isPending} data-testid="portal-names-save">
          {t('portal.saveNames')}
        </Button>
        <Button type="button" variant="secondary" onClick={onDone}>
          {t('portal.cancel')}
        </Button>
      </div>
    </form>
  );
}

function BirthRequestItem({ req, token, userId, canConfirm, onConfirmed }: { req: BirthRequest; token: string; userId: string; canConfirm: boolean; onConfirmed: () => void }) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  return (
    <article className="rounded-xl border border-slate-200 p-4" data-testid="portal-request" data-request={req.registrationId}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="text-xs font-semibold uppercase text-slate-500">{t(req.requestedByYou ? 'portal.requestedByYou' : 'portal.requestedByOther')}</div>
          <div className="text-lg font-bold" lang="km">
            {req.lastNameKh} {req.firstNameKh}
          </div>
          <div className="font-semibold text-slate-600">
            {req.lastNameEn} {req.firstNameEn}
          </div>
          <div className="text-sm">
            {t(`common.sex_${req.gender}`)} · <KhDate date={req.dob} />
          </div>
          <div className="text-sm text-slate-600" lang="km">
            {t('portal.registeredBy')} {req.commune.nameKh}
          </div>
        </div>
        <Badge tone={req.status === 'CONFIRMED' ? 'green' : req.status === 'AWAITING_PARENT' ? 'amber' : 'blue'}>
          {t(req.status === 'CONFIRMED' ? 'portal.statusRegistered' : req.status === 'AWAITING_PARENT' ? 'portal.statusPending' : 'portal.statusChecking')}
        </Badge>
      </div>
      <Steps done={requestDone(req.status)} keys={REQUEST_STEPS} />
      {req.status === 'DRAFT' && (
        <div className="mt-3 rounded-lg bg-blue-50 p-3 text-sm text-blue-900">
          <p>{t('portal.checkingHint')}</p>
          {req.parentEditedAt && <p className="mt-1 font-semibold">{t('portal.namesEdited')}</p>}
          {!editing && req.issues.map((i) => <IssueLine key={i.code + i.field} issue={i} />)}
          {req.canEditNames && !editing && (
            <Button variant="secondary" className="mt-2" onClick={() => setEditing(true)} data-testid="portal-names-edit">
              {t('portal.fixNames')}
            </Button>
          )}
        </div>
      )}
      {editing && <NamesForm req={req} token={token} userId={userId} onDone={() => setEditing(false)} />}
      {req.status === 'AWAITING_PARENT' && <ConfirmHere registrationId={req.registrationId} canConfirm={canConfirm} token={token} onDone={onConfirmed} />}
      {req.status === 'CONFIRMED' && req.kidc && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Kidc id={req.kidc} />
          <Link to={`/portal/certificate/${encodeURIComponent(req.kidc)}?as=${encodeURIComponent(userId)}`} className="inline-flex items-center gap-1 font-semibold text-accent underline">
            <FileText className="size-4" /> {t('portal.viewCertificate')}
          </Link>
        </div>
      )}
    </article>
  );
}

function BirthRequests({ userId, token, inbox, onConfirmed }: { userId: string; token: string; inbox: Inbox | undefined; onConfirmed: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [noNotice, setNoNotice] = useState(false);
  // Not polled: each read is a CamDX message. It is read again when the commune moves a request on (the confirmations
  // in the inbox change) and after the parent acts.
  const changes = (inbox?.registrations ?? []).map((r) => r.registrationId + r.status).join(',');
  const toConfirm = new Set((inbox?.registrations ?? []).filter((r) => r.status === 'PENDING').map((r) => r.registrationId));
  const q = useQuery({
    queryKey: ['portal-requests', userId, changes],
    queryFn: () => call(inst.GET('/portal/me/birth-requests', { params: H(token) })),
  });
  const ask = useMutation({
    mutationFn: () => call(inst.POST('/portal/me/birth-requests', { params: H(token) })),
    onSuccess: (r) => {
      setNoNotice(false);
      qc.setQueryData(['portal-requests', userId, changes], r);
      toast.success(t('portal.requestSent'));
    },
    onError: (e) => {
      if (isApiError(e) && e.code === 'NO_BIRTH_NOTICE') setNoNotice(true);
      else toastError(e);
    },
  });
  // Presenter remote: the parent presses "Request" in this pane.
  useRemoteCommand<{ userId: string }>('portal.request', async (p) => {
    if (p.userId !== userId) throw new Error(`The portal is signed in as ${userId}, not ${p.userId}`);
    spotlight('[data-testid="portal-request-birth"]');
    return ask.mutateAsync();
  });
  // Presenter remote: the parent who asked fixes the names in this pane.
  useRemoteCommand<{ userId: string; registrationId: string; names: Partial<Names> }>('portal.fixNames', async (p) => {
    if (p.userId !== userId) throw new Error(`The portal is signed in as ${userId}, not ${p.userId}`);
    spotlight(`[data-request="${p.registrationId}"]`);
    const r = await call(inst.PATCH('/portal/me/birth-requests/{id}', { params: { ...H(token), path: { id: p.registrationId } }, body: p.names }));
    await qc.invalidateQueries({ queryKey: ['portal-requests', userId] });
    toast.success(t('portal.namesSaved'));
    return r;
  });
  const requests = q.data?.requests ?? [];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-60 flex-1 text-sm text-slate-600">{t('portal.requestOnlineHint')}</p>
        <Button icon={<Send className="size-4" />} loading={ask.isPending} onClick={() => ask.mutate()} data-testid="portal-request-birth">
          {t('portal.requestButton')}
        </Button>
      </div>
      {noNotice && (
        <Notice tone="info" title={t('portal.noNotice')}>
          {t('portal.noNoticeHint')}
        </Notice>
      )}
      {q.isLoading ? (
        <Spinner />
      ) : q.isError ? (
        <Notice tone="error" title={explain(q.error)} />
      ) : (
        requests.map((r) => <BirthRequestItem key={r.registrationId} req={r} token={token} userId={userId} canConfirm={toConfirm.has(r.registrationId)} onConfirmed={onConfirmed} />)
      )}
      <p className="flex items-center gap-1 text-xs text-slate-500">
        <ShieldCheck className="size-4" /> {t('portal.privacy')}
      </p>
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

function Records({ userId, token }: { userId: string; token: string }) {
  const { t } = useTranslation();
  const q = useFamily(userId, token);
  if (q.isLoading) return <Spinner />;
  if (q.isError) return <Notice tone="error" title={explain(q.error)} />;
  const rows = peopleOf(q.data);
  if (!rows.length) return <Empty>{t('portal.noRecords')}</Empty>;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {rows.map((p) => (
        <article key={p.kidc} className="rounded-xl border border-slate-200 p-4" data-testid="portal-record">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="truncate text-lg font-bold" lang="km">
                {p.nameKh}
              </div>
              <div className="truncate font-semibold text-slate-600">{p.nameEn}</div>
              <div className="text-sm">
                <KhDate date={p.dob} />
              </div>
            </div>
            <Badge tone="accent">{p.gender ? t(`common.sex_${p.gender}`) : t('portal.myRecord')}</Badge>
          </div>
          <Kidc id={p.kidc} className="mt-2 text-sm" />
          <div className="mt-3 flex flex-wrap gap-3 text-sm">
            <Link to={`/portal/certificate/${encodeURIComponent(p.kidc)}?as=${encodeURIComponent(userId)}`} className="inline-flex items-center gap-1 font-semibold text-accent underline">
              <FileText className="size-4" /> {t('portal.viewCertificate')}
            </Link>
            {p.qrToken && (
              <Link to={`/verify?code=${encodeURIComponent(p.qrToken)}`} className="inline-flex items-center gap-1 font-semibold text-accent underline">
                <QrCode className="size-4" /> {t('portal.checkQr')}
              </Link>
            )}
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
      <div className="flex flex-wrap gap-1">
        {people.map((p) => (
          <button key={p.kidc} onClick={() => setSubject(p.kidc)} className={cx('rounded-full px-3 py-1 text-sm font-semibold', active === p.kidc ? 'bg-accent text-white' : 'bg-slate-100')}>
            {i18n.language === 'km' ? p.nameKh : p.nameEn}
          </button>
        ))}
      </div>
      {audit.isLoading ? (
        <Spinner />
      ) : !audit.data?.length ? (
        <Empty />
      ) : (
        <ol className="relative max-h-96 space-y-2 overflow-y-auto border-l-2 border-slate-200 pl-4">
          {[...audit.data].reverse().map((a) => {
            const ok = ['OK', 'DELIVERED', 'ACCEPTED'].includes(a.status);
            return (
              <li key={a.id} className="relative">
                <span className={cx('absolute -left-[23px] top-1.5 size-3 rounded-full ring-2 ring-white', ok ? 'bg-emerald-500' : 'bg-red-500')} />
                <div className="text-xs text-slate-500">
                  {date(a.createdAt)} · {time(a.createdAt)}
                </div>
                <div className="text-sm">
                  <b>{t(`membersShort.${memberOf(a.client)}`)}</b> {t(`portal.${actionOf(a.service)}`)} {ok ? <Chip tone="green">{t('portal.allowed')}</Chip> : <Chip tone="red">{t('portal.refused')}</Chip>}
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
                {a.purpose && <div className="text-xs text-slate-500">{i18n.exists(`purposes.${a.purpose}`) ? t(`purposes.${a.purpose}`) : a.purpose}</div>}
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
  const q = useQuery({ queryKey: ['portal-id-card', userId], queryFn: () => call(inst.GET('/portal/me/id-card', { params: H(token) })) });
  if (q.isLoading) return <Spinner />;
  if (q.isError) return <Notice tone="error" title={explain(q.error)} />;
  if (!q.data?.card) return <Empty>{t('portal.noIdCard')}</Empty>;
  return <NationalIdCard card={q.data.card} />;
}

// ── Page ────────────────────────────────────────────────────────────────────
const title = (Icon: typeof Inbox, text: string, count?: number) => (
  <span className="flex items-center gap-2">
    <Icon className="size-5" /> {text}
    {!!count && <span className="grid size-6 place-items-center rounded-full bg-red-600 text-xs text-white">{count}</span>}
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
  const inbox = useQuery({
    queryKey: ['live', 'portal-inbox', userId],
    enabled: !!token,
    queryFn: () => call(inst.GET('/portal/me/inbox', { params: H(token!) })),
    refetchInterval: interval,
  });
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
        <SignIn onPick={setAs} />
      ) : session.isLoading ? (
        <Spinner />
      ) : session.isError || !token || !user ? (
        <Notice tone="error" title={explain(session.error)} />
      ) : (
        <div className="mx-auto max-w-5xl space-y-5">
          <section className="flex flex-wrap items-center gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm" data-testid="portal-account">
            <div className="grid size-12 place-items-center rounded-full bg-accent text-lg font-bold text-white">{user.nameLatin.slice(0, 1)}</div>
            <div className="min-w-0 flex-1">
              <div className="text-lg font-bold" lang="km">
                {user.nameKh}
              </div>
              <div className="text-sm text-slate-600">
                {user.nameLatin}
                {user.nid && <span className="ml-2 font-mono">ID {user.nid}</span>}
              </div>
              <div className="mt-1 flex items-center gap-1 text-sm font-semibold text-emerald-700">
                <BadgeCheck className="size-4" /> {t('portal.verified')}
              </div>
              <p className="text-xs text-slate-500">{t('portal.verifiedHint')}</p>
            </div>
            <Button variant="secondary" icon={<LogOut className="size-4" />} onClick={signOut}>
              {t('portal.signOut')}
            </Button>
          </section>

          <Card title={title(Inbox, t('portal.waitingTitle'), waiting)}>
            {inbox.isLoading ? <Spinner /> : inbox.isError ? <Notice tone="error" title={explain(inbox.error)} /> : <Waiting inbox={inbox.data!} token={token} onDone={refresh} />}
          </Card>

          <Card title={title(Send, t('portal.requestOnline'))}>
            <BirthRequests userId={userId} token={token} inbox={inbox.data} onConfirmed={refresh} />
          </Card>

          <Card title={title(Baby, t('portal.registrations'))}>
            {inbox.isLoading ? <Spinner /> : inbox.isError ? <Notice tone="error" title={explain(inbox.error)} /> : <Registrations userId={userId} regs={inbox.data?.registrations ?? []} token={token} onDone={refresh} />}
          </Card>

          <Card title={title(ShieldCheck, t('portal.consentsTitle'))}>
            {inbox.isLoading ? <Spinner /> : inbox.isError ? <Notice tone="error" title={explain(inbox.error)} /> : <Consents inbox={inbox.data!} token={token} onDone={refresh} />}
          </Card>

          <Card title={title(FileText, t('portal.records'))}>
            <Records userId={userId} token={token} />
          </Card>

          <Card title={title(History, t('portal.dataUseTitle'))}>
            <DataUse userId={userId} token={token} />
          </Card>

          <Card title={title(IdCard, t('portal.idCard'))}>
            <MyIdCard userId={userId} token={token} />
          </Card>
        </div>
      )}
    </Shell>
  );
}
