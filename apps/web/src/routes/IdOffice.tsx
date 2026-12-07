import { useMutation, useQuery } from '@tanstack/react-query';
import { Camera, Fingerprint, Hourglass, IdCard, RefreshCcw } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { call, inst, type I } from '../api/client';
import { explain, toastError } from '../lib/errors';
import { fullNameEn, fullNameKh, placeText, useFieldLabel } from '../lib/fields';
import { extractRootRecordId } from '../lib/format';
import { usePrefs } from '../lib/prefs';
import { useLiveInterval } from '../realtime/ExchangeProvider';
import { Shell } from '../ui/Shell';
import { KhDate, QrInput } from '../ui/widgets';
import { Badge, Button, Card, Empty, Notice, ReadOnlyValue, SourceBadge, Spinner, StatusBadge } from '../ui/ui';

function Application({ app }: { app: I['IdApplicationDto'] }) {
  const { t } = useTranslation();
  const label = useFieldLabel();
  const { prefs } = usePrefs();
  const p = app.prefilled;
  const nat = (code: string | null | undefined) => (code === 'KHM' ? (prefs.lang === 'km' ? 'ខ្មែរ' : 'Cambodian') : (code ?? '—'));
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-sm text-slate-500">{app.rootRecordId}</span>
          <SourceBadge source="MOI" what={t('fields.parents')} service="MOI/CIVIL_REGISTRY/getRecord" at={app.createdAt} />
          <SourceBadge source="CamDigiKey" what="consent" service="CAMDIGIKEY/CONSENT/getConsentToken" at={app.createdAt} />
        </span>
        <StatusBadge status={app.status} />
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <ReadOnlyValue label={t('fields.nameKh')} value={fullNameKh(p)} />
        <ReadOnlyValue label={t('fields.nameEn')} value={fullNameEn(p)} />
        <ReadOnlyValue label={t('fields.dob')} value={<KhDate date={p.dob} lunar={p.lunarDob} />} />
        <ReadOnlyValue label={t('fields.gender')} value={p.gender ? t(`common.sex_${p.gender}`) : '—'} />
        <ReadOnlyValue label={t('fields.placeOfBirth')} value={placeText(p.placeOfBirth) || '—'} />
        <ReadOnlyValue label={t('fields.nationality')} value={nat(p.nationality)} />
        {(['father', 'mother'] as const).map((role) => {
          const x = p[role];
          return (
            <ReadOnlyValue
              key={role}
              label={t(`fields.${role}`)}
              value={
                x ? (
                  <span>
                    {fullNameKh(x)} ({fullNameEn(x)})
                    <span className="block text-xs font-normal text-slate-500">
                      {[x.idNumber, x.dob, nat(x.nationality)].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                ) : (
                  '—'
                )
              }
            />
          );
        })}
        <div className="sm:col-span-2">
          <ReadOnlyValue label={t('fields.residenceAtBirth')} value={placeText(p.residenceAtBirth) || '—'} />
        </div>
        {p.registerBookNo && (
          <div className="sm:col-span-2">
            <ReadOnlyValue
              label={`${t('fields.registerBookNo')} / ${t('fields.certificateNo')}`}
              value={`${p.registerBookNo} / ${p.certificateNo ?? '—'} · ${p.issuedAtPlace ?? ''}`}
            />
          </div>
        )}
      </div>
      {app.changeLog.length > 0 && (
        <div className="rounded-lg bg-accent-soft p-2 text-sm">
          <Badge tone="accent">
            <RefreshCcw className="size-3.5" /> {t('school.updated')}
          </Badge>
          <ul className="mt-1">
            {app.changeLog.map((c) => (
              <li key={`${c.sourceEventId}-${c.field}`}>
                <b>{label(c.field)}</b>: <span className="text-red-700 line-through">{String(c.oldValue)}</span> →{' '}
                <span className="font-semibold text-emerald-700">{String(c.newValue)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="grid grid-cols-2 gap-2">
        {[
          [Camera, t('idOffice.photo')],
          [Fingerprint, t('idOffice.fingerprints')],
        ].map(([Icon, label]) => {
          const I2 = Icon as typeof Camera;
          return (
            <div key={label as string} className="grid h-28 place-items-center rounded-xl border-2 border-dashed border-amber-300 bg-amber-50 text-amber-800">
              <div className="text-center">
                <I2 className="mx-auto size-8" />
                <div className="text-sm font-semibold">{label as string}</div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function IdOffice() {
  const { t } = useTranslation();
  const interval = useLiveInterval();
  const [dismissed, setDismissed] = useState<string | null>(null);
  const apps = useQuery({ queryKey: ['live', 'gdi-apps'], queryFn: () => call(inst.GET('/gdi/id-applications')), refetchInterval: interval });
  // Newest request — also picks up requests started from the presenter panel.
  const ar = useQuery({
    queryKey: ['live', 'gdi-access'],
    queryFn: () => call(inst.GET('/gdi/access-requests')),
    refetchInterval: (q) => (q.state.data?.[0]?.status === 'REQUESTED' ? 3000 : interval),
  });
  const request = useMutation({
    mutationFn: (rootRecordId: string) => call(inst.POST('/gdi/access-requests', { body: { rootRecordId } })),
    onSuccess: () => void ar.refetch(),
    onError: (e) => toastError(e),
  });
  const newest = ar.data?.[0];
  const a = newest && newest.id !== dismissed ? newest : undefined;
  const arId = a?.id ?? null;
  const setArId = (_: null) => setDismissed(newest?.id ?? null);
  const shown = a?.application ?? (!a ? apps.data?.[0] : undefined);

  return (
    <Shell inst="idOffice">
      <div className="grid gap-4 lg:grid-cols-[1fr_1.2fr]">
        <div className="space-y-4">
          <Card title={t('idOffice.apply')}>
            <p className="mb-2 text-sm text-slate-600">{t('idOffice.enterId')}</p>
            <QrInput
              buttonLabel={t('idOffice.request')}
              placeholder="1155679172"
              loading={request.isPending}
              onCode={(raw) => {
                const id = extractRootRecordId(raw);
                if (!id) return void toast.warning(t('school.notAnId'));
                request.mutate(id);
              }}
            />
            {a?.status === 'REQUESTED' && (
              <div className="mt-3">
                <Notice tone="warning" title={t('idOffice.waiting')}>
                  <Hourglass className="inline size-4 animate-pulse" /> <span className="font-mono">{a.rootRecordId}</span>
                </Notice>
              </div>
            )}
            {a?.status === 'REJECTED_TOO_YOUNG' && (
              <div className="mt-3">
                <Notice tone="error" title={t('idOffice.tooYoung')}>
                  <code>SUBJECT_TOO_YOUNG</code>
                </Notice>
              </div>
            )}
            {a && ['REJECTED', 'FAILED'].includes(a.status) && (
              <div className="mt-3">
                <Notice tone="error" title={a.errorCode && t(`errors.${a.errorCode}`, { defaultValue: '' }) ? t(`errors.${a.errorCode}`) : t(`status.${a.status}`)}>
                  {a.errorMessage}
                </Notice>
              </div>
            )}
            {ar.isError && <div className="mt-2 text-sm text-red-700">{explain(ar.error)}</div>}
          </Card>
          <Card title={t('idOffice.recent')}>
            {apps.isLoading ? (
              <Spinner />
            ) : !apps.data?.length ? (
              <Empty />
            ) : (
              <ul className="divide-y divide-slate-100">
                {apps.data.map((x) => (
                  <li key={x.id} className="flex items-center justify-between gap-2 py-2">
                    <div>
                      <div className="font-semibold">{fullNameKh(x.prefilled)}</div>
                      <div className="text-xs text-slate-500">{fullNameEn(x.prefilled)}</div>
                    </div>
                    <div className="flex items-center gap-1">
                      {x.changeLog.length > 0 && <Badge tone="accent">↻</Badge>}
                      <StatusBadge status={x.status} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
        <Card title={<span className="inline-flex items-center gap-2"><IdCard className="size-5 text-accent" /> {t('idOffice.application')}</span>}>
          {shown ? <Application app={shown} /> : <Empty />}
          {a?.status === 'DONE' && !a.application && <Spinner />}
          {arId && a && a.status !== 'REQUESTED' && (
            <Button variant="ghost" className="mt-3" onClick={() => setArId(null)}>
              {t('school.newRequest')}
            </Button>
          )}
        </Card>
      </div>
    </Shell>
  );
}
