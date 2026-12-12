import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Globe, IdCard, Info, Loader2, LogIn, LogOut, ScanFace, ScanLine, ShieldAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { call, inst, isApiError } from '../api/client';
import { explain, toastError } from '../lib/errors';
import { useFieldLabel } from '../lib/fields';
import { usePrefs } from '../lib/prefs';
import { useDemoUsers } from '../lib/queries';
import { cdkHeader, forgetCdkSession, useCdkSession } from '../lib/camdigikey';
import { useRemoteCommand } from '../lib/remote';
import { spotlight } from '../lib/spotlight';
import { useExchange } from '../realtime/ExchangeProvider';
import { NationalIdCard } from '../ui/IdCard';
import { Shell } from '../ui/Shell';
import { PhoneFrame } from '../ui/widgets';
import { Button, Empty, Field, Input, Notice, Select, SourceBadge, Spinner, cx } from '../ui/ui';

/**
 * The CamDigiKey app: identity only (eKYC). A person opens an account with their national ID card, keeps the digital
 * ID card, and approves "Login with CamDigiKey" on a website such as the citizen portal, which then learns who they
 * are and nothing more. Consent, confirmations and the family's records are in the citizen portal.
 */
const H = cdkHeader;

function LoginPicker({ onPick, onRegister }: { onPick: (id: string) => void; onRegister: () => void }) {
  const { t } = useTranslation();
  const users = useDemoUsers();
  const { n } = usePrefs();
  if (users.isLoading) return <Spinner />;
  if (users.isError) return <Notice tone="error" title={explain(users.error)} />;
  const group = (kind: string) => users.data?.filter((u) => u.kind === kind) ?? [];
  return (
    <div className="space-y-4 p-4">
      <div className="rounded-xl border border-dashed border-accent/40 bg-accent-soft/40 p-3">
        <div className="text-sm font-semibold">{t('citizen.noAccountYet')}</div>
        <p className="mt-0.5 text-xs text-slate-600">{t('citizen.registerHint')}</p>
        <Button variant="secondary" className="mt-2 w-full" icon={<IdCard className="size-4" />} onClick={onRegister} data-testid="cdk-register-open">
          {t('citizen.registerCta')}
        </Button>
      </div>
      <h2 className="font-display text-xl font-bold">{t('citizen.chooseUser')}</h2>
      {[
        ['ADULT', t('citizen.adults')],
        ['YOUNG_PERSON', t('citizen.young')],
      ]
        .filter(([kind]) => group(kind!).length > 0)
        .map(([kind, title]) => (
        <div key={kind}>
          <div className="mb-1 text-sm font-semibold text-slate-500">{title}</div>
          <ul className="space-y-1.5">
            {group(kind!).map((u) => (
              <li key={u.id}>
                <button onClick={() => onPick(u.id)} className="flex w-full items-center gap-3 rounded-xl border border-slate-200 p-2.5 text-left hover:border-accent hover:bg-accent-soft">
                  <div className="grid size-9 place-items-center rounded-full bg-accent text-sm font-bold text-white">{u.nameLatin.slice(0, 1)}</div>
                  <div className="min-w-0">
                    <div className="truncate font-semibold">{u.nameKh}</div>
                    <div className="truncate text-xs text-slate-500">
                      {u.nameLatin} · {t('common.years', { n: n(u.age) })}
                    </div>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** The details printed on a national ID card: what CamDigiKey checks before it opens an account. */
const CARD_FIELDS = ['idNumber', 'lastNameKh', 'firstNameKh', 'lastNameEn', 'firstNameEn', 'gender', 'dob', 'issuedDate', 'expiredDate'] as const;
type CardDetails = Record<(typeof CARD_FIELDS)[number], string>;
const NO_CARD = Object.fromEntries(CARD_FIELDS.map((f) => [f, ''])) as CardDetails;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Open a CamDigiKey account with a national ID card, as in the real app: type what is printed on the card and take a
 * selfie (the face match is simulated). CamDigiKey checks the details against its ID card table. A young person's
 * account is linked to their birth record; once they sign in to the citizen portal with it, they approve requests about themself.
 */
function RegisterWithIdCard({ onRegistered, onBack }: { onRegistered: (userId: string) => void; onBack: () => void }) {
  const { t } = useTranslation();
  const label = useFieldLabel();
  const qc = useQueryClient();
  const [card, setCard] = useState<CardDetails>(NO_CARD);
  const [face, setFace] = useState<'idle' | 'taking' | 'done'>('idle');
  const [wrong, setWrong] = useState<string[]>([]);
  const register = useMutation({
    mutationFn: (body: CardDetails) => call(inst.POST('/camdigikey/register', { body: { ...body, gender: body.gender as 'M' | 'F' } })),
    onSuccess: (r) => {
      try {
        sessionStorage.setItem(`cdk:${r.user.id}`, r.sessionToken);
      } catch {
        /* ignore */
      }
      qc.setQueryData(['session', r.user.id], r.sessionToken);
      void qc.invalidateQueries({ queryKey: ['live', 'demo-users'] });
      toast.success(t('citizen.registered'));
      onRegistered(r.user.id);
    },
    onError: (e) => {
      const fields = isApiError(e) ? (e.details as { incorrectFields?: string[] } | undefined)?.incorrectFields : undefined;
      setWrong(fields ?? []);
      if (!fields) toastError(e);
    },
  });
  const takeFace = async () => {
    setFace('taking');
    await pause(900);
    setFace('done');
  };

  // Presenter: type the card in, take the selfie, register.
  useRemoteCommand<CardDetails>('cdk.register', async (details) => {
    for (const f of CARD_FIELDS) {
      setCard((c) => ({ ...c, [f]: details[f] }));
      await pause(110);
    }
    spotlight('[data-capture="face"]');
    await takeFace();
    const r = await register.mutateAsync(details);
    return { userId: r.user.id, nid: r.user.nid };
  });

  const set = (f: keyof CardDetails) => (e: { target: { value: string } }) => {
    setWrong((w) => w.filter((x) => x !== f));
    setCard((c) => ({ ...c, [f]: e.target.value }));
  };
  const input = (f: keyof CardDetails, props: { type?: string; inputMode?: 'numeric'; maxLength?: number } = {}) => (
    <Field label={label(f)} name={f} className="min-w-0">
      <Input {...props} value={card[f]} onChange={set(f)} className={cx('text-sm', wrong.includes(f) && 'border-red-400 ring-2 ring-red-300')} />
    </Field>
  );
  const ready = CARD_FIELDS.every((f) => card[f].trim()) && face === 'done';
  return (
    <form
      className="space-y-2.5"
      data-testid="cdk-register"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) register.mutate(card);
      }}
    >
      <div>
        <h2 className="font-display text-lg font-bold leading-snug">{t('citizen.registerTitle')}</h2>
        <p className="text-xs text-slate-500">{t('citizen.registerHint')}</p>
      </div>
      {input('idNumber', { inputMode: 'numeric', maxLength: 9 })}
      <div className="grid grid-cols-2 gap-2">
        {input('lastNameKh')}
        {input('firstNameKh')}
      </div>
      <div className="grid grid-cols-2 gap-2">
        {input('lastNameEn')}
        {input('firstNameEn')}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Field label={label('gender')} name="gender" className="min-w-0">
          <Select value={card.gender} onChange={set('gender')} className={cx('text-sm', wrong.includes('gender') && 'border-red-400 ring-2 ring-red-300')}>
            <option value="">—</option>
            <option value="M">{t('common.sex_M')}</option>
            <option value="F">{t('common.sex_F')}</option>
          </Select>
        </Field>
        {input('dob', { type: 'date' })}
      </div>
      <div className="grid grid-cols-2 gap-2">
        {input('issuedDate', { type: 'date' })}
        {input('expiredDate', { type: 'date' })}
      </div>
      <button
        type="button"
        data-capture="face"
        data-state={face}
        disabled={face !== 'idle'}
        onClick={() => void takeFace()}
        className={cx(
          'flex w-full items-center gap-3 rounded-xl border-2 border-dashed p-2.5 text-left text-sm transition-colors',
          face === 'done' ? 'border-emerald-400 bg-emerald-50 text-emerald-800' : 'border-accent/40 bg-accent-soft/40 text-slate-700 hover:bg-accent-soft',
        )}
      >
        {face === 'taking' ? <Loader2 className="size-7 shrink-0 animate-spin" /> : face === 'done' ? <CheckCircle2 className="size-7 shrink-0" /> : <ScanFace className="size-7 shrink-0" />}
        <span>
          <span className="block font-semibold">{t('citizen.face')}</span>
          <span className="block text-xs">{face === 'done' ? t('citizen.faceDone') : face === 'taking' ? t('citizen.faceTaking') : t('citizen.faceTap')}</span>
        </span>
      </button>
      {wrong.length > 0 && (
        <Notice tone="error" title={t('citizen.registerMismatch')}>
          {wrong.map((f) => label(f)).join(', ')}
        </Notice>
      )}
      <Button type="submit" className="w-full" disabled={!ready} loading={register.isPending}>
        {t('citizen.registerSubmit')}
      </Button>
      <Button type="button" variant="ghost" className="w-full" onClick={onBack}>
        {t('citizen.backToLogin')}
      </Button>
    </form>
  );
}

/**
 * The digital ID card, read from the national ID register (getIdCard via CamDX). Not a 'live' query: reading it is
 * itself a CamDX message, so it refreshes only when a card is issued (national_id.issued reaches CamDigiKey).
 */
function IdCardTab({ userId, token }: { userId: string; token: string }) {
  const { t } = useTranslation();
  const { subscribe } = useExchange();
  const q = useQuery({ queryKey: ['cdk-id-card', userId], queryFn: () => call(inst.GET('/camdigikey/me/id-card', { params: H(token) })) });
  const { refetch } = q;
  useEffect(() => subscribe((row) => row.service.includes('national_id.issued (delivery)') && void refetch()), [subscribe, refetch]);
  if (q.isLoading) return <Spinner />;
  if (q.isError) return <Notice tone="error" title={explain(q.error)} />;
  const card = q.data?.card;
  if (!card) return <Empty>{t('citizen.noIdCard')}</Empty>;
  return (
    <div className="space-y-2" data-testid="cdk-id-card">
      <SourceBadge source="MOI" what={t('idOffice.register')} service="MOI/CIVIL_REGISTRY/getIdCard" />
      <NationalIdCard card={card} />
      <p className="text-xs text-slate-500">{t('citizen.idCardHint')}</p>
    </div>
  );
}

// ── Login with CamDigiKey: a website (the citizen portal) asks to sign the holder in ──
const clientName = (client: string, t: (k: string) => string) => (client === 'Citizen portal' ? t('screens.portal') : client);

function LoginApproval({ token, requestId, onFound, onDone }: { token: string; requestId: string | null; onFound: (id: string) => void; onDone: () => void }) {
  const { t } = useTranslation();
  const [code, setCode] = useState('');
  const [notFound, setNotFound] = useState(false);
  const find = useMutation({
    mutationFn: (query: { code?: string }) => call(inst.GET('/camdigikey/me/login-requests', { params: { ...H(token), query } })),
    onSuccess: (r) => onFound(r.requestId),
    onError: () => setNotFound(true),
  });
  // Simulated QR scan: the camera finds the newest login code shown on a website.
  useEffect(() => {
    if (requestId) return;
    const id = window.setTimeout(() => find.mutate({}), 1200);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestId]);
  const req = useQuery({
    queryKey: ['cdk-login-request', requestId],
    enabled: !!requestId,
    retry: false,
    queryFn: () => call(inst.GET('/camdigikey/me/login-requests', { params: { ...H(token), query: { request: requestId! } } })),
  });
  const decide = useMutation({
    mutationFn: (approve: boolean) =>
      approve
        ? call(inst.POST('/camdigikey/login-requests/{id}/approve', { params: { ...H(token), path: { id: requestId! } } }))
        : call(inst.POST('/camdigikey/login-requests/{id}/reject', { params: { ...H(token), path: { id: requestId! } } })),
    onSuccess: (r, approve) => {
      if (approve) toast.success(t('citizen.loginApproved', { client: clientName(r.client, t) }));
      onDone();
    },
    onError: (e) => toastError(e),
  });

  if (!requestId) {
    return (
      <div className="space-y-3" data-testid="cdk-scan">
        {!notFound ? (
          <div className="flex flex-col items-center gap-3 rounded-2xl bg-slate-900 p-6 text-white">
            <div className="relative grid size-40 place-items-center rounded-xl border-2 border-white/60">
              <ScanLine className="size-16 animate-pulse text-white/80" />
            </div>
            <div className="text-center text-sm">{t('citizen.scanning')}</div>
          </div>
        ) : (
          <Notice tone="warning" title={t('citizen.noLoginCode')} />
        )}
        <Field label={t('citizen.enterCode')}>
          <div className="flex gap-2">
            <Input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" className="flex-1 font-mono text-lg tracking-widest" placeholder="000000" />
            <Button disabled={code.length !== 6} loading={find.isPending} onClick={() => find.mutate({ code })}>
              {t('citizen.findCode')}
            </Button>
          </div>
        </Field>
        <Button variant="secondary" className="w-full" onClick={onDone}>
          {t('common.cancel')}
        </Button>
      </div>
    );
  }
  if (req.isLoading) return <Spinner />;
  if (req.isError || !req.data) {
    return (
      <div className="space-y-3">
        <Notice tone="warning" title={t('citizen.loginGone')} />
        <Button variant="secondary" className="w-full" onClick={onDone}>
          {t('citizen.close')}
        </Button>
      </div>
    );
  }
  const r = req.data;
  return (
    <article className="overflow-hidden rounded-2xl border-2 border-accent shadow-sm" data-testid="cdk-login-approval">
      <div className="flex items-center gap-2 bg-accent p-3 text-white">
        <LogIn className="size-5" /> <b>{t('citizen.loginTitle', { client: clientName(r.client, t) })}</b>
      </div>
      <div className="space-y-3 p-3 text-sm">
        <p>{t('citizen.loginShares')}</p>
        <div className="rounded-xl bg-slate-50 p-3 text-center">
          <div className="text-xs text-slate-500">{t('citizen.loginCheckCode')}</div>
          <div className="font-mono text-2xl font-bold tracking-[0.25em] text-accent">
            {r.code.slice(0, 3)} {r.code.slice(3)}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="secondary" loading={decide.isPending && decide.variables === false} onClick={() => decide.mutate(false)}>
            {t('citizen.refuseLogin')}
          </Button>
          <Button loading={decide.isPending && decide.variables === true} onClick={() => decide.mutate(true)} data-testid="cdk-login-approve">
            {t('citizen.approveLogin')}
          </Button>
        </div>
      </div>
    </article>
  );
}

/** CamDigiKey is identity only: approvals, confirmations and the family's records live in the citizen portal. */
function PortalNote({ userId }: { userId: string }) {
  const { t } = useTranslation();
  return (
    <div className="flex items-start gap-2 rounded-xl border border-sky-200 bg-sky-50 p-3 text-sm text-sky-950" data-testid="cdk-portal-note">
      <Info className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 flex-1">
        <p>{t('citizen.portalNote')}</p>
        <Link to={`/portal?as=${encodeURIComponent(userId)}`} className="mt-1 inline-flex items-center gap-1 font-semibold text-accent underline">
          <Globe className="size-4" /> {t('citizen.openPortal')}
        </Link>
      </div>
    </div>
  );
}

export default function Citizen() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const userId = params.get('as');
  const users = useDemoUsers();
  const session = useCdkSession(userId);
  const qc = useQueryClient();
  const user = users.data?.find((u) => u.id === userId);
  const me = useQuery({
    queryKey: ['cdk-me', userId],
    enabled: !!session.data,
    retry: false,
    queryFn: () => call(inst.GET('/camdigikey/me', { params: H(session.data!) })),
  });

  // A demo reset wipes sessions: log in again transparently.
  useEffect(() => {
    if (isApiError(me.error) && me.error.status === 401 && userId) {
      forgetCdkSession(userId);
      void qc.invalidateQueries({ queryKey: ['session', userId] });
    }
  }, [me.error, userId, qc]);

  const setQ = (p: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    Object.entries(p).forEach(([k, v]) => (v === null ? next.delete(k) : next.set(k, v)));
    setParams(next, { replace: true });
  };

  return (
    <Shell inst="citizen" wide>
      <PhoneFrame>
        <div className="flex min-h-[640px] flex-col">
          <div className="flex items-center gap-2 bg-accent px-4 py-3 text-white">
            <ShieldAlert className="size-5" />
            <div className="min-w-0 flex-1">
              <div className="font-display font-bold leading-tight">{t('citizen.title')}</div>
              {user && <div className="truncate text-xs opacity-90">{user.nameKh} · {user.nameLatin}</div>}
            </div>
            {userId && (
              <button onClick={() => setQ({ scan: '1', login: null })} className="rounded-md p-1.5 hover:bg-white/15" title={t('citizen.scanToLogin')} aria-label={t('citizen.scanToLogin')} data-testid="cdk-scan-open">
                <ScanLine className="size-4" />
              </button>
            )}
            {userId && (
              <button onClick={() => setQ({ as: null, tab: null })} className="rounded-md p-1.5 hover:bg-white/15" title={t('citizen.switchUser')} aria-label={t('citizen.switchUser')}>
                <LogOut className="size-4" />
              </button>
            )}
          </div>
          <div className="flex-1 p-3">
            {!userId && params.get('register') === '1' ? (
              <RegisterWithIdCard onRegistered={(id) => setQ({ as: id, register: null })} onBack={() => setQ({ register: null })} />
            ) : !userId ? (
              <LoginPicker onPick={(id) => setQ({ as: id })} onRegister={() => setQ({ register: '1' })} />
            ) : session.isLoading ? (
              <Spinner />
            ) : session.isError || !session.data ? (
              <Notice tone="error" title={explain(session.error)} />
            ) : params.get('login') || params.get('scan') === '1' ? (
              <LoginApproval
                token={session.data}
                requestId={params.get('login')}
                onFound={(id) => setQ({ login: id, scan: null })}
                onDone={() => setQ({ login: null, scan: null })}
              />
            ) : (
              <div className="space-y-3">
                <Button variant="secondary" className="w-full" icon={<ScanLine className="size-4" />} onClick={() => setQ({ scan: '1', login: null })}>
                  {t('citizen.scanToLogin')}
                </Button>
                <IdCardTab userId={userId} token={session.data} />
                <PortalNote userId={userId} />
              </div>
            )}
          </div>
        </div>
      </PhoneFrame>
    </Shell>
  );
}
