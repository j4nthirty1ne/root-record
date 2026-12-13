import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, CheckCircle2, IdCard, Lock, MapPin, Send } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { call, inst, type I } from '../api/client';
import { explain, toastError } from '../lib/errors';
import { fullNameEn, fullNameKh } from '../lib/fields';
import { portalHeader } from '../lib/portal';
import { usePrefs } from '../lib/prefs';
import { useRemoteCommand } from '../lib/remote';
import { spotlight, spotlightWhenReady } from '../lib/spotlight';
import { useExchange, useLiveInterval } from '../realtime/ExchangeProvider';
import { VillagePicker } from './AreaPicker';
import { Badge, Button, Field, Notice, Select, SourceBadge, Spinner, cx } from './ui';
import { KhDate } from './widgets';

/**
 * Flow 3: a first national ID card, applied for in the citizen portal. From 15 the parent picks the child, an ID office
 * and the current address, and confirms once (the consent, requester GDI). GDI pulls the record from MoI itself; the
 * teen goes to the office for the photo and fingerprints. Everything is fetched from GDI and MoI for each view.
 */
type Cards = I['PortalIdCardsDto'];
type Child = I['PortalIdChildDto'];
const H = portalHeader;
/** GDI sent the application on, or told the family (notifyCitizen): the view may have changed. */
const ID_CHANGES = /submitIdApplication|notifyCitizen|registerNationalId/;

export function useIdCards(token: string, userId: string) {
  const interval = useLiveInterval();
  // Not 'live': it reads GDI and MoI over CamDX, so refreshing on every message would loop.
  const q = useQuery({ queryKey: ['portal-id-cards', userId], queryFn: () => call(inst.GET('/portal/me/id-cards', { params: H(token) })), refetchInterval: interval });
  const { subscribe } = useExchange();
  const { refetch } = q;
  useEffect(() => subscribe((row) => ID_CHANGES.test(row.service) && void refetch()), [subscribe, refetch]);
  return q;
}

/** The reminder in "For you": children who can get their first card now. */
export function IdCardReminder({ token, userId, onApply }: { token: string; userId: string; onApply: (kidc: string) => void }) {
  const { t } = useTranslation();
  const { n } = usePrefs();
  const q = useIdCards(token, userId);
  const ready = (q.data?.children ?? []).filter((c) => c.eligibility.selectable);
  if (!ready.length) return null;
  return (
    <ul className="space-y-2" data-testid="id-card-reminder">
      {ready.map((c) => (
        <li key={c.kidc} className="flex flex-wrap items-center gap-4 rounded-2xl border border-l-4 border-gold-300/80 border-l-gold-500 bg-gold-50 p-4">
          <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-white text-ink-900 ring-1 ring-gold-300">
            <IdCard className="size-5" />
          </span>
          <span className="min-w-48 flex-1 font-semibold text-ink-900">{t('idApply.reminder', { name: fullNameKh(c), age: n(c.age) })}</span>
          <Button className="ml-auto" onClick={() => onApply(c.kidc)} data-testid="id-card-reminder-apply">
            {t('idApply.apply')}
          </Button>
        </li>
      ))}
    </ul>
  );
}

const parentLine = (p: Child['mother']) => (p ? `${fullNameKh(p)} · ${fullNameEn(p)}` : '—');

function ApplyForm({ child, form, token, userId, onDone }: { child: Child; form: Cards['form']; token: string; userId: string; onDone: () => void }) {
  const { t } = useTranslation();
  const { prefs } = usePrefs();
  const qc = useQueryClient();
  const [officeId, setOfficeId] = useState(form.offices[0]?.id ?? '');
  const [village, setVillage] = useState<string | null>(null);
  const apply = useMutation({
    mutationFn: (v: { officeId: string; residenceVillageCode: string }) => call(inst.POST('/portal/me/id-cards', { params: H(token), body: { kidc: child.kidc, ...v } })),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['portal-id-cards', userId] });
      spotlightWhenReady('[data-testid="id-applications"]', 4000, { block: 'start' });
      onDone();
    },
    onError: (e) => toastError(e),
  });
  // Presenter remote: the parent picks the office and the current address, and confirms.
  useRemoteCommand<{ userId: string; kidc: string; officeId: string; residenceVillageCode: string }>('portal.idApply', async (p) => {
    if (p.userId !== userId || p.kidc !== child.kidc) throw new Error(`This form is for ${child.kidc} (${userId})`);
    setOfficeId(p.officeId);
    setVillage(p.residenceVillageCode);
    window.setTimeout(() => spotlight('[data-testid="id-apply-confirm"]'), 50);
    await new Promise((r) => setTimeout(r, 1200));
    return apply.mutateAsync({ officeId: p.officeId, residenceVillageCode: p.residenceVillageCode });
  });
  return (
    <div className="space-y-3 rounded-xl border border-sky-300 bg-white p-3 ring-1 ring-sky-100" data-testid="id-apply-form" data-kidc={child.kidc}>
      <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-600">
        <Lock className="size-3.5" /> {t('idApply.fromRecord')}
        <SourceBadge source="MOI" what={t('idApply.fromRecord')} service="MOI/CIVIL_REGISTRY/getChildren" />
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
        <div>
          <dt className="text-xs font-semibold text-slate-500">{t('fields.nameKh')}</dt>
          <dd className="font-semibold" lang="km">
            {fullNameKh(child)}
          </dd>
        </div>
        <div>
          <dt className="text-xs font-semibold text-slate-500">{t('fields.nameEn')}</dt>
          <dd className="font-semibold">{fullNameEn(child)}</dd>
        </div>
        <div>
          <dt className="text-xs font-semibold text-slate-500">{t('fields.dob')}</dt>
          <dd className="font-semibold">
            <KhDate date={child.dob} />
          </dd>
        </div>
        <div>
          <dt className="text-xs font-semibold text-slate-500">{t('fields.gender')}</dt>
          <dd className="font-semibold">{t(`common.sex_${child.gender}`)}</dd>
        </div>
        <div className="col-span-2 sm:col-span-1">
          <dt className="text-xs font-semibold text-slate-500">{t('fields.father')}</dt>
          <dd className="font-semibold" lang="km">
            {parentLine(child.father)}
          </dd>
        </div>
        <div className="col-span-2 sm:col-span-1">
          <dt className="text-xs font-semibold text-slate-500">{t('fields.mother')}</dt>
          <dd className="font-semibold" lang="km">
            {parentLine(child.mother)}
          </dd>
        </div>
      </dl>
      <Field label={t('idApply.office')} className="max-w-md">
        <Select value={officeId} onChange={(e) => setOfficeId(e.target.value)} data-testid="id-apply-office">
          {form.offices.map((o) => (
            <option key={o.id} value={o.id}>
              {prefs.lang === 'km' ? o.nameKh : o.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t('idApply.address')} hint={t('idApply.addressHint')}>
        <VillagePicker villageCode={village} onChange={(c) => setVillage(c.villageCode || null)} label={t('idApply.address')} />
      </Field>
      <div className="space-y-2 rounded-lg bg-slate-50 p-3">
        <p className="text-sm text-slate-700">{t('idApply.consentLine', { name: fullNameKh(child) })}</p>
        <Button
          icon={<Send className="size-4" />}
          loading={apply.isPending}
          disabled={!officeId || !village}
          onClick={() => village && apply.mutate({ officeId, residenceVillageCode: village })}
          data-testid="id-apply-confirm"
        >
          {t('idApply.confirm')}
        </Button>
      </div>
    </div>
  );
}

const STATUS_TONE: Record<string, 'blue' | 'green' | 'red' | 'slate' | 'amber'> = { SENT: 'amber', READY_FOR_COUNTER: 'blue', ISSUED: 'green', FAILED: 'red', WITHDRAWN: 'slate' };

/** "National ID card": apply for a child from 15, and follow the application up to the card and the hand-over. */
export function IdCards({ token, userId, openFor, onOpen }: { token: string; userId: string; openFor: string | null; onOpen: (kidc: string | null) => void }) {
  const { t } = useTranslation();
  const { prefs, time, n } = usePrefs();
  const q = useIdCards(token, userId);
  if (q.isLoading) return <Spinner />;
  if (q.isError || !q.data) return <Notice tone="error" title={explain(q.error)} />;
  const { form, children, applications } = q.data;
  const teens = children.filter((c) => c.age >= form.minAge);
  return (
    <div className="space-y-3" data-testid="id-cards">
      {!teens.length && !applications.length && <p className="rounded-lg bg-slate-50 px-3 py-2.5 text-sm text-slate-500">{t('idApply.noneYet', { n: n(form.minAge) })}</p>}
      {teens
        .filter((c) => c.eligibility.selectable)
        .map((c) =>
          openFor === c.kidc ? (
            <ApplyForm key={c.kidc} child={c} form={form} token={token} userId={userId} onDone={() => onOpen(null)} />
          ) : (
            <div key={c.kidc} className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 p-3">
              <div className="min-w-48 flex-1">
                <div className="font-bold" lang="km">
                  {fullNameKh(c)}
                </div>
                <div className="text-sm text-slate-600">
                  {fullNameEn(c)} · {t('school.portalAge', { n: n(c.age) })}
                </div>
              </div>
              <Button onClick={() => onOpen(c.kidc)} data-testid="id-card-apply">
                {t('idApply.apply')}
              </Button>
            </div>
          ),
        )}
      {applications.length > 0 && (
        <ul className="space-y-2" data-testid="id-applications">
          {applications.map((a) => (
            <li key={a.id} className={cx('rounded-lg border p-3', a.status === 'ISSUED' ? 'border-emerald-200 bg-emerald-50/50' : 'border-slate-200')} data-testid="id-application" data-status={a.status}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-bold" lang="km">
                    {a.child ? fullNameKh(a.child) : a.rootRecordId}
                  </div>
                  {a.office && (
                    <div className="flex items-center gap-1 text-sm text-slate-600" lang="km">
                      <MapPin className="size-3.5" /> {prefs.lang === 'km' ? a.office.nameKh : a.office.name}
                    </div>
                  )}
                </div>
                <Badge tone={STATUS_TONE[a.status] ?? 'slate'}>{t(`idApply.status_${a.status}`)}</Badge>
              </div>
              {a.status === 'READY_FOR_COUNTER' && <p className="mt-2 text-sm text-sky-900">{t('idApply.comeToOffice')}</p>}
              {a.status === 'ISSUED' && (
                <div className="mt-2 space-y-1 text-sm">
                  <p className="flex items-center gap-1 font-semibold text-emerald-800">
                    <CheckCircle2 className="size-4" /> {t('idApply.issued', { nid: a.nid })}
                  </p>
                  <p className="flex items-start gap-1 text-slate-700">
                    <BadgeCheck className="mt-0.5 size-4 shrink-0 text-emerald-700" /> {t('idApply.handOver', { name: a.child ? fullNameKh(a.child) : '' })}
                  </p>
                </div>
              )}
              <div className="mt-1 text-xs text-slate-500">{time(a.issuedAt ?? a.createdAt)}</div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
