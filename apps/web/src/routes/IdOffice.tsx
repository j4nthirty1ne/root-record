import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera, CheckCircle2, Fingerprint, Hourglass, IdCard, Loader2, RefreshCcw } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { call, inst, type I } from '../api/client';
import { explain, toastError } from '../lib/errors';
import { fullNameEn, fullNameKh, placeText, useFieldLabel } from '../lib/fields';
import { extractRootRecordId } from '../lib/format';
import { usePrefs } from '../lib/prefs';
import { useRemoteCommand } from '../lib/remote';
import { spotlight, spotlightWhenReady } from '../lib/spotlight';
import { useLiveInterval } from '../realtime/ExchangeProvider';
import { NationalIdCard } from '../ui/IdCard';
import { Shell } from '../ui/Shell';
import { KhDate, QrInput } from '../ui/widgets';
import { Badge, Button, Card, Empty, Field, Input, Notice, ReadOnlyValue, SourceBadge, Spinner, StatusBadge, cx } from '../ui/ui';

const HEIGHT = { min: 100, max: 230 };
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The birth-record data the application was pre-filled with (read through CamDX with the applicant's consent). */
function Prefilled({ app }: { app: I['IdApplicationDto'] }) {
  const { t } = useTranslation();
  const { prefs } = usePrefs();
  const p = app.prefilled;
  const nat = (code: string | null | undefined) => (code === 'KHM' ? (prefs.lang === 'km' ? 'ខ្មែរ' : 'Cambodian') : (code ?? '—'));
  return (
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
                  <span className="block text-xs font-normal text-slate-500">{[x.idNumber, x.dob, nat(x.nationality)].filter(Boolean).join(' · ')}</span>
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
          <ReadOnlyValue label={`${t('fields.registerBookNo')} / ${t('fields.certificateNo')}`} value={`${p.registerBookNo} / ${p.certificateNo ?? '—'} · ${p.issuedAtPlace ?? ''}`} />
        </div>
      )}
    </div>
  );
}

type Capture = 'idle' | 'taking' | 'done';

function CaptureTile({ kind, state, onTake }: { kind: 'photo' | 'fingerprints'; state: Capture; onTake: () => void }) {
  const { t } = useTranslation();
  const Icon = kind === 'photo' ? Camera : Fingerprint;
  return (
    <button
      type="button"
      data-capture={kind}
      data-state={state}
      disabled={state !== 'idle'}
      onClick={onTake}
      className={cx(
        'grid h-24 place-items-center rounded-xl border-2 border-dashed transition-colors',
        state === 'done' ? 'border-emerald-400 bg-emerald-50 text-emerald-800' : 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100',
      )}
    >
      <span className="text-center">
        {state === 'taking' ? <Loader2 className="mx-auto size-7 animate-spin" /> : state === 'done' ? <CheckCircle2 className="mx-auto size-7" /> : <Icon className="mx-auto size-7" />}
        <span className="block text-sm font-semibold">{t(`idOffice.${kind}`)}</span>
        <span className="block text-xs">{state === 'done' ? t('idOffice.taken') : state === 'taking' ? t('idOffice.taking') : t('idOffice.tapToTake')}</span>
      </span>
    </button>
  );
}

/**
 * At the counter: photo and fingerprints (simulated), height and visible marks. "Issue" asks the national ID register
 * (MOI, through CamDX) for the number; the register fills the card from the root record.
 */
function Counter({ app }: { app: I['IdApplicationDto'] }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [photo, setPhoto] = useState<Capture>('idle');
  const [prints, setPrints] = useState<Capture>('idle');
  const [height, setHeight] = useState('');
  const [marks, setMarks] = useState('');
  const issue = useMutation({
    mutationFn: (body: { heightCm: number; distinguishingMarks?: string }) => call(inst.POST('/gdi/id-applications/{id}/issue', { params: { path: { id: app.id } }, body })),
    onSuccess: (r) => {
      toast.success(t('idOffice.issuedToast', { nid: r.application.nid }));
      void qc.invalidateQueries({ queryKey: ['live'] });
      spotlightWhenReady('[data-testid="issued-card"]');
    },
    onError: (e) => toastError(e),
  });
  const take = async (set: (c: Capture) => void) => {
    set('taking');
    await pause(700);
    set('done');
  };
  const h = Number(height);
  const heightOk = height !== '' && Number.isInteger(h) && h >= HEIGHT.min && h <= HEIGHT.max;
  const ready = photo === 'done' && prints === 'done' && heightOk;
  const submit = (heightCm: number, m: string) => issue.mutateAsync({ heightCm, ...(m.trim() ? { distinguishingMarks: m.trim() } : {}) });

  // Presenter: the audience watches the counter work, then the card appears.
  useRemoteCommand<{ heightCm: number; distinguishingMarks: string }>('idOffice.issue', async (p) => {
    spotlight('[data-capture="photo"]');
    await take(setPhoto);
    spotlight('[data-capture="fingerprints"]');
    await take(setPrints);
    setHeight(String(p.heightCm));
    setMarks(p.distinguishingMarks);
    spotlight('[data-field="heightCm"]');
    await pause(500);
    const r = await submit(p.heightCm, p.distinguishingMarks);
    return { nid: r.application.nid };
  });

  return (
    <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/40 p-3" data-testid="id-counter">
      <div className="font-semibold">{t('idOffice.counter')}</div>
      <div className="grid grid-cols-2 gap-2">
        <CaptureTile kind="photo" state={photo} onTake={() => void take(setPhoto)} />
        <CaptureTile kind="fingerprints" state={prints} onTake={() => void take(setPrints)} />
      </div>
      <div className="grid gap-2 sm:grid-cols-[9rem_1fr]">
        <Field label={t('idOffice.height')} name="heightCm" hint={`${HEIGHT.min}–${HEIGHT.max}`}>
          <Input type="number" inputMode="numeric" min={HEIGHT.min} max={HEIGHT.max} value={height} onChange={(e) => setHeight(e.target.value)} />
        </Field>
        <Field label={t('idOffice.marks')} name="distinguishingMarks" hint={t('idOffice.marksHint')}>
          <Input value={marks} maxLength={120} placeholder="ប្រជ្រុយ ០,២ស.ម ក្រោមត្រចៀកស្តាំ" onChange={(e) => setMarks(e.target.value)} />
        </Field>
      </div>
      <Button className="w-full" icon={<IdCard className="size-4" />} disabled={!ready} loading={issue.isPending} onClick={() => void submit(h, marks).catch(() => undefined)}>
        {t('idOffice.issue')}
      </Button>
      <p className="text-xs text-slate-500">{t('idOffice.issueHint')}</p>
    </div>
  );
}

function Application({ app }: { app: I['IdApplicationDto'] }) {
  const { t } = useTranslation();
  const label = useFieldLabel();
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-sm text-slate-500">{app.rootRecordId}</span>
          <SourceBadge source="MOI" what={t('fields.parents')} service="MOI/CIVIL_REGISTRY/getRecord" at={app.createdAt} />
          <SourceBadge source="Portal" what="consent" service="PORTAL/CITIZEN_SERVICES/getConsentToken" at={app.createdAt} />
        </span>
        <StatusBadge status={app.status} />
      </div>
      {app.card && (
        <div className="space-y-2" data-testid="issued-card">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="green">
              <IdCard className="size-3.5" /> {t('idOffice.issued', { nid: app.card.nid })}
            </Badge>
            <SourceBadge source="MOI" what={t('idOffice.register')} service="MOI/CIVIL_REGISTRY/registerNationalId" at={app.issuedAt} />
          </div>
          <NationalIdCard card={app.card} />
        </div>
      )}
      {app.card ? (
        <details className="rounded-lg border border-slate-200 p-2">
          <summary className="cursor-pointer text-sm font-semibold text-slate-600">{t('idOffice.applicationData')}</summary>
          <div className="mt-2">
            <Prefilled app={app} />
          </div>
        </details>
      ) : (
        <Prefilled app={app} />
      )}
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
      {app.status === 'AWAITING_BIOMETRICS' && <Counter key={app.id} app={app} />}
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
                      <div className="text-xs text-slate-500">
                        {fullNameEn(x.prefilled)}
                        {x.nid && <span className="ml-1 font-mono">· {x.nid}</span>}
                      </div>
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
