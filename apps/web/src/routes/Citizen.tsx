import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, Baby, Building2, CheckCircle2, Clock, History, IdCard, Inbox, Info, Loader2, Lock, LogIn, LogOut, ScanFace, ScanLine, ShieldAlert, Users, XCircle } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { call, gw, inst, isApiError, type I } from '../api/client';
import { explain, toastError } from '../lib/errors';
import { fullNameEn, fullNameKh, useFieldLabel } from '../lib/fields';
import { kidcQrPayload } from '../lib/format';
import { usePrefs } from '../lib/prefs';
import { useDemoUsers } from '../lib/queries';
import { cdkHeader, useCdkSession } from '../lib/camdigikey';
import { useRemoteCommand } from '../lib/remote';
import { spotlight } from '../lib/spotlight';
import { useExchange, useLiveInterval } from '../realtime/ExchangeProvider';
import { NationalIdCard } from '../ui/IdCard';
import { Shell } from '../ui/Shell';
import { KhDate, Kidc, PhoneFrame } from '../ui/widgets';
import { Badge, Button, Chip, Empty, Field, Input, Notice, Select, SourceBadge, Spinner, cx } from '../ui/ui';

const H = cdkHeader;
const useSession = useCdkSession;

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
 * account is linked to their birth record, so from then on they approve requests about themself.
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

function ConsentCard({ c, token, onDone }: { c: I['InboxConsentDto']; token: string; onDone: () => void }) {
  const { t, i18n } = useTranslation();
  const label = useFieldLabel();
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
        {c.approverRule === 'GUARDIAN' && (c.subject.age ?? 0) >= 15 && (
          <div className="flex items-start gap-1.5 rounded-lg bg-sky-50 p-2 text-xs text-sky-900" data-testid="parent-approves">
            <Info className="mt-0.5 size-3.5 shrink-0" />
            {t('citizen.parentApproves', { name: subjectName, age: n(c.subject.age ?? 15) })}
          </div>
        )}
        <div>
          <div className="mb-1 text-slate-500">{t('citizen.fieldsAsked')}:</div>
          <ul className="flex flex-wrap gap-1">
            {c.fields.map((f) => (
              <li key={f} className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold">
                {label(f)}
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

/** A decision already taken. An approved consent can be withdrawn here: CamDX refuses its token from then on. */
function RecentDecision({ c, token, onDone }: { c: I['InboxConsentDto']; token: string; onDone: () => void }) {
  const { t } = useTranslation();
  const revoke = useMutation({
    mutationFn: () => call(inst.POST('/camdigikey/consent-requests/{id}/revoke', { params: { path: { id: c.id }, ...H(token) } })),
    onSuccess: () => {
      toast.success(t('citizen.withdrawn'));
      onDone();
    },
    onError: (e) => toastError(e),
  });
  const approved = c.status === 'APPROVED';
  const revoked = c.status === 'REVOKED';
  return (
    <li
      data-testid="recent-decision"
      data-status={c.status}
      className={cx('flex items-center gap-2 rounded-lg p-2', approved ? 'bg-emerald-50' : revoked ? 'bg-amber-50' : 'bg-red-50')}
    >
      {approved ? (
        <CheckCircle2 className="size-4 shrink-0 text-emerald-600" />
      ) : revoked ? (
        <Ban className="size-4 shrink-0 text-amber-700" />
      ) : (
        <XCircle className="size-4 shrink-0 text-red-600" />
      )}
      <span className="min-w-0 flex-1 truncate">
        {t(`membersShort.${c.requesterMember}`)} · {t(`purposes.${c.purpose}`, { defaultValue: c.purpose })}
        {revoked && <span className="ml-1 font-semibold text-amber-800">· {t('citizen.withdrawnShort')}</span>}
      </span>
      {approved && c.canRevoke && (
        <Button variant="secondary" className="shrink-0 px-2 py-0.5 text-xs" loading={revoke.isPending} onClick={() => revoke.mutate()} data-testid="revoke-consent">
          {t('citizen.withdraw')}
        </Button>
      )}
    </li>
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
      toast.success(t('citizen.confirmedBirth', { id: r.kidc }));
      void q.refetch();
      void qc.invalidateQueries({ queryKey: ['cdk-family', userId] });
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
            <Baby className="size-5" /> <b>{t(r.confirmerRole === 'SUBJECT' ? 'citizen.confirmOwnBirth' : 'citizen.confirmBirth')}</b>
          </div>
          <div className="space-y-1 p-3 text-sm">
            <div className="text-lg font-bold">{r.child.nameKh}</div>
            <div className="font-semibold text-slate-600">{r.child.nameEn}</div>
            <div>
              {t(`common.sex_${r.child.gender}`)} · <KhDate date={r.child.dob} />
            </div>
            {r.placeOfBirth && <div className="text-slate-500">{r.placeOfBirth}</div>}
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
                <CheckCircle2 className="size-4 text-emerald-600" /> {r.child.nameKh} · <span className="font-mono text-xs">{r.kidc}</span>
              </li>
            ))}
            {d.recentDecisions.map((c) => (
              <RecentDecision key={c.id} c={c} token={token} onDone={() => void q.refetch()} />
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** A birth record is issued or corrected: the family list may have changed. */
const FAMILY_CHANGES = /^EVENT record\.(created|corrected) \(publish\)$/;

/**
 * Not a 'live' query: reading the family is itself a CamDX message (getChildren), which would invalidate every live
 * query and so call getChildren again, several times a second. It refreshes only when a record is created or corrected.
 */
function useFamily(userId: string, token: string) {
  const { subscribe } = useExchange();
  const q = useQuery({ queryKey: ['cdk-family', userId], queryFn: () => call(inst.GET('/camdigikey/me/family', { params: H(token) })) });
  const { refetch } = q;
  useEffect(() => subscribe((row) => FAMILY_CHANGES.test(row.service) && void refetch()), [subscribe, refetch]);
  return q;
}

/** The signed-in young person and their children, as one list of birth records. */
interface Person {
  kidc: string;
  nameKh: string;
  nameEn: string;
  dob: string;
  lunarDob: string | null;
  gender: string | null;
}
function peopleOf(data: I['FamilyDto'] | undefined): Person[] {
  if (!data) return [];
  return [
    ...(data.self ? [{ kidc: data.self.rootRecordId, nameKh: data.self.nameKh, nameEn: data.self.nameLatin, dob: data.self.dateOfBirth, lunarDob: null, gender: null }] : []),
    ...data.children.map((c) => ({ kidc: c.kidc, nameKh: fullNameKh(c), nameEn: fullNameEn(c), dob: c.dob, lunarDob: c.lunarDob, gender: c.gender })),
  ];
}

function FamilyTab({ userId, token }: { userId: string; token: string }) {
  const { t } = useTranslation();
  const q = useFamily(userId, token);
  if (q.isLoading) return <Spinner />;
  if (q.isError) return <Notice tone="error" title={explain(q.error)} />;
  const people = peopleOf(q.data).map((p) => ({ ...p, label: p.gender ? t(`common.sex_${p.gender}`) : t('citizen.myRecord') }));
  if (!people.length) return <Empty>{t('citizen.noChildren')}</Empty>;
  return (
    <div className="space-y-3">
      {people.map((p) => (
        <article key={p.kidc} className="rounded-2xl border border-slate-200 p-3 shadow-sm">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-lg font-bold">{p.nameKh}</div>
              <div className="font-semibold text-slate-600">{p.nameEn}</div>
              <div className="text-sm">
                <KhDate date={p.dob} lunar={p.lunarDob} />
              </div>
            </div>
            <Badge tone="accent">{p.label}</Badge>
          </div>
          <div className="mt-3 flex flex-col items-center gap-1 rounded-xl bg-slate-50 p-3">
            <QRCodeSVG value={kidcQrPayload(p.kidc)} size={132} level="M" />
            <Kidc id={p.kidc} className="items-center text-center text-sm" />
            <div className="text-center text-xs text-slate-500">{t('citizen.showAtSchool')}</div>
          </div>
        </article>
      ))}
    </div>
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

function DataUseTab({ userId, token }: { userId: string; token: string }) {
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
  if (!people.length) return <Empty>{t('citizen.noChildren')}</Empty>;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1">
        {people.map((p) => (
          <button
            key={p.kidc}
            onClick={() => setSubject(p.kidc)}
            className={cx('rounded-full px-3 py-1 text-sm font-semibold', active === p.kidc ? 'bg-accent text-white' : 'bg-slate-100')}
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

export default function Citizen() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const userId = params.get('as');
  const tab = (params.get('tab') ?? 'inbox') as 'inbox' | 'family' | 'card' | 'data';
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
    { key: 'card', icon: IdCard, label: t('citizen.idCard') },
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
              <RegisterWithIdCard onRegistered={(id) => setQ({ as: id, tab: 'card', register: null })} onBack={() => setQ({ register: null })} />
            ) : !userId ? (
              <LoginPicker onPick={(id) => setQ({ as: id, tab: 'inbox' })} onRegister={() => setQ({ register: '1' })} />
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
            ) : tab === 'inbox' ? (
              <InboxTab userId={userId} token={session.data} />
            ) : tab === 'family' ? (
              <FamilyTab userId={userId} token={session.data} />
            ) : tab === 'card' ? (
              <IdCardTab userId={userId} token={session.data} />
            ) : (
              <DataUseTab userId={userId} token={session.data} />
            )}
          </div>
          {userId && (
            <nav className="sticky bottom-0 grid grid-cols-4 border-t border-slate-200 bg-white">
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
