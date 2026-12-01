import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Baby, Building2, CheckCircle2, Clock, History, Inbox, Lock, LogOut, ShieldAlert, Users, XCircle } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { call, gw, inst, isApiError, type I } from '../api/client';
import { explain, toastError } from '../lib/errors';
import { usePrefs } from '../lib/prefs';
import { useDemoUsers } from '../lib/queries';
import { useLiveInterval } from '../realtime/ExchangeProvider';
import { Shell } from '../ui/Shell';
import { KhDate, PhoneFrame } from '../ui/widgets';
import { Badge, Button, Chip, Empty, Notice, Spinner, cx } from '../ui/ui';

const auth = (token: string) => ({ authorization: `Bearer ${token}` });
const H = (token: string) => ({ header: auth(token) });

/** Session per demo user (so a parent phone and a teen phone can sit side by side). */
function useSession(userId: string | null) {
  return useQuery({
    queryKey: ['session', userId],
    enabled: !!userId,
    staleTime: Infinity,
    queryFn: async () => {
      const key = `cdk:${userId}`;
      try {
        const cached = sessionStorage.getItem(key);
        if (cached) {
          await call(inst.GET('/camdigikey/me', { params: H(cached) }));
          return cached;
        }
      } catch {
        /* expired or storage unavailable → log in again */
      }
      const r = await call(inst.POST('/camdigikey/login', { body: { userId: userId! } }));
      try {
        sessionStorage.setItem(key, r.sessionToken);
      } catch {
        /* ignore */
      }
      return r.sessionToken;
    },
  });
}

function LoginPicker({ onPick }: { onPick: (id: string) => void }) {
  const { t } = useTranslation();
  const users = useDemoUsers();
  const { n } = usePrefs();
  if (users.isLoading) return <Spinner />;
  if (users.isError) return <Notice tone="error" title={explain(users.error)} />;
  const group = (kind: string) => users.data?.filter((u) => u.kind === kind) ?? [];
  return (
    <div className="space-y-4 p-4">
      <h2 className="font-display text-xl font-bold">{t('citizen.chooseUser')}</h2>
      {[
        ['ADULT', t('citizen.adults')],
        ['YOUNG_PERSON', t('citizen.young')],
      ].map(([kind, title]) => (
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

function ConsentCard({ c, token, onDone }: { c: I['InboxConsentDto']; token: string; onDone: () => void }) {
  const { t, i18n } = useTranslation();
  const { n } = usePrefs();
  const approve = useMutation({
    mutationFn: () => call(inst.POST('/camdigikey/consent-requests/{id}/approve', { params: { path: { id: c.id }, ...H(token) } })),
    onSuccess: () => {
      toast.success(t('citizen.approved'));
      onDone();
    },
    onError: (e) => toastError(e),
  });
  const deny = useMutation({
    mutationFn: () => call(inst.POST('/camdigikey/consent-requests/{id}/reject', { params: { path: { id: c.id }, ...H(token) } })),
    onSuccess: () => {
      toast(t('citizen.denied'));
      onDone();
    },
    onError: (e) => toastError(e),
  });
  const subjectName = i18n.language === 'km' ? (c.subject.nameKh ?? '') : (c.subject.nameLatin ?? '');
  return (
    <article className="overflow-hidden rounded-2xl border border-slate-200 shadow-sm">
      <div className="flex items-center gap-3 bg-accent-soft p-3">
        <div className="grid size-11 place-items-center rounded-xl bg-white text-accent ring-1 ring-accent/20">
          <Building2 className="size-6" />
        </div>
        <div className="min-w-0">
          <div className="font-bold leading-snug">{t(`members.${c.requesterMember}`)}</div>
          <div className="text-xs text-slate-600">{t('citizen.asks')}</div>
        </div>
      </div>
      <div className="space-y-2 p-3 text-sm">
        <div>
          <span className="text-slate-500">{t('citizen.purpose')}: </span>
          <b>{i18n.exists(`purposes.${c.purpose}`) ? t(`purposes.${c.purpose}`) : c.purpose}</b>
        </div>
        <div>
          <span className="text-slate-500">{t('citizen.about')}: </span>
          <b>{subjectName}</b> {c.subject.isMe && <Badge tone="accent">{t('common.you')}</Badge>}
          {c.subject.age !== null && <span className="text-slate-500"> · {t('common.years', { n: n(c.subject.age) })}</span>}
        </div>
        <div>
          <div className="mb-1 text-slate-500">{t('citizen.fieldsAsked')}:</div>
          <ul className="flex flex-wrap gap-1">
            {c.fields.map((f) => (
              <li key={f} className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold">
                {t(`fields.${f}`)}
              </li>
            ))}
          </ul>
        </div>
        <div className="flex items-start gap-1.5 text-xs text-slate-600">
          <Clock className="mt-0.5 size-3.5 shrink-0" /> {t('citizen.validity', { n: n(c.validForMinutes) })}
        </div>
      </div>
      {c.canApprove ? (
        <div className="grid grid-cols-2 gap-2 border-t border-slate-100 p-3">
          <Button variant="secondary" loading={deny.isPending} onClick={() => deny.mutate()}>
            {t('common.deny')}
          </Button>
          <Button loading={approve.isPending} onClick={() => approve.mutate()}>
            {t('common.approve')}
          </Button>
        </div>
      ) : (
        <div className="flex items-start gap-2 border-t border-amber-200 bg-amber-50 p-3 text-sm font-semibold text-amber-900">
          <Lock className="mt-0.5 size-4 shrink-0" />
          {c.blockedReason === 'ONLY_SUBJECT' ? t('citizen.onlySubject', { name: subjectName, age: n(c.subject.age ?? 15) }) : t('citizen.notGuardian')}
        </div>
      )}
    </article>
  );
}

function InboxTab({ userId, token }: { userId: string; token: string }) {
  const { t } = useTranslation();
  const interval = useLiveInterval();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['live', 'cdk-inbox', userId],
    queryFn: () => call(inst.GET('/camdigikey/me/inbox', { params: H(token) })),
    refetchInterval: interval,
  });
  const confirm = useMutation({
    mutationFn: (id: string) => call(inst.POST('/camdigikey/me/registrations/{id}/confirm', { params: { path: { id }, ...H(token) } })),
    onSuccess: (r) => {
      toast.success(t('citizen.confirmedBirth', { id: r.rootRecordId }));
      void q.refetch();
      void qc.invalidateQueries({ queryKey: ['live', 'cdk-family', userId] });
    },
    onError: (e) => toastError(e),
  });
  if (q.isLoading) return <Spinner />;
  if (q.isError) return <Notice tone="error" title={explain(q.error)} />;
  const d = q.data!;
  const pendingRegs = d.registrations.filter((r) => r.status === 'PENDING');
  const doneRegs = d.registrations.filter((r) => r.status !== 'PENDING');
  if (!pendingRegs.length && !d.consents.length && !doneRegs.length && !d.recentDecisions.length) return <Empty>{t('citizen.nothing')}</Empty>;
  return (
    <div className="space-y-3">
      {pendingRegs.map((r) => (
        <article key={r.registrationId} className="overflow-hidden rounded-2xl border-2 border-accent shadow-sm">
          <div className="flex items-center gap-2 bg-accent p-3 text-white">
            <Baby className="size-5" /> <b>{t('citizen.confirmBirth')}</b>
          </div>
          <div className="space-y-1 p-3 text-sm">
            <div className="text-lg font-bold">{r.child.nameKh}</div>
            <div className="font-semibold text-slate-600">{r.child.nameLatin}</div>
            <div>
              {t(`common.sex_${r.child.sex}`)} · <KhDate date={r.child.dateOfBirth} />
            </div>
            {r.hospitalName && <div className="text-slate-500">{r.hospitalName}</div>}
            <p className="pt-1 text-xs text-slate-500">{t('citizen.confirmBirthHint')}</p>
            <Button className="mt-2 w-full" loading={confirm.isPending} onClick={() => confirm.mutate(r.registrationId)}>
              {t('common.confirm')}
            </Button>
          </div>
        </article>
      ))}
      {d.consents.map((c) => (
        <ConsentCard key={c.id} c={c} token={token} onDone={() => void q.refetch()} />
      ))}
      {(doneRegs.length > 0 || d.recentDecisions.length > 0) && (
        <div>
          <div className="mb-1 mt-4 text-sm font-semibold text-slate-500">{t('citizen.recent')}</div>
          <ul className="space-y-1 text-sm">
            {doneRegs.map((r) => (
              <li key={r.registrationId} className="flex items-center gap-2 rounded-lg bg-emerald-50 p-2">
                <CheckCircle2 className="size-4 text-emerald-600" /> {r.child.nameKh} · <span className="font-mono text-xs">{r.rootRecordId}</span>
              </li>
            ))}
            {d.recentDecisions.map((c) => (
              <li key={c.id} className={cx('flex items-center gap-2 rounded-lg p-2', c.status === 'APPROVED' ? 'bg-emerald-50' : 'bg-red-50')}>
                {c.status === 'APPROVED' ? <CheckCircle2 className="size-4 text-emerald-600" /> : <XCircle className="size-4 text-red-600" />}
                <span className="truncate">
                  {t(`membersShort.${c.requesterMember}`)} · {t(`purposes.${c.purpose}`)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function useFamily(userId: string, token: string) {
  return useQuery({ queryKey: ['live', 'cdk-family', userId], queryFn: () => call(inst.GET('/camdigikey/me/family', { params: H(token) })) });
}

function FamilyTab({ userId, token }: { userId: string; token: string }) {
  const { t } = useTranslation();
  const q = useFamily(userId, token);
  if (q.isLoading) return <Spinner />;
  if (q.isError) return <Notice tone="error" title={explain(q.error)} />;
  const people = [
    ...(q.data!.self ? [{ ...q.data!.self, lunarDateOfBirth: null as string | null, label: t('citizen.myRecord') }] : []),
    ...q.data!.children.map((c) => ({ ...c, label: t(`common.sex_${c.sex}`) })),
  ];
  if (!people.length) return <Empty>{t('citizen.noChildren')}</Empty>;
  return (
    <div className="space-y-3">
      {people.map((p) => (
        <article key={p.rootRecordId} className="rounded-2xl border border-slate-200 p-3 shadow-sm">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-lg font-bold">{p.nameKh}</div>
              <div className="font-semibold text-slate-600">{p.nameLatin}</div>
              <div className="text-sm">
                <KhDate date={p.dateOfBirth} lunar={p.lunarDateOfBirth} />
              </div>
            </div>
            <Badge tone="accent">{p.label}</Badge>
          </div>
          <div className="mt-3 flex flex-col items-center gap-1 rounded-xl bg-slate-50 p-3">
            <QRCodeSVG value={p.rootRecordId} size={132} level="M" />
            <div className="font-mono text-sm font-bold">{p.rootRecordId}</div>
            <div className="text-center text-xs text-slate-500">{t('citizen.showAtSchool')}</div>
          </div>
        </article>
      ))}
    </div>
  );
}

const actionOf = (service: string): string => {
  if (service.includes('(delivery)')) return 'action_delivery';
  if (service.includes('(publish)')) return 'action_publish';
  for (const k of ['getRecord', 'getGuardians', 'createConsentRequest', 'getConsentToken']) if (service.endsWith(k)) return `action_${k}`;
  return 'action_other';
};
const memberOf = (client: string) => (client.includes('/') ? client.split('/')[2]! : client);

function DataUseTab({ userId, token }: { userId: string; token: string }) {
  const { t, i18n } = useTranslation();
  const { time, date } = usePrefs();
  const interval = useLiveInterval();
  const family = useFamily(userId, token);
  const people = [...(family.data?.self ? [family.data.self] : []), ...(family.data?.children ?? [])];
  const [subject, setSubject] = useState<string | null>(null);
  const active = subject ?? people[0]?.rootRecordId ?? null;
  const audit = useQuery({
    queryKey: ['live', 'audit', active],
    enabled: !!active,
    queryFn: () => call(gw.GET('/audit', { params: { query: { subject: active! } } })),
    refetchInterval: interval,
  });
  if (family.isLoading) return <Spinner />;
  if (!people.length) return <Empty>{t('citizen.noChildren')}</Empty>;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1">
        {people.map((p) => (
          <button
            key={p.rootRecordId}
            onClick={() => setSubject(p.rootRecordId)}
            className={cx('rounded-full px-3 py-1 text-sm font-semibold', active === p.rootRecordId ? 'bg-accent text-white' : 'bg-slate-100')}
          >
            {i18n.language === 'km' ? p.nameKh : p.nameLatin}
          </button>
        ))}
      </div>
      {audit.isLoading ? (
        <Spinner />
      ) : !audit.data?.length ? (
        <Empty />
      ) : (
        <ol className="relative space-y-2 border-l-2 border-slate-200 pl-4">
          {[...audit.data].reverse().map((a) => {
            const ok = ['OK', 'DELIVERED', 'ACCEPTED'].includes(a.status);
            return (
              <li key={a.id} className="relative">
                <span className={cx('absolute -left-[23px] top-1.5 size-3 rounded-full ring-2 ring-white', ok ? 'bg-emerald-500' : 'bg-red-500')} />
                <div className="text-xs text-slate-500">
                  {date(a.createdAt)} · {time(a.createdAt)}
                </div>
                <div className="text-sm">
                  <b>{t(`membersShort.${memberOf(a.client)}`)}</b> {t(`citizen.${actionOf(a.service)}`)}{' '}
                  {ok ? <Chip tone="green">{t('citizen.allowed')}</Chip> : <Chip tone="red">{t('citizen.refused')}</Chip>}
                </div>
                {!ok && a.detail && <div className="text-xs text-red-700">{i18n.exists(`errors.${a.detail}`) ? t(`errors.${a.detail}`) : a.detail}</div>}
                {a.fieldsReturned.length > 0 && (
                  <div className="mt-0.5 flex flex-wrap gap-1">
                    {a.fieldsReturned
                      .filter((f) => f !== 'rootRecordId')
                      .map((f) => (
                        <Chip key={f}>{i18n.exists(`fields.${f}`) ? t(`fields.${f}`) : f}</Chip>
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

export default function Citizen() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const userId = params.get('as');
  const tab = (params.get('tab') ?? 'inbox') as 'inbox' | 'family' | 'data';
  const users = useDemoUsers();
  const session = useSession(userId);
  const qc = useQueryClient();
  const user = users.data?.find((u) => u.id === userId);
  const interval = useLiveInterval();
  const inboxCount = useQuery({
    queryKey: ['live', 'cdk-inbox', userId],
    enabled: !!session.data,
    queryFn: () => call(inst.GET('/camdigikey/me/inbox', { params: H(session.data!) })),
    refetchInterval: interval,
  });
  const badge = (inboxCount.data?.consents.length ?? 0) + (inboxCount.data?.registrations.filter((r) => r.status === 'PENDING').length ?? 0);

  // A demo reset wipes sessions: log in again transparently.
  useEffect(() => {
    if (isApiError(inboxCount.error) && inboxCount.error.status === 401 && userId) {
      try {
        sessionStorage.removeItem(`cdk:${userId}`);
      } catch {
        /* ignore */
      }
      void qc.invalidateQueries({ queryKey: ['session', userId] });
    }
  }, [inboxCount.error, userId, qc]);

  const setQ = (p: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    Object.entries(p).forEach(([k, v]) => (v === null ? next.delete(k) : next.set(k, v)));
    setParams(next, { replace: true });
  };

  const tabs = [
    { key: 'inbox', icon: Inbox, label: t('citizen.inbox'), badge },
    { key: 'family', icon: Users, label: t('citizen.family') },
    { key: 'data', icon: History, label: t('citizen.dataUse') },
  ] as const;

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
              <button onClick={() => setQ({ as: null, tab: null })} className="rounded-md p-1.5 hover:bg-white/15" title={t('citizen.switchUser')} aria-label={t('citizen.switchUser')}>
                <LogOut className="size-4" />
              </button>
            )}
          </div>
          <div className="flex-1 p-3">
            {!userId ? (
              <LoginPicker onPick={(id) => setQ({ as: id, tab: 'inbox' })} />
            ) : session.isLoading ? (
              <Spinner />
            ) : session.isError || !session.data ? (
              <Notice tone="error" title={explain(session.error)} />
            ) : tab === 'inbox' ? (
              <InboxTab userId={userId} token={session.data} />
            ) : tab === 'family' ? (
              <FamilyTab userId={userId} token={session.data} />
            ) : (
              <DataUseTab userId={userId} token={session.data} />
            )}
          </div>
          {userId && (
            <nav className="sticky bottom-0 grid grid-cols-3 border-t border-slate-200 bg-white">
              {tabs.map(({ key, icon: Icon, label, ...rest }) => (
                <button key={key} onClick={() => setQ({ tab: key })} className={cx('relative flex flex-col items-center gap-0.5 py-2 text-xs font-semibold', tab === key ? 'text-accent' : 'text-slate-500')}>
                  <Icon className="size-5" />
                  {label}
                  {'badge' in rest && rest.badge > 0 && <span className="absolute right-6 top-1 grid size-5 place-items-center rounded-full bg-red-600 text-[11px] text-white">{rest.badge}</span>}
                </button>
              ))}
            </nav>
          )}
        </div>
      </PhoneFrame>
    </Shell>
  );
}
