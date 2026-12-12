import { useMutation, useQuery } from '@tanstack/react-query';
import { BadgeCheck, Fingerprint, Hourglass, Plane } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { call, inst, type I } from '../api/client';
import { explain, toastError } from '../lib/errors';
import { fullNameEn, fullNameKh, placeText } from '../lib/fields';
import { usePrefs } from '../lib/prefs';
import { useRemoteCommand } from '../lib/remote';
import { spotlightWhenReady } from '../lib/spotlight';
import { useLiveInterval } from '../realtime/ExchangeProvider';
import { Shell } from '../ui/Shell';
import { KhDate } from '../ui/widgets';
import { Badge, Button, Card, Empty, Notice, SourceBadge, Spinner, cx } from '../ui/ui';

/**
 * Passport office (Flow 4): applications people made in the citizen portal. The record arrives from MoI over CamDX with
 * the person's consent, with their ID number verified by CamDigiKey; at the counter the office takes the photo and
 * fingerprints and issues the passport. Minors' passports, fees and renewals are a future plan.
 */
type Application = I['ClerkPassportApplicationDto'];
const TONE: Record<string, 'blue' | 'green' | 'red' | 'slate' | 'amber'> = { SENT: 'amber', READY_FOR_COUNTER: 'blue', ISSUED: 'green', FAILED: 'red', WITHDRAWN: 'slate' };
type Parent = { lastNameKh?: string; firstNameKh?: string; lastNameEn?: string; firstNameEn?: string } | null | undefined;
const parentLine = (p: Parent) => (p && (p.lastNameKh || p.firstNameKh) ? `${fullNameKh(p)} (${fullNameEn(p)})` : '—');

function ApplicationRow({ a, onDone }: { a: Application; onDone: () => void }) {
  const { t } = useTranslation();
  const { prefs, time } = usePrefs();
  const issue = useMutation({
    mutationFn: () => call(inst.POST('/passport/office/applications/{id}/issue', { params: { path: { id: a.id } } })),
    onSuccess: (r) => {
      toast.success(t('passportOffice.issuedToast', { no: r.passportNumber }));
      onDone();
    },
    onError: (e) => toastError(e),
  });
  const p = a.prefilled;
  return (
    <li className={cx('rounded-lg border p-3', a.status === 'ISSUED' ? 'border-emerald-200 bg-emerald-50/50' : 'border-slate-200')} data-testid="passport-app" data-status={a.status} data-kidc={a.rootRecordId}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          {p ? (
            <>
              <div className="text-lg font-bold" lang="km">
                {fullNameKh(p)}
              </div>
              <div className="font-semibold text-slate-600">{fullNameEn(p)}</div>
            </>
          ) : (
            <div className="flex items-center gap-1 text-sm text-slate-500">
              <Hourglass className="size-4 animate-pulse" /> {t('passportOffice.waitingRecord')}
            </div>
          )}
          <div className="text-xs text-slate-500" lang="km">
            {a.office ? (prefs.lang === 'km' ? a.office.nameKh : a.office.name) : '—'} · {time(a.createdAt)}
          </div>
        </div>
        <Badge tone={TONE[a.status] ?? 'slate'}>{t(`passport.status_${a.status}`)}</Badge>
      </div>
      {p && (
        <div className="mt-2 grid gap-1 text-sm sm:grid-cols-2">
          <div>
            <span className="text-slate-500">{t('fields.dob')}:</span> <KhDate date={p.dob} />
          </div>
          <div>
            <span className="text-slate-500">{t('fields.gender')}:</span> {p.gender ? t(`common.sex_${p.gender}`) : '—'}
          </div>
          <div className="sm:col-span-2" lang="km">
            <span className="text-slate-500">{t('fields.placeOfBirth')}:</span> {p.placeOfBirth ? placeText(p.placeOfBirth, true) : '—'}
          </div>
          <div>
            <span className="text-slate-500">{t('fields.father')}:</span> <span lang="km">{parentLine(p.father)}</span>
          </div>
          <div>
            <span className="text-slate-500">{t('fields.mother')}:</span> <span lang="km">{parentLine(p.mother)}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
            <SourceBadge source="MOI" what={t('passportOffice.fromRecord')} service="MOI/CIVIL_REGISTRY/getRecord" at={a.createdAt} />
            {a.nidNumber && (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-800">
                <BadgeCheck className="size-3.5" /> {t('passportOffice.idVerified', { nid: a.nidNumber })}
              </span>
            )}
          </div>
        </div>
      )}
      {a.status === 'READY_FOR_COUNTER' && (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 p-2">
          <p className="min-w-48 flex-1 text-sm text-slate-700">{t('passportOffice.counterHint')}</p>
          <Button icon={<Fingerprint className="size-4" />} loading={issue.isPending} onClick={() => issue.mutate()} data-testid="passport-issue">
            {t('passportOffice.issue')}
          </Button>
        </div>
      )}
      {a.status === 'ISSUED' && a.passportNumber && (
        <p className="mt-2 text-sm font-semibold text-emerald-800" data-testid="passport-issued">
          {t('passport.issued', { no: a.passportNumber })}
          {a.expiresAt && (
            <span className="font-normal text-slate-600">
              {' '}
              · {t('passport.validUntil')} <KhDate date={a.expiresAt} />
            </span>
          )}
        </p>
      )}
      {a.status === 'ISSUED' && a.outdatedFields.length > 0 && (
        <p className="mt-2 rounded bg-amber-50 px-2 py-1 text-sm text-amber-900" data-testid="passport-outdated-office">
          {t('passportOffice.outdated', { fields: a.outdatedFields.join(', ') })}
        </p>
      )}
      {a.status === 'FAILED' && <p className="mt-2 text-sm text-red-800">{a.errorCode ? t(`errors.${a.errorCode}`, { defaultValue: a.errorMessage ?? a.errorCode }) : a.errorMessage}</p>}
    </li>
  );
}

export default function PassportOffice() {
  const { t } = useTranslation();
  const interval = useLiveInterval();
  const q = useQuery({ queryKey: ['live', 'passport-office'], queryFn: () => call(inst.GET('/passport/office/applications')), refetchInterval: interval || 3000 });

  // Presenter remote: at the counter, issue the passport of the application waiting for it.
  useRemoteCommand<{ rootRecordId?: string }>('passport.issue', async (p) => {
    const data = (await q.refetch()).data ?? [];
    const a = data.find((x) => x.status === 'READY_FOR_COUNTER' && (!p.rootRecordId || x.rootRecordId === p.rootRecordId));
    if (!a) throw new Error('No application is waiting at the counter');
    spotlightWhenReady(`[data-kidc="${a.rootRecordId}"]`, 2000);
    await new Promise((r) => setTimeout(r, 1200));
    const r = await call(inst.POST('/passport/office/applications/{id}/issue', { params: { path: { id: a.id } } }));
    void q.refetch();
    return r;
  });

  return (
    <Shell inst="passport">
      <div className="mx-auto max-w-4xl space-y-4">
        <Card
          title={
            <span className="flex items-center gap-2">
              <Plane className="size-5" /> {t('passportOffice.applications')}
            </span>
          }
        >
          <p className="mb-3 text-sm text-slate-600">{t('passportOffice.hint')}</p>
          {q.isLoading ? (
            <Spinner />
          ) : q.isError ? (
            <Notice tone="error" title={explain(q.error)} />
          ) : !q.data?.length ? (
            <Empty>{t('passportOffice.none')}</Empty>
          ) : (
            <ul className="space-y-2" data-testid="passport-apps">
              {q.data.map((a) => (
                <ApplicationRow key={a.id} a={a} onDone={() => void q.refetch()} />
              ))}
            </ul>
          )}
        </Card>
      </div>
    </Shell>
  );
}
