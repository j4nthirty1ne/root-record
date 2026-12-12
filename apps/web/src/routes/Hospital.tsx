import { useMutation, useQuery } from '@tanstack/react-query';
import { CheckCircle2, Lock, Save, ShieldCheck } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { call, inst, type I } from '../api/client';
import { EMPTY_CHAIN, communeLabel, useAreaPath, type AreaChainValue } from '../lib/areas';
import { toastError } from '../lib/errors';
import { fullNameEn, fullNameKh } from '../lib/fields';
import { localDateTimeInput } from '../lib/format';
import { usePrefs } from '../lib/prefs';
import { useRemoteCommand } from '../lib/remote';
import { spotlight, spotlightWhenReady } from '../lib/spotlight';
import { useLiveInterval } from '../realtime/ExchangeProvider';
import { AreaName, VillagePicker } from '../ui/AreaPicker';
import { Shell } from '../ui/Shell';
import { Button, Card, Empty, Field, Input, Notice, Select, SourceBadge, Spinner, StatusBadge } from '../ui/ui';

export interface NoticeForm {
  hospitalId: string;
  motherNid: string;
  fatherNid: string;
  childGender: 'M' | 'F';
  birthLocal: string;
  /** ទីលំនៅអចិន្ត្រៃយ៍របស់ឪពុកម្តាយ: decides the receiving commune and becomes the place of birth. */
  parentsResidence: AreaChainValue;
  birthWeightGrams: number;
}

export type PresetKey = 'A' | 'B' | 'G';
export const PRESETS: Record<PresetKey, Omit<NoticeForm, 'birthLocal'>> = {
  // Delivered at Calmette (សង្កាត់វត្តភ្នំ); the family lives in សង្កាត់ទន្លេបាសាក់ → the notice goes to Tonle Basak.
  A: {
    hospitalId: 'H-PP-001',
    motherNid: '100000001',
    fatherNid: '100000002',
    childGender: 'M',
    parentsResidence: { provinceCode: '12', districtCode: '1201', communeCode: '120101', villageCode: '12010103' },
    birthWeightGrams: 3250,
  },
  // Scenario B: the parent names the child; the clerk later fixes a spelling and the parent re-confirms once
  B: {
    hospitalId: 'H-PP-001',
    motherNid: '100000003',
    fatherNid: '',
    childGender: 'F',
    parentsResidence: { provinceCode: '12', districtCode: '1202', communeCode: '120202', villageCode: '12020205' },
    birthWeightGrams: 2900,
  },
  // Scenario G (request online): family C lives in សង្កាត់ទន្លេបាសាក់; the mother starts the request with the slip.
  G: {
    hospitalId: 'H-PP-001',
    motherNid: '100000004',
    fatherNid: '100000005',
    childGender: 'M',
    parentsResidence: { provinceCode: '12', districtCode: '1201', communeCode: '120101', villageCode: '12010103' },
    birthWeightGrams: 3100,
  },
};

const empty = (): NoticeForm => ({
  ...PRESETS.A,
  motherNid: '',
  fatherNid: '',
  parentsResidence: EMPTY_CHAIN,
  birthLocal: localDateTimeInput(5),
});

type ParentRole = 'mother' | 'father';
type Found = { data: I['ParentLookupDto']; at: string };
const LOOKUP_SERVICE = 'MOI/CIVIL_REGISTRY/lookupParent';

/** ID number + "Check ID register" (MOI lookupParent via CamDX); shows who was found, with where it came from. */
function ParentLookup({
  role,
  label,
  value,
  example,
  onChange,
  onLookup,
  busy,
  found,
}: {
  role: ParentRole;
  label: string;
  value: string;
  example: string;
  onChange: (v: string) => void;
  onLookup: () => void;
  busy: boolean;
  found: Found | null;
}) {
  const { t } = useTranslation();
  return (
    <Field
      label={label}
      name={`${role}Nid`}
      source={found && <SourceBadge source="GDI" what={t('commune.fromIdRegister')} service={LOOKUP_SERVICE} at={found.at} />}
      hint={found && <span className="font-semibold text-emerald-700">{t('hospital.lookupOk', { name: `${fullNameKh(found.data)} · ${fullNameEn(found.data)}` })}</span>}
    >
      <div className="flex flex-wrap gap-2">
        <Input
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 9))}
          inputMode="numeric"
          placeholder={t('common.example', { value: example })}
          className="min-w-[9rem] flex-1 font-mono"
        />
        <Button type="button" variant="secondary" className="flex-1 whitespace-nowrap px-3 text-sm" icon={<ShieldCheck className="size-4" />} loading={busy} disabled={value.length !== 9} onClick={onLookup}>
          {t('hospital.lookup')}
        </Button>
      </div>
    </Field>
  );
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

export default function Hospital() {
  const { t } = useTranslation();
  const { prefs, time } = usePrefs();
  const interval = useLiveInterval();
  const [form, setForm] = useState<NoticeForm>(empty);
  const set = (p: Partial<NoticeForm>) => setForm((f) => ({ ...f, ...p }));
  const [found, setFound] = useState<Record<ParentRole, Found | null>>({ mother: null, father: null });
  const [busy, setBusy] = useState<ParentRole | null>(null);
  const [residenceFrom, setResidenceFrom] = useState<string | null>(null);

  const hospitals = useQuery({ queryKey: ['hospitals'], queryFn: () => call(inst.GET('/moh/hospitals')) });
  const recent = useQuery({ queryKey: ['live', 'moh-notifications'], queryFn: () => call(inst.GET('/moh/notifications')), refetchInterval: interval });
  const hospital = hospitals.data?.find((h) => h.id === form.hospitalId);
  // When a parent asks, the commune/sangkat of the parents' residence (not the hospital's) registers the birth.
  const target = useAreaPath(form.parentsResidence.communeCode || null).data;
  const targetName = target ? communeLabel(target, prefs.lang) : null;

  /** Parent lookup through CamDX (MOI lookupParent: national ID register). The mother's residence pre-fills the address. */
  const lookup = async (role: ParentRole, nid: string) => {
    setBusy(role);
    try {
      const data = await call(inst.GET('/moh/parents/{nid}', { params: { path: { nid } } }));
      const at = new Date().toISOString();
      setFound((f) => ({ ...f, [role]: { data, at } }));
      if (role === 'mother' && data.residence) {
        set({ parentsResidence: data.residence });
        setResidenceFrom(at);
      }
      return data;
    } catch (e) {
      toastError(e);
      return null;
    } finally {
      setBusy(null);
    }
  };
  const setNid = (role: ParentRole, v: string) => {
    set(role === 'mother' ? { motherNid: v } : { fatherNid: v });
    setFound((f) => ({ ...f, [role]: null }));
  };

  const send = useMutation({
    mutationFn: (f: NoticeForm) =>
      call(
        inst.POST('/moh/notifications', {
          body: {
            hospitalId: f.hospitalId,
            motherNid: f.motherNid,
            ...(f.fatherNid ? { fatherNid: f.fatherNid } : {}),
            childGender: f.childGender,
            birthDatetime: new Date(f.birthLocal).toISOString(),
            // The place of delivery is not sent from here: MoH takes it from the hospital's own village.
            parentsResidence: f.parentsResidence,
            birthWeightGrams: Number(f.birthWeightGrams),
          },
        }),
      ),
    onError: (e) => toastError(e),
    onSuccess: () => {
      void recent.refetch();
      spotlightWhenReady('[data-testid="notice-sent"]', 4000, { block: 'nearest' });
    },
  });

  // Presenter remote: fill a preset, verify the parents through CamDX (as a midwife would), then submit this very form.
  useRemoteCommand<{ preset: PresetKey }>('hospital.sendPreset', async ({ preset }) => {
    const f = { ...PRESETS[preset], birthLocal: localDateTimeInput(5) };
    setForm(f);
    setFound({ mother: null, father: null });
    setResidenceFrom(null);
    window.setTimeout(() => spotlight('[data-field="motherNid"]'), 50);
    await lookup('mother', f.motherNid);
    if (f.fatherNid) await lookup('father', f.fatherNid);
    spotlight('[data-field="parentsResidence"]');
    await pause(700);
    const res = await send.mutateAsync(f);
    // Nothing goes to the commune now: the notice waits at MoH until a parent asks in the citizen portal.
    return { notificationId: res.notification.id, reference: res.reference };
  });

  const result: I['CreateNotificationResultDto'] | undefined = send.data;
  const valid =
    form.motherNid.length === 9 &&
    hospital &&
    form.parentsResidence.villageCode;

  return (
    <Shell inst="hospital">
      <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr]">
        <Card
          title={t('hospital.title')}
          actions={
            <Select
              className="w-auto py-1 text-sm"
              value=""
              onChange={(e) => {
                if (!e.target.value) return;
                setForm({ ...PRESETS[e.target.value as PresetKey], birthLocal: localDateTimeInput(5) });
                setFound({ mother: null, father: null });
                setResidenceFrom(null);
              }}
              aria-label={t('hospital.presets')}
            >
              <option value="">{t('hospital.presets')}</option>
              <option value="A">{t('hospital.presetA')}</option>
              <option value="B">{t('hospital.presetB')}</option>
              <option value="G">{t('hospital.presetG')}</option>
            </Select>
          }
        >
          <p className="mb-3 text-sm text-slate-600 short:hidden">{t('hospital.subtitle')}</p>
          <form
            className="grid grid-cols-2 gap-x-3 gap-y-3 short:gap-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (valid) send.mutate(form);
            }}
          >
            <Field label={t('hospital.hospital')}>
              {hospitals.isLoading ? (
                <Spinner />
              ) : (
                <Select value={form.hospitalId} onChange={(e) => set({ hospitalId: e.target.value })}>
                  {hospitals.data?.map((h) => (
                    <option key={h.id} value={h.id}>
                      {prefs.lang === 'km' ? h.nameKh : h.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label={t('hospital.birthTime')}>
              <Input type="datetime-local" value={form.birthLocal} onChange={(e) => set({ birthLocal: e.target.value })} />
            </Field>
            {/* ទីកន្លែងសម្រាល: the health facility's village — MoH data only, never the place of birth */}
            <div
              className="col-span-2 -mt-1 flex min-w-0 items-center gap-1.5 rounded-md bg-slate-50 px-2.5 py-1.5 text-sm text-slate-700"
              data-testid="place-of-delivery"
              title={t('hospital.placeOfDeliveryHint')}
              lang="km"
            >
              <Lock className="size-3.5 shrink-0 text-slate-400" aria-hidden />
              <span className="shrink-0 font-semibold">{t('hospital.placeOfDelivery')}:</span>
              <span className="truncate">{hospital ? <AreaName code={hospital.placeCode} /> : '—'}</span>
            </div>
            <ParentLookup
              role="mother"
              label={t('fields.motherNid')}
              value={form.motherNid}
              example="100000001"
              onChange={(v) => setNid('mother', v)}
              onLookup={() => void lookup('mother', form.motherNid)}
              busy={busy === 'mother'}
              found={found.mother}
            />
            <ParentLookup
              role="father"
              label={`${t('fields.fatherNid')} ${t('common.optional')}`}
              value={form.fatherNid}
              example="100000002"
              onChange={(v) => setNid('father', v)}
              onLookup={() => void lookup('father', form.fatherNid)}
              busy={busy === 'father'}
              found={found.father}
            />
            <div className="col-span-2" data-testid="parents-residence">
              <Field
                label={`${t('hospital.parentsResidence')} *`}
                name="parentsResidence"
                source={residenceFrom && <SourceBadge source="GDI" what={t('hospital.parentsResidenceFromId')} service={LOOKUP_SERVICE} at={residenceFrom} />}
                hint={!residenceFrom && t('hospital.parentsResidenceHint')}
              >
                <VillagePicker
                  compact
                  villageCode={form.parentsResidence.villageCode}
                  onChange={(c) => {
                    set({ parentsResidence: c });
                    setResidenceFrom(null);
                  }}
                  label={t('hospital.parentsResidence')}
                />
              </Field>
            </div>
            <Field label={t('hospital.childSex')}>
              <div className="flex gap-2">
                {(['M', 'F'] as const).map((s) => (
                  <button
                    type="button"
                    key={s}
                    onClick={() => set({ childGender: s })}
                    className={`flex-1 rounded-lg border px-3 py-2 font-semibold short:py-1.5 ${form.childGender === s ? 'border-accent bg-accent-soft text-accent' : 'border-slate-300 bg-white'}`}
                  >
                    {t(`common.sex_${s}`)}
                  </button>
                ))}
              </div>
            </Field>
            <Field label={t('hospital.weight')}>
              <Input type="number" min={300} max={7000} value={form.birthWeightGrams} onChange={(e) => set({ birthWeightGrams: Number(e.target.value) })} />
            </Field>
            <Button type="submit" className="col-span-2" icon={<Save className="size-4" />} loading={send.isPending} disabled={!valid} data-testid="send-notice">
              {t('hospital.save')}
            </Button>
          </form>
          {result && (
            <div className="mt-3 short:mt-2" data-testid="notice-sent">
              <Notice tone="success" title={t('hospital.saved', { reference: result.reference })}>
                {t('hospital.keptAtMoh', { commune: targetName ?? t('hospital.theirCommune') })}
              </Notice>
              <Slip reference={result.reference} signalled={result.signalled} />
            </div>
          )}
        </Card>

        <div className="space-y-4">
        <CorrectionRequests />
        <Card title={t('hospital.recent')}>
          {recent.isLoading ? (
            <Spinner />
          ) : !recent.data?.length ? (
            <Empty />
          ) : (
            <ul className="divide-y divide-slate-100">
              {recent.data.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-2 py-2">
                  <div>
                    <div className="font-mono font-semibold">
                      {r.reference}
                      {r.version > 1 && <span className="ml-1 text-xs font-normal text-slate-500">v{r.version}</span>}
                    </div>
                    <div className="text-xs text-slate-500">
                      {time(r.createdAt)} · {t(`common.sex_${r.childGender}`)}
                      {r.rootRecordId && <span className="ml-1 font-mono text-emerald-700">· {r.rootRecordId}</span>}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    {r.status === 'REGISTERED' && <CheckCircle2 className="size-4 text-emerald-600" />}
                    <StatusBadge status={r.status} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
        </div>
      </div>
    </Shell>
  );
}

/** The slip the mother takes home: the reference and a QR of it (it opens the citizen portal with the reference filled in). */
function Slip({ reference, signalled }: { reference: string; signalled: boolean }) {
  const { t } = useTranslation();
  const url = `${window.location.origin}/portal?notice=${encodeURIComponent(reference)}`;
  return (
    <div className="mt-2 flex items-center gap-4 rounded-lg border border-dashed border-slate-300 bg-white p-3" data-testid="notice-slip" data-reference={reference}>
      <QRCodeSVG value={url} size={96} level="M" />
      <div className="space-y-1">
        <div className="text-xs font-semibold uppercase text-slate-500">{t('hospital.slip')}</div>
        <div className="font-mono text-xl font-bold tracking-wide">{reference}</div>
        <p className="text-xs text-slate-600">{t('hospital.slipHint')}</p>
        <p className="flex items-center gap-1 text-xs text-slate-500">
          <ShieldCheck className="size-3.5" /> {t(signalled ? 'hospital.signalled' : 'hospital.notSignalled')}
        </p>
      </div>
    </div>
  );
}

const FIELD_INPUT: Record<I['CorrectionRequestDto']['field'], 'gender' | 'datetime' | 'number' | 'hospital'> = {
  childGender: 'gender',
  birthAt: 'datetime',
  birthWeightGrams: 'number',
  placeOfDelivery: 'hospital',
};

/** សំណើកែតម្រូវ: a parent reported a mistake in hospital data. Only the hospital corrects its notice (a new version). */
function CorrectionRequests() {
  const { t } = useTranslation();
  const interval = useLiveInterval();
  const q = useQuery({ queryKey: ['live', 'moh-corrections'], queryFn: () => call(inst.GET('/moh/correction-requests')), refetchInterval: interval });
  const open = (q.data ?? []).filter((c) => c.status === 'OPEN');
  return (
    <Card title={t('hospital.corrections')}>
      {q.isLoading ? (
        <Spinner />
      ) : !open.length ? (
        <Empty>{t('hospital.noCorrections')}</Empty>
      ) : (
        <ul className="space-y-3" data-testid="correction-requests">
          {open.map((c) => (
            <CorrectionItem key={c.id} c={c} onDone={() => void q.refetch()} />
          ))}
        </ul>
      )}
    </Card>
  );
}

function CorrectionItem({ c, onDone }: { c: I['CorrectionRequestDto']; onDone: () => void }) {
  const { t } = useTranslation();
  const { prefs, time } = usePrefs();
  const kind = FIELD_INPUT[c.field];
  const [value, setValue] = useState(() => (kind === 'datetime' ? localDateTimeInput(0, new Date(c.currentValue)) : c.currentValue));
  const hospitals = useQuery({ queryKey: ['hospitals'], queryFn: () => call(inst.GET('/moh/hospitals')), enabled: kind === 'hospital' });
  const resolve = useMutation({
    mutationFn: (body: I['ResolveCorrectionDto']) => call(inst.POST('/moh/correction-requests/{id}/resolve', { params: { path: { id: c.id } }, body })),
    onSuccess: (_r, body) => {
      toast.success(t(body.reject ? 'hospital.correctionRejected' : 'hospital.corrected'));
      onDone();
    },
    onError: (e) => toastError(e),
  });
  const shown = (v: string) => (kind === 'datetime' ? time(v) : kind === 'gender' ? t(`common.sex_${v}`) : v);
  return (
    <li className="rounded-lg border border-amber-200 bg-amber-50 p-3" data-testid="correction-request" data-ref={c.noticeRef} data-field={c.field}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-mono font-semibold">{c.noticeRef}</span>
        <span className="text-xs text-slate-500">{time(c.createdAt)}</span>
      </div>
      <div className="mt-1 text-sm">
        <span className="font-semibold">{t(`birth.f_${c.field}`)}</span>: {shown(c.currentValue)}
      </div>
      <p className="mt-1 text-sm italic text-slate-700">“{c.note}”</p>
      <div className="mt-2 flex flex-wrap items-end gap-2">
        {kind === 'gender' ? (
          <Select value={value} onChange={(e) => setValue(e.target.value)} className="w-auto">
            <option value="M">{t('common.sex_M')}</option>
            <option value="F">{t('common.sex_F')}</option>
          </Select>
        ) : kind === 'hospital' ? (
          <Select value={value} onChange={(e) => setValue(e.target.value)} className="w-auto">
            {(hospitals.data ?? []).map((h) => (
              <option key={h.id} value={h.id}>
                {prefs.lang === 'km' ? h.nameKh : h.name}
              </option>
            ))}
          </Select>
        ) : (
          <Input
            type={kind === 'datetime' ? 'datetime-local' : 'number'}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className="w-auto"
            data-testid="correction-value"
          />
        )}
        <Button
          loading={resolve.isPending && !resolve.variables?.reject}
          onClick={() => resolve.mutate({ value: kind === 'datetime' ? new Date(value).toISOString() : value })}
          data-testid="correction-apply"
        >
          {t('hospital.correct')}
        </Button>
        <Button variant="secondary" loading={resolve.isPending && !!resolve.variables?.reject} onClick={() => resolve.mutate({ reject: true })}>
          {t('hospital.rejectCorrection')}
        </Button>
      </div>
    </li>
  );
}
