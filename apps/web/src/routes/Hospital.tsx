import { useMutation, useQuery } from '@tanstack/react-query';
import { CheckCircle2, Lock, Save, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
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
  proposedLastNameKh: string;
  proposedFirstNameKh: string;
  proposedLastNameEn: string;
  proposedFirstNameEn: string;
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
    proposedLastNameKh: 'កែវ',
    proposedFirstNameKh: 'សុវណ្ណ',
    proposedLastNameEn: 'KEO',
    proposedFirstNameEn: 'SOVANN',
  },
  // Scenario B: the Latin family name was typed inconsistently (KHAN for ចាន់)
  B: {
    hospitalId: 'H-PP-001',
    motherNid: '100000003',
    fatherNid: '',
    childGender: 'F',
    parentsResidence: { provinceCode: '12', districtCode: '1202', communeCode: '120202', villageCode: '12020205' },
    birthWeightGrams: 2900,
    proposedLastNameKh: 'ចាន់',
    proposedFirstNameKh: 'សុភា',
    proposedLastNameEn: 'KHAN',
    proposedFirstNameEn: 'SOPHEA',
  },
  // Scenario G (request online): family C lives in សង្កាត់ទន្លេបាសាក់. The midwife typed the Latin given name VISSAL;
  // the mother fixes it to VISAL herself in the citizen portal.
  G: {
    hospitalId: 'H-PP-001',
    motherNid: '100000004',
    fatherNid: '100000005',
    childGender: 'M',
    parentsResidence: { provinceCode: '12', districtCode: '1201', communeCode: '120101', villageCode: '12010103' },
    birthWeightGrams: 3100,
    proposedLastNameKh: 'ហេង',
    proposedFirstNameKh: 'វិសាល',
    proposedLastNameEn: 'HENG',
    proposedFirstNameEn: 'VISSAL',
  },
};

const empty = (): NoticeForm => ({
  ...PRESETS.A,
  motherNid: '',
  fatherNid: '',
  parentsResidence: EMPTY_CHAIN,
  proposedLastNameKh: '',
  proposedFirstNameKh: '',
  proposedLastNameEn: '',
  proposedFirstNameEn: '',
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
            proposedLastNameKh: f.proposedLastNameKh,
            proposedFirstNameKh: f.proposedFirstNameKh,
            proposedLastNameEn: f.proposedLastNameEn,
            proposedFirstNameEn: f.proposedFirstNameEn,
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
    form.proposedLastNameKh &&
    form.proposedFirstNameKh &&
    form.proposedLastNameEn &&
    form.proposedFirstNameEn &&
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
            <Field label={t('fields.lastNameKh')}>
              <Input value={form.proposedLastNameKh} onChange={(e) => set({ proposedLastNameKh: e.target.value })} lang="km" />
            </Field>
            <Field label={t('fields.firstNameKh')}>
              <Input value={form.proposedFirstNameKh} onChange={(e) => set({ proposedFirstNameKh: e.target.value })} lang="km" />
            </Field>
            <Field label={t('fields.lastNameEn')}>
              <Input value={form.proposedLastNameEn} onChange={(e) => set({ proposedLastNameEn: e.target.value.toUpperCase() })} />
            </Field>
            <Field label={t('fields.firstNameEn')}>
              <Input value={form.proposedFirstNameEn} onChange={(e) => set({ proposedFirstNameEn: e.target.value.toUpperCase() })} />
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
            </div>
          )}
        </Card>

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
                    <div className="font-semibold">
                      {fullNameKh({ lastNameKh: r.proposedLastNameKh, firstNameKh: r.proposedFirstNameKh })}{' '}
                      <span className="text-slate-500">· {fullNameEn({ lastNameEn: r.proposedLastNameEn, firstNameEn: r.proposedFirstNameEn })}</span>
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
    </Shell>
  );
}
