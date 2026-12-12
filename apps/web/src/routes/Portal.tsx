import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Baby, BadgeCheck, Check, FileText, IdCard, KeyRound, Loader2, LogOut, QrCode, RefreshCw, Send, ShieldCheck, Smartphone } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { call, inst, isApiError, type I } from '../api/client';
import { cdkHeader, forgetCdkSession, useCdkSession } from '../lib/camdigikey';
import { explain, toastError } from '../lib/errors';
import { fullNameEn, fullNameKh } from '../lib/fields';
import { usePrefs } from '../lib/prefs';
import { useDemoUsers } from '../lib/queries';
import { useRemoteCommand } from '../lib/remote';
import { spotlight } from '../lib/spotlight';
import { useLiveInterval } from '../realtime/ExchangeProvider';
import { NationalIdCard } from '../ui/IdCard';
import { Shell } from '../ui/Shell';
import { KhDate, Kidc } from '../ui/widgets';
import { Badge, Button, Card, Empty, Field, Input, IssueLine, Notice, Spinner, cx } from '../ui/ui';

/**
 * Citizen portal: one website for the family's civil registration, signed in with CamDigiKey.
 * It changes no flow: it reads what CamDigiKey already gives the signed-in person (birth registrations waiting for
 * them, the family's birth records, their ID card), and sends them to the CamDigiKey app to confirm.
 */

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
  useEffect(() => {
    if (r?.status !== 'APPROVED' || !r.sessionToken || !r.user || handedOver.current === r.requestId) return;
    handedOver.current = r.requestId;
    try {
      sessionStorage.setItem(`cdk:${r.user.id}`, r.sessionToken);
    } catch {
      /* ignore */
    }
    qc.setQueryData(['session', r.user.id], r.sessionToken);
    toast.success(t('portal.signedIn', { name: r.user.nameLatin }));
    onSignedIn(r.user.id);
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

// ── Birth registrations waiting for this person ────────────────────────────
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

function Registrations({ userId, regs }: { userId: string; regs: I['InboxRegistrationDto'][] }) {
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
              <div className="mt-3 flex flex-wrap items-center gap-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
                <Smartphone className="size-5 shrink-0" />
                <span className="flex-1">{t('portal.pendingHint')}</span>
                <Link to={`/citizen?as=${encodeURIComponent(userId)}&tab=inbox`} className="inline-flex items-center gap-1 rounded-lg bg-[#1e3a8a] px-3 py-1.5 font-semibold text-white">
                  <KeyRound className="size-4" /> {t('portal.openCamdigikey')}
                </Link>
              </div>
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

// ── Request a birth certificate online (portal → CamDigiKey → CamDX → MoI, which pulls the notice from MoH) ──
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
      return call(inst.PATCH('/camdigikey/me/birth-requests/{id}', { params: { ...cdkHeader(token), path: { id: req.registrationId } }, body: changed }));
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

function BirthRequestItem({ req, token, userId }: { req: BirthRequest; token: string; userId: string }) {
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
      {req.status === 'AWAITING_PARENT' && (
        <div className="mt-3 flex flex-wrap items-center gap-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          <Smartphone className="size-5 shrink-0" />
          <span className="flex-1">{t('portal.pendingHint')}</span>
          <Link to={`/citizen?as=${encodeURIComponent(userId)}&tab=inbox`} className="inline-flex items-center gap-1 rounded-lg bg-[#1e3a8a] px-3 py-1.5 font-semibold text-white">
            <KeyRound className="size-4" /> {t('portal.openCamdigikey')}
          </Link>
        </div>
      )}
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

function BirthRequests({ userId, token, changes }: { userId: string; token: string; changes: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [noNotice, setNoNotice] = useState(false);
  // Not polled: each read is a CamDX message. It is read again when the commune or CamDigiKey moves a request on
  // (`changes` follows the CamDigiKey inbox) and after the parent acts.
  const q = useQuery({
    queryKey: ['portal-requests', userId, changes],
    queryFn: () => call(inst.GET('/camdigikey/me/birth-requests', { params: cdkHeader(token) })),
  });
  const ask = useMutation({
    mutationFn: () => call(inst.POST('/camdigikey/me/birth-requests', { params: cdkHeader(token) })),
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
    const r = await call(inst.PATCH('/camdigikey/me/birth-requests/{id}', { params: { ...cdkHeader(token), path: { id: p.registrationId } }, body: p.names }));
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
      {q.isLoading ? <Spinner /> : q.isError ? <Notice tone="error" title={explain(q.error)} /> : requests.map((r) => <BirthRequestItem key={r.registrationId} req={r} token={token} userId={userId} />)}
      <p className="flex items-center gap-1 text-xs text-slate-500">
        <ShieldCheck className="size-4" /> {t('portal.privacy')}
      </p>
    </div>
  );
}

// ── Birth records of the family (getChildren through CamDX) ────────────────
function Records({ userId, token }: { userId: string; token: string }) {
  const { t } = useTranslation();
  // Not a live query: reading the family is itself a CamDX message (getChildren).
  const q = useQuery({ queryKey: ['portal-family', userId], queryFn: () => call(inst.GET('/camdigikey/me/family', { params: cdkHeader(token) })) });
  if (q.isLoading) return <Spinner />;
  if (q.isError) return <Notice tone="error" title={explain(q.error)} />;
  const rows = [
    ...(q.data?.self ? [{ kidc: q.data.self.rootRecordId, nameKh: q.data.self.nameKh, nameEn: q.data.self.nameLatin, dob: q.data.self.dateOfBirth, who: t('portal.myRecord'), qrToken: null as string | null }] : []),
    ...(q.data?.children ?? []).map((c) => ({ kidc: c.kidc, nameKh: fullNameKh(c), nameEn: fullNameEn(c), dob: c.dob, who: t(`common.sex_${c.gender}`), qrToken: c.qrToken })),
  ];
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
            <Badge tone="accent">{p.who}</Badge>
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

// ── The signed-in person's ID card (getIdCard through CamDX) ───────────────
function MyIdCard({ userId, token }: { userId: string; token: string }) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['portal-id-card', userId], queryFn: () => call(inst.GET('/camdigikey/me/id-card', { params: cdkHeader(token) })) });
  if (q.isLoading) return <Spinner />;
  if (q.isError) return <Notice tone="error" title={explain(q.error)} />;
  if (!q.data?.card) return <Empty>{t('portal.noIdCard')}</Empty>;
  return <NationalIdCard card={q.data.card} />;
}

// ── Page ────────────────────────────────────────────────────────────────────
export default function Portal() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const userId = params.get('as');
  const users = useDemoUsers();
  const user = users.data?.find((u) => u.id === userId);
  const session = useCdkSession(userId);
  const qc = useQueryClient();
  const interval = useLiveInterval();
  const inbox = useQuery({
    queryKey: ['live', 'portal-inbox', userId],
    enabled: !!session.data,
    queryFn: () => call(inst.GET('/camdigikey/me/inbox', { params: cdkHeader(session.data!) })),
    refetchInterval: interval,
  });

  // A demo reset wipes CamDigiKey sessions: sign in again transparently.
  useEffect(() => {
    if (isApiError(inbox.error) && inbox.error.status === 401 && userId) {
      forgetCdkSession(userId);
      void qc.invalidateQueries({ queryKey: ['session', userId] });
    }
  }, [inbox.error, userId, qc]);

  const setAs = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set('as', id);
    else next.delete('as');
    setParams(next, { replace: true });
  };

  return (
    <Shell inst="portal" title={t('screens.portal')}>
      {!userId ? (
        <SignIn onPick={setAs} />
      ) : session.isLoading ? (
        <Spinner />
      ) : session.isError || !session.data ? (
        <Notice tone="error" title={explain(session.error)} />
      ) : (
        <div className="mx-auto max-w-5xl space-y-5">
          <section className="flex flex-wrap items-center gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm" data-testid="portal-account">
            <div className="grid size-12 place-items-center rounded-full bg-accent text-lg font-bold text-white">{user?.nameLatin.slice(0, 1) ?? '?'}</div>
            <div className="min-w-0 flex-1">
              <div className="text-lg font-bold" lang="km">
                {user?.nameKh}
              </div>
              <div className="text-sm text-slate-600">
                {user?.nameLatin}
                {user?.nid && <span className="ml-2 font-mono">ID {user.nid}</span>}
              </div>
              <div className="mt-1 flex items-center gap-1 text-sm font-semibold text-emerald-700">
                <BadgeCheck className="size-4" /> {t('portal.verified')}
              </div>
              <p className="text-xs text-slate-500">{t('portal.verifiedHint')}</p>
            </div>
            <Button variant="secondary" icon={<LogOut className="size-4" />} onClick={() => setAs(null)}>
              {t('portal.signOut')}
            </Button>
          </section>

          <Card title={<span className="flex items-center gap-2"><Send className="size-5" /> {t('portal.requestOnline')}</span>}>
            <BirthRequests userId={userId} token={session.data} changes={(inbox.data?.registrations ?? []).map((r) => r.registrationId + r.status).join(',')} />
          </Card>

          <Card title={<span className="flex items-center gap-2"><Baby className="size-5" /> {t('portal.registrations')}</span>}>
            {inbox.isLoading ? <Spinner /> : inbox.isError ? <Notice tone="error" title={explain(inbox.error)} /> : <Registrations userId={userId} regs={inbox.data?.registrations ?? []} />}
          </Card>

          <Card title={<span className="flex items-center gap-2"><FileText className="size-5" /> {t('portal.records')}</span>}>
            <Records userId={userId} token={session.data} />
          </Card>

          <Card title={<span className="flex items-center gap-2"><IdCard className="size-5" /> {t('portal.idCard')}</span>}>
            <MyIdCard userId={userId} token={session.data} />
          </Card>
        </div>
      )}
    </Shell>
  );
}
