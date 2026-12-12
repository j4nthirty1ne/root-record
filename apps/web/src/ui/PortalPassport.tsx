import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, CheckCircle2, Lock, MapPin, Plane, Send } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { call, inst } from '../api/client';
import { explain, toastError } from '../lib/errors';
import { placeText, useFieldLabel } from '../lib/fields';
import { portalHeader } from '../lib/portal';
import { usePrefs } from '../lib/prefs';
import { useRemoteCommand } from '../lib/remote';
import { spotlight, spotlightWhenReady } from '../lib/spotlight';
import { useExchange, useLiveInterval } from '../realtime/ExchangeProvider';
import { Badge, Button, Field, Notice, Select, SourceBadge, Spinner, cx } from './ui';
import { KhDate } from './widgets';

/**
 * Flow 4: a passport, applied for by the adult themself. Their details come from their ID card (the register at MoI),
 * their ID number was verified by CamDigiKey at sign-in; they pick a passport office and confirm once (their consent,
 * requester PASSPORT). The office pulls the record from MoI. Fetched for each view; the portal stores none of it.
 */
const H = portalHeader;
/** The person applied, or the passport office told them (notifyCitizen): the view may have changed. */
const PASSPORT_CHANGES = /submitPassportApplication|notifyCitizen/;
const STATUS_TONE: Record<string, 'blue' | 'green' | 'red' | 'slate' | 'amber'> = { SENT: 'amber', READY_FOR_COUNTER: 'blue', ISSUED: 'green', FAILED: 'red', WITHDRAWN: 'slate' };

export function Passport({ token, userId }: { token: string; userId: string }) {
  const { t } = useTranslation();
  const label = useFieldLabel();
  const { prefs, time } = usePrefs();
  const qc = useQueryClient();
  const interval = useLiveInterval();
  // Not 'live': it reads the passport office and MoI over CamDX, so refreshing on every message would loop.
  const q = useQuery({ queryKey: ['portal-passport', userId], queryFn: () => call(inst.GET('/portal/me/passport', { params: H(token) })), refetchInterval: interval });
  const { subscribe } = useExchange();
  const { refetch } = q;
  useEffect(() => subscribe((row) => PASSPORT_CHANGES.test(row.service) && void refetch()), [subscribe, refetch]);
  const [open, setOpen] = useState(false);
  const [officeId, setOfficeId] = useState('');
  const apply = useMutation({
    mutationFn: (office: string) => call(inst.POST('/portal/me/passport', { params: H(token), body: { officeId: office } })),
    onSuccess: () => {
      setOpen(false);
      void qc.invalidateQueries({ queryKey: ['portal-passport', userId] });
      spotlightWhenReady('[data-testid="passport-applications"]', 4000, { block: 'start' });
    },
    onError: (e) => toastError(e),
  });
  // Presenter remote: the person opens the form, picks the office and confirms.
  useRemoteCommand<{ userId: string; officeId: string }>('portal.passportApply', async (p) => {
    if (p.userId !== userId) throw new Error(`The portal is signed in as ${userId}, not ${p.userId}`);
    setOpen(true);
    setOfficeId(p.officeId);
    window.setTimeout(() => spotlight('[data-testid="passport-confirm"]'), 80);
    await new Promise((r) => setTimeout(r, 1400));
    return apply.mutateAsync(p.officeId);
  });

  if (q.isLoading) return <Spinner />;
  if (q.isError || !q.data) return <Notice tone="error" title={explain(q.error)} />;
  const { form, me, eligibility, applications } = q.data;
  const office = officeId || form.offices[0]?.id || '';
  const card = me.card;

  return (
    <div className="space-y-3" data-testid="passport">
      {!eligibility.selectable && eligibility.reason && eligibility.reason !== 'HAS_PASSPORT' && eligibility.reason !== 'ALREADY_APPLIED' && (
        <p className="rounded-lg bg-slate-50 px-3 py-2.5 text-sm text-slate-600" data-testid="passport-not-yet">
          {t(`passport.reason_${eligibility.reason}`, { n: form.minAge })}
        </p>
      )}
      {eligibility.selectable && !open && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 p-3">
          <Plane className="size-5 shrink-0 text-cyan-700" />
          <p className="min-w-48 flex-1 text-sm text-slate-700">{t('passport.canApply')}</p>
          <Button onClick={() => setOpen(true)} data-testid="passport-open">
            {t('passport.apply')}
          </Button>
        </div>
      )}
      {eligibility.selectable && open && (
        <div className="space-y-3 rounded-xl border border-cyan-300 bg-white p-3 ring-1 ring-cyan-100" data-testid="passport-form">
          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-600">
            <Lock className="size-3.5" /> {t('passport.fromCard')}
            <SourceBadge source="MOI" what={t('passport.fromCard')} service="MOI/CIVIL_REGISTRY/getIdCard" />
          </div>
          {card ? (
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
              <div>
                <dt className="text-xs font-semibold text-slate-500">{t('fields.nameKh')}</dt>
                <dd className="font-semibold" lang="km">
                  {card.lastNameKh} {card.firstNameKh}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold text-slate-500">{t('fields.nameEn')}</dt>
                <dd className="font-semibold">
                  {card.lastNameEn} {card.firstNameEn}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold text-slate-500">{t('fields.dob')}</dt>
                <dd className="font-semibold">
                  <KhDate date={card.dob} />
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold text-slate-500">{t('fields.gender')}</dt>
                <dd className="font-semibold">{t(`common.sex_${card.gender}`)}</dd>
              </div>
              <div className="col-span-2">
                <dt className="text-xs font-semibold text-slate-500">{t('fields.placeOfBirth')}</dt>
                <dd className="font-semibold" lang="km">
                  {placeText(card.placeOfBirth, true)}
                </dd>
              </div>
              <div className="col-span-2">
                <dt className="text-xs font-semibold text-slate-500">{t('passport.idNumber')}</dt>
                <dd className="flex items-center gap-1 font-mono font-semibold">
                  {me.nid} <BadgeCheck className="size-4 text-emerald-600" aria-label={t('passport.verified')} />
                  <span className="font-sans text-xs font-normal text-emerald-700">{t('passport.verified')}</span>
                </dd>
              </div>
            </dl>
          ) : (
            <p className="text-sm text-slate-500">{t('passport.noCard')}</p>
          )}
          <p className="text-xs text-slate-600">{t('passport.officeReceives')}</p>
          <Field label={t('passport.office')} className="max-w-md">
            <Select value={office} onChange={(e) => setOfficeId(e.target.value)} data-testid="passport-office">
              {form.offices.map((o) => (
                <option key={o.id} value={o.id}>
                  {prefs.lang === 'km' ? o.nameKh : o.name}
                </option>
              ))}
            </Select>
          </Field>
          <div className="space-y-2 rounded-lg bg-slate-50 p-3">
            <p className="text-sm text-slate-700">{t('passport.consentLine')}</p>
            <Button icon={<Send className="size-4" />} loading={apply.isPending} disabled={!office} onClick={() => apply.mutate(office)} data-testid="passport-confirm">
              {t('passport.confirm')}
            </Button>
          </div>
        </div>
      )}
      {applications.length > 0 && (
        <ul className="space-y-2" data-testid="passport-applications">
          {applications.map((a) => (
            <li key={a.id} className={cx('rounded-lg border p-3', a.status === 'ISSUED' ? 'border-emerald-200 bg-emerald-50/50' : 'border-slate-200')} data-testid="passport-application" data-status={a.status}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-bold">{t('passport.ordinary')}</div>
                  {a.office && (
                    <div className="flex items-center gap-1 text-sm text-slate-600" lang="km">
                      <MapPin className="size-3.5" /> {prefs.lang === 'km' ? a.office.nameKh : a.office.name}
                    </div>
                  )}
                </div>
                <Badge tone={STATUS_TONE[a.status] ?? 'slate'}>{t(`passport.status_${a.status}`)}</Badge>
              </div>
              {a.status === 'READY_FOR_COUNTER' && <p className="mt-2 text-sm text-cyan-900">{t('passport.comeToOffice')}</p>}
              {a.status === 'ISSUED' && a.outdatedFields.length > 0 && (
                <div className="mt-2" data-testid="passport-outdated">
                  <Notice tone="warning" title={t('correctionFollowUp.passportTitle')}>
                    {t('correctionFollowUp.passportText', { fields: a.outdatedFields.map((f) => label(f)).join(', ') })}
                  </Notice>
                </div>
              )}
              {a.status === 'ISSUED' && a.passportNumber && (
                <p className="mt-2 flex flex-wrap items-center gap-1 text-sm font-semibold text-emerald-800">
                  <CheckCircle2 className="size-4" /> {t('passport.issued', { no: a.passportNumber })}
                  {a.expiresAt && (
                    <span className="font-normal text-slate-600">
                      · {t('passport.validUntil')} <KhDate date={a.expiresAt} />
                    </span>
                  )}
                </p>
              )}
              <div className="mt-1 text-xs text-slate-500">{time(a.issuedAt ?? a.createdAt)}</div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
