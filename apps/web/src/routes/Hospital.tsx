import { useMutation, useQuery } from '@tanstack/react-query';
import { CheckCircle2, Search, Send } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { call, inst, type I } from '../api/client';
import { toastError } from '../lib/errors';
import { fullNameEn, fullNameKh } from '../lib/fields';
import { localDateTimeInput } from '../lib/format';
import { usePrefs } from '../lib/prefs';
import { EMPTY_CHAIN, communeLabel, useAreaPath, type AreaChainValue } from '../lib/areas';
import { AreaName, VillagePicker } from '../ui/AreaPicker';
import { useRemoteCommand } from '../lib/remote';
import { useLiveInterval } from '../realtime/ExchangeProvider';
import { Shell } from '../ui/Shell';
import { Button, Card, Empty, Field, Input, Notice, Select, Spinner, StatusBadge } from '../ui/ui';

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

export const PRESETS: Record<'A' | 'B', Omit<NoticeForm, 'birthLocal'>> = {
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

function ParentLookup({
  label,
  value,
  onChange,
  onFound,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  onFound?: (p: I['ParentLookupDto']) => void;
}) {
  const { t } = useTranslation();
  const lookup = useMutation({
    mutationFn: (nid: string) => call(inst.GET('/moh/parents/{nid}', { params: { path: { nid } } })),
    onError: (e) => toastError(e),
    onSuccess: (p) => onFound?.(p),
  });
  return (
    <Field label={label} hint={lookup.data && <span className="font-semibold text-emerald-700">{t('hospital.lookupOk', { name: `${fullNameKh(lookup.data)} · ${fullNameEn(lookup.data)}` })}</span>}>
      <div className="flex gap-2">
        <Input value={value} onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 9))} inputMode="numeric" placeholder="100000001" className="font-mono" />
        <Button type="button" variant="secondary" icon={<Search className="size-4" />} loading={lookup.isPending} disabled={value.length !== 9} onClick={() => lookup.mutate(value)}>
          {t('hospital.lookup')}
        </Button>
      </div>
    </Field>
  );
}

export default function Hospital() {
  const { t } = useTranslation();
  const { prefs, time, n } = usePrefs();
  const interval = useLiveInterval();
  const [form, setForm] = useState<NoticeForm>(empty);
  const set = (p: Partial<NoticeForm>) => setForm((f) => ({ ...f, ...p }));

  const hospitals = useQuery({ queryKey: ['hospitals'], queryFn: () => call(inst.GET('/moh/hospitals')) });
  const recent = useQuery({ queryKey: ['live', 'moh-notifications'], queryFn: () => call(inst.GET('/moh/notifications')), refetchInterval: interval });
  const hospital = hospitals.data?.find((h) => h.id === form.hospitalId);
  // The notice goes to the commune/sangkat of the parents' residence (not the hospital's).
  const target = useAreaPath(form.parentsResidence.communeCode || null).data;
  const targetName = target ? communeLabel(target, prefs.lang) : null;
  const [residenceFromId, setResidenceFromId] = useState(false);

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
    onSuccess: () => void recent.refetch(),
  });

  // Presenter remote: fill a preset and submit through this very form.
  useRemoteCommand<{ preset: 'A' | 'B' }>('hospital.sendPreset', async ({ preset }) => {
    const f = { ...PRESETS[preset], birthLocal: localDateTimeInput(5) };
    setForm(f);
    const res = await send.mutateAsync(f);
    return { registrationId: res.moiDraft?.registrationId ?? null, issues: res.moiDraft?.issues.length ?? 0 };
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
            <Select className="w-auto text-sm" value="" onChange={(e) => e.target.value && setForm({ ...PRESETS[e.target.value as 'A' | 'B'], birthLocal: localDateTimeInput(5) })} aria-label={t('hospital.presets')}>
              <option value="">{t('hospital.presets')}</option>
              <option value="A">{t('hospital.presetA')}</option>
              <option value="B">{t('hospital.presetB')}</option>
            </Select>
          }
        >
          <p className="mb-4 text-sm text-slate-600">{t('hospital.subtitle')}</p>
          <form
            className="grid gap-4 sm:grid-cols-2"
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
            {/* ទីកន្លែងសម្រាល: the health facility's village — MoH data only, never the place of birth */}
            <Field label={t('hospital.placeOfDelivery')} hint={t('hospital.placeOfDeliveryHint')} locked>
              <div className="min-h-10 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm" lang="km" data-testid="place-of-delivery">
                {hospital ? <AreaName code={hospital.placeCode} /> : ''}
              </div>
            </Field>
            <ParentLookup
              label={t('fields.motherNid')}
              value={form.motherNid}
              onChange={(v) => set({ motherNid: v })}
              onFound={(p) => {
                // Pre-fill the parents' residence from the mother's ID record; it stays editable.
                if (p.residence) {
                  set({ parentsResidence: p.residence });
                  setResidenceFromId(true);
                }
              }}
            />
            <ParentLookup label={`${t('fields.fatherNid')} (optional)`} value={form.fatherNid} onChange={(v) => set({ fatherNid: v })} />
            <div className="sm:col-span-2" data-testid="parents-residence">
              <Field
                label={`${t('hospital.parentsResidence')} *`}
                hint={residenceFromId ? <span className="font-semibold text-emerald-700">{t('hospital.parentsResidenceFromId')}</span> : t('hospital.parentsResidenceHint')}
              >
                <VillagePicker
                  villageCode={form.parentsResidence.villageCode}
                  onChange={(c) => {
                    set({ parentsResidence: c });
                    setResidenceFromId(false);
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
                    className={`flex-1 rounded-lg border px-3 py-2 font-semibold ${form.childGender === s ? 'border-accent bg-accent-soft text-accent' : 'border-slate-300 bg-white'}`}
                  >
                    {t(`common.sex_${s}`)}
                  </button>
                ))}
              </div>
            </Field>
            <Field label={t('hospital.birthTime')}>
              <Input type="datetime-local" value={form.birthLocal} onChange={(e) => set({ birthLocal: e.target.value })} />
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
            <Field label={t('hospital.weight')}>
              <Input type="number" min={300} max={7000} value={form.birthWeightGrams} onChange={(e) => set({ birthWeightGrams: Number(e.target.value) })} />
            </Field>
            <div className="flex items-end">
              <Button type="submit" className="w-full" icon={<Send className="size-4" />} loading={send.isPending} disabled={!valid} data-testid="send-notice">
                {targetName ? t('hospital.sendTo', { commune: targetName }) : t('hospital.send')}
              </Button>
            </div>
          </form>
          {result && (
            <div className="mt-4">
              {result.moiDraft ? (
                <Notice tone="success" title={t('hospital.sentTo', { commune: prefs.lang === 'km' ? result.moiDraft.commune.nameKh : result.moiDraft.commune.nameEn })}>
                  {t('hospital.draftCreated', { id: result.moiDraft.registrationId.slice(0, 8), n: n(result.moiDraft.issues.length) })}
                </Notice>
              ) : (
                <Notice tone="error" title={t('status.MOI_UNREACHABLE')} />
              )}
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
