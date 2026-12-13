import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, CheckCircle2, CloudDownload, FileText, Fingerprint, Gavel, Hourglass, Inbox, PenLine, Save, ScrollText, Search, Send, ShieldCheck, UserCheck } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { ApiError, call, inst, isApiError, type I } from '../api/client';
import { errorCode, explain, toastError } from '../lib/errors';
import { FEATURES } from '../lib/features';
import { fullNameEn, fullNameKh, placeText, useFieldLabel } from '../lib/fields';
import { usePrefs } from '../lib/prefs';
import { CORRECTION_INPUTS, CORRECTION_TYPES, type CorrectionType } from '../lib/queries';
import { useRemoteCommand } from '../lib/remote';
import { spotlight, spotlightWhenReady } from '../lib/spotlight';
import { useLiveInterval } from '../realtime/ExchangeProvider';
import { EMPTY_CHAIN, type AreaChainValue } from '../lib/areas';
import { AreaName, VillagePicker } from '../ui/AreaPicker';
import { BirthRequestPreview, ClerkDiff, ConfirmationLine } from '../ui/BirthRequestPreview';
import { Shell } from '../ui/Shell';
import { KhDate, Kidc } from '../ui/widgets';
import { Badge, Button, Card, Empty, Field, Input, IssueLine, Notice, Select, SourceBadge, Spinner, StatusBadge, cx } from '../ui/ui';
import { toast } from 'sonner';

type Fields = I['DraftFieldsDto'];
type Issue = I['ValidationIssueDto'];
type Patch = I['UpdateDraftDto'];
const EDITABLE = [
  'lastNameKh',
  'firstNameKh',
  'lastNameEn',
  'firstNameEn',
  'gender',
  'dob',
  'nationality',
  'placeOfBirthCode',
  'provinceCode',
  'districtCode',
  'communeCode',
  'residenceVillageCode',
] as const;

const CAMBODIA = 'កម្ពុជា';

function issuesOf(e: unknown): Issue[] | null {
  if (!isApiError(e)) return null;
  const d = e.details as { issues?: Issue[] } | undefined;
  return d?.issues ?? null;
}

interface PendingEdit {
  regId: string;
  patch: Patch;
  resolve: (v: unknown) => void;
  reject: (e: unknown) => void;
}

// ── Inbox ───────────────────────────────────────────────────────────────────
function InboxList({ selected, onSelect }: { selected: string | null; onSelect: (id: string) => void }) {
  const { t } = useTranslation();
  const { prefs, time, n } = usePrefs();
  const interval = useLiveInterval();
  const q = useQuery({ queryKey: ['live', 'moi-inbox'], queryFn: () => call(inst.GET('/moi/registrations')), refetchInterval: interval });
  if (q.isLoading) return <Spinner />;
  if (q.isError) return <Notice tone="error" title={explain(q.error)} />;
  if (!q.data?.length) return <Empty />;
  return (
    <ul className="space-y-2">
      {q.data.map((r) => {
        const errs = r.issues.filter((i) => i.severity === 'ERROR').length;
        return (
          <li key={r.registrationId}>
            <button
              onClick={() => onSelect(r.registrationId)}
              className={cx(
                'w-full rounded-lg border p-3 text-left transition hover:border-accent',
                selected === r.registrationId ? 'border-accent bg-accent-soft' : 'border-slate-200 bg-white',
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="font-semibold">{fullNameKh(r.fields)}</div>
                <StatusBadge status={r.status} />
              </div>
              <div className="text-sm text-slate-600">{fullNameEn(r.fields)}</div>
              <div className="mt-1 flex items-center gap-2 text-xs text-slate-500">
                <span>{time(r.createdAt)}</span>
                {/* Addressed to the commune/sangkat of the parents' residence */}
                <span lang={prefs.lang} data-testid="addressed-commune">→ {prefs.lang === 'km' ? r.commune.nameKh : r.commune.nameEn}</span>
                {r.status !== 'CONFIRMED' &&
                  (errs ? <Badge tone="red">{t('commune.issues', { n: n(errs) })}</Badge> : <Badge tone="green">✓</Badge>)}
              </div>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

// ── Registration editor ─────────────────────────────────────────────────────
type Parent = I['ParentRecordDto'];
type Role = 'mother' | 'father';
const PARENT_KEYS = ['lastNameKh', 'firstNameKh', 'lastNameEn', 'firstNameEn', 'nationality', 'dob', 'idNumber'] as const;

/** Parent edits as a PATCH: only what changed (place of birth is sent whole when any part changed). */
function parentPatch(next: Parent | null, prev: Parent | null): I['ParentPatchDto'] | undefined {
  if (!next) return undefined;
  const out: Record<string, unknown> = {};
  for (const k of PARENT_KEYS) if ((next[k] ?? '') !== (prev?.[k] ?? '') && next[k]) out[k] = next[k];
  if (JSON.stringify(next.placeOfBirth) !== JSON.stringify(prev?.placeOfBirth ?? null)) out.placeOfBirth = next.placeOfBirth;
  return Object.keys(out).length ? (out as I['ParentPatchDto']) : undefined;
}

const blankParent = (): Parent => ({
  lastNameKh: '',
  firstNameKh: '',
  lastNameEn: '',
  firstNameEn: '',
  nationality: 'KHM',
  dob: '',
  placeOfBirth: { code: null, village: '', commune: '', district: '', province: '', country: CAMBODIA },
  idNumber: null,
});

function ParentColumn({
  role,
  value,
  onChange,
  issues,
  editable,
  fromRegisterAt,
}: {
  role: Role;
  value: Parent | null;
  onChange: (p: Parent | null) => void;
  issues: Issue[];
  editable: boolean;
  /** Filled from the national ID register when the draft was created. */
  fromRegisterAt?: string;
}) {
  const { t } = useTranslation();
  const label = useFieldLabel();
  const forField = (...fs: string[]) => issues.filter((i) => fs.some((f) => i.field === `${role}.${f}`));
  if (!value) {
    return (
      <div className="rounded-lg border border-dashed border-slate-300 p-3 text-sm">
        <div className="mb-2 font-bold">{t(`fields.${role}`)}</div>
        <p className="text-slate-500">{t('commune.noParent')}</p>
        {editable && (
          <Button variant="secondary" className="mt-2" onClick={() => onChange(blankParent())}>
            {t('commune.addParent')}
          </Button>
        )}
      </div>
    );
  }
  const set = (p: Partial<Parent>) => onChange({ ...value, ...p });
  const pob = value.placeOfBirth;
  const abroad = !!pob.country && pob.country !== CAMBODIA;
  const setPob = (k: 'village' | 'commune' | 'district' | 'province' | 'country', v: string) => onChange({ ...value, placeOfBirth: { ...pob, code: null, [k]: v } });
  const setAbroad = (on: boolean) =>
    onChange({ ...value, placeOfBirth: { code: null, village: '', commune: '', district: '', province: '', country: on ? '' : CAMBODIA } });
  return (
    <div className="space-y-3 rounded-lg border border-slate-200 p-3" data-field={role}>
      <div className="flex flex-wrap items-center gap-2 font-bold">
        {t(`fields.${role}`)}
        {fromRegisterAt && value.idNumber && !forField('idNumber').some((i) => i.code.endsWith('_ID_NOT_FOUND')) && (
          <SourceBadge source="GDI" what={t('commune.fromIdRegister')} service="GDI/ID_REGISTRY/getParentIdentity" at={fromRegisterAt} />
        )}
      </div>
      <Field label={label('idNumber')} issues={forField('idNumber')} hint={t('commune.idRefills')} locked={!editable}>
        <Input value={value.idNumber ?? ''} onChange={(e) => set({ idNumber: e.target.value.replace(/\D/g, '').slice(0, 9) || null })} disabled={!editable} className="font-mono" />
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label={label('lastNameKh')} issues={forField('lastNameKh')} locked={!editable} name="lastNameKh">
          <Input value={value.lastNameKh} onChange={(e) => set({ lastNameKh: e.target.value })} disabled={!editable} lang="km" />
        </Field>
        <Field label={label('firstNameKh')} issues={forField('firstNameKh')} locked={!editable} name="firstNameKh">
          <Input value={value.firstNameKh} onChange={(e) => set({ firstNameKh: e.target.value })} disabled={!editable} lang="km" />
        </Field>
        <Field label={label('lastNameEn')} issues={forField('lastNameEn')} locked={!editable} name="lastNameEn">
          <Input value={value.lastNameEn} onChange={(e) => set({ lastNameEn: e.target.value.toUpperCase() })} disabled={!editable} />
        </Field>
        <Field label={label('firstNameEn')} issues={forField('firstNameEn')} locked={!editable} name="firstNameEn">
          <Input value={value.firstNameEn} onChange={(e) => set({ firstNameEn: e.target.value.toUpperCase() })} disabled={!editable} />
        </Field>
        <Field label={label('nationality')} issues={forField('nationality')} locked={!editable}>
          <Input value={value.nationality} onChange={(e) => set({ nationality: e.target.value.toUpperCase() })} disabled={!editable} />
        </Field>
        <Field label={label('dob')} issues={forField('dob')} locked={!editable} name="dob">
          <Input type="date" value={value.dob} onChange={(e) => set({ dob: e.target.value })} disabled={!editable} />
        </Field>
      </div>
      <Field label={label('placeOfBirth')} issues={forField('placeOfBirth')} hint={placeText(pob, true) || undefined} locked={!editable}>
        <div className="space-y-2">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={abroad} onChange={(e) => setAbroad(e.target.checked)} disabled={!editable} /> {t('commune.bornAbroad')}
          </label>
          {abroad ? (
            <div className="grid grid-cols-2 gap-2">
              {(['country', 'province', 'district', 'village'] as const).map((k) => (
                <Input
                  key={k}
                  value={pob[k]}
                  onChange={(e) => setPob(k, e.target.value)}
                  disabled={!editable}
                  placeholder={t(k === 'country' ? 'fields.country' : `commune.abroad_${k}`)}
                  aria-label={t(k === 'country' ? 'fields.country' : `commune.abroad_${k}`)}
                  lang="km"
                />
              ))}
            </div>
          ) : (
            <VillagePicker
              villageCode={pob.code}
              onChange={(c) => onChange({ ...value, placeOfBirth: { ...pob, code: c.villageCode || null, country: CAMBODIA } })}
              disabled={!editable}
              label={`${t(`fields.${role}`)} · ${label('placeOfBirth')}`}
            />
          )}
        </div>
      </Field>
    </div>
  );
}

const CHILD_FIELDS = ['lastNameKh', 'firstNameKh', 'lastNameEn', 'firstNameEn', 'gender', 'dob', 'lunarDob', 'nationality', 'placeOfBirth', 'residenceAtBirth'];

function RegistrationEditor({ id, pending, onPendingDone }: { id: string; pending: PendingEdit | null; onPendingDone: () => void }) {
  const { t } = useTranslation();
  const label = useFieldLabel();
  const interval = useLiveInterval();
  // Live: every CamDX message refreshes it, so it skips the automatic checks (those call MOH and GDI over CamDX, which
  // would refresh it again, in a loop). The checks are fetched below, once per change of the registration.
  const reg = useQuery({
    queryKey: ['live', 'moi-reg', id],
    queryFn: () => call(inst.GET('/moi/registrations/{id}', { params: { path: { id }, query: { checks: 'false' } } })),
    refetchInterval: interval,
  });
  const checkStatus = reg.data?.status;
  const checks = useQuery({
    queryKey: ['moi-reg-checks', id, reg.data?.updatedAt],
    queryFn: () => call(inst.GET('/moi/registrations/{id}', { params: { path: { id } } })),
    enabled: checkStatus === 'SUBMITTED' || checkStatus === 'AWAITING_RECONFIRMATION',
    staleTime: Infinity,
  });
  const autoChecks = checks.data?.autoChecks ?? null;
  const [form, setForm] = useState<Fields | null>(null);
  const [shownIssues, setShownIssues] = useState<Issue[] | null>(null);
  const [savedState, setSavedState] = useState<'saved' | 'notSaved' | null>(null);
  const syncedAt = useRef<string | null>(null);

  // Load server state into the form whenever the stored registration changes.
  useEffect(() => {
    if (reg.data && reg.data.updatedAt !== syncedAt.current) {
      syncedAt.current = reg.data.updatedAt;
      setForm(reg.data.fields);
      setShownIssues(null);
    }
  }, [reg.data]);

  const diff = (f: Fields): Patch => {
    const out: Record<string, unknown> = {};
    if (!reg.data) return out;
    const stored = reg.data.fields;
    for (const k of EDITABLE) {
      const v = f[k];
      if (v !== stored[k] && v !== null && v !== '') out[k] = v;
    }
    const mother = parentPatch(f.mother, stored.mother);
    const father = parentPatch(f.father, stored.father);
    if (mother) out.mother = mother;
    if (father) out.father = father;
    return out as Patch;
  };

  const save = useMutation({
    mutationFn: (patch: Patch) => call(inst.PATCH('/moi/registrations/{id}', { params: { path: { id } }, body: patch })),
    onSuccess: () => {
      setSavedState('saved');
      setShownIssues(null);
      void reg.refetch();
    },
    onError: (e) => {
      setSavedState('notSaved');
      const iss = issuesOf(e);
      if (iss) setShownIssues(iss);
      toastError(e, t('commune.notSaved'));
    },
  });
  const check = useMutation({
    mutationFn: (patch: Patch) => call(inst.POST('/moi/registrations/{id}/validate', { params: { path: { id } }, body: patch })),
    onSuccess: (r) => setShownIssues(r.issues),
    onError: (e) => toastError(e),
  });
  const approve = useMutation({
    mutationFn: () => call(inst.POST('/moi/registrations/{id}/approve', { params: { path: { id } } })),
    onSuccess: () => void reg.refetch(),
    onError: (e) => toastError(e),
  });
  // Commune office: the informant re-confirms the clerk's change with a thumbprint (registered at once).
  const thumbReconfirm = useMutation({
    mutationFn: () => call(inst.POST('/moi/registrations/office-requests/{id}/reconfirm', { params: { path: { id } }, body: { thumbprint: true } })),
    onSuccess: () => void reg.refetch(),
    onError: (e) => toastError(e),
  });
  const send = useMutation({
    mutationFn: () => call(inst.POST('/moi/registrations/{id}/send-to-parents', { params: { path: { id } } })),
    onSuccess: () => void reg.refetch(),
    onError: (e) => {
      const iss = issuesOf(e);
      if (iss) setShownIssues(iss);
      toastError(e);
    },
  });

  // Presenter: the notice just arrived (or the parents just confirmed) — bring it to the middle of the pane.
  const status = reg.data?.status;
  useEffect(() => {
    if (status === 'CONFIRMED') spotlightWhenReady('[data-testid="registered"]');
    else if (status === 'DRAFT' || status === 'SUBMITTED') spotlightWhenReady('[data-testid="hospital-notice"]');
  }, [status]);

  // Presenter remote edit: type into this form, then press Save — the audience sees the inline rule.
  useEffect(() => {
    if (!pending || pending.regId !== id || !reg.data || !form) return;
    const next = { ...form, ...pending.patch } as Fields;
    setForm(next);
    const first = Object.keys(pending.patch)[0];
    if (first) window.setTimeout(() => spotlight(`[data-field="${first}"]`), 50);
    const p = pending;
    onPendingDone();
    save.mutateAsync(diff(next)).then(p.resolve, p.reject);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, reg.data, form]);

  if (reg.isLoading || !form) return <Spinner />;
  if (reg.isError || !reg.data) return <Notice tone="error" title={explain(reg.error)} />;
  const r = reg.data;
  // A submitted request (confirmed Flow 1) is approved, not sent to the parents. A clerk change sends it back to the
  // parent for one re-confirmation; hospital data and register-backed parents are never editable here.
  const isRequest = r.status === 'SUBMITTED' || r.status === 'AWAITING_RECONFIRMATION';
  const editable = r.status === 'DRAFT' || r.status === 'NEEDS_VERIFICATION' || isRequest;
  const lk = (k: string) => !editable || r.lockedFields.includes(k);
  const unverified = r.status === 'NEEDS_VERIFICATION';
  const checksFailed = (autoChecks ?? []).some((c) => c.status === 'FAIL');
  const issues = shownIssues ?? r.issues;
  const forField = (...fs: string[]) => issues.filter((i) => fs.includes(i.field));
  const errs = issues.filter((i) => i.severity === 'ERROR').length;
  const set = (p: Partial<Fields>) => {
    setForm((f) => (f ? { ...f, ...p } : f));
    setSavedState(null);
  };
  const shown = (i: Issue) => CHILD_FIELDS.includes(i.field) || i.field.startsWith('mother.') || i.field.startsWith('father.');

  return (
    <div className="space-y-4">
      {r.status === 'AWAITING_PARENT' && (
        <Notice tone="warning" title={t('commune.waitingParents')}>
          <Hourglass className="inline size-4 animate-pulse" /> {t('screens.portal')}
        </Notice>
      )}
      {isRequest && (
        <div className="space-y-2 rounded-lg border border-slate-200 p-3" data-testid="request-panel" data-status={r.status}>
          {r.confirmation && <ConfirmationLine c={r.confirmation} />}
          {autoChecks ? <AutoChecks checks={autoChecks} /> : checks.isFetching && <Spinner />}
          {r.status === 'AWAITING_RECONFIRMATION' && (
            <Notice tone="warning" title={t('commune.waitingReconfirm')}>
              <ClerkDiff changes={r.clerkChanges} />
              {r.request?.channel === 'COMMUNE_OFFICE' && <p className="mt-2 text-sm">{t('commune.reconfirmEitherWay')}</p>}
              {r.request?.channel === 'COMMUNE_OFFICE' && (
                <Button className="mt-2" icon={<Fingerprint className="size-4" />} loading={thumbReconfirm.isPending} onClick={() => thumbReconfirm.mutate()} data-testid="office-reconfirm">
                  {t('commune.thumbReconfirm')}
                </Button>
              )}
            </Notice>
          )}
          {r.status === 'SUBMITTED' && <p className="text-xs text-slate-500">{t('commune.editSendsBack')}</p>}
        </div>
      )}
      {r.status === 'CONFIRMED' && r.kidc && (
        <div data-testid="registered">
        <Notice tone="success" title={t('commune.confirmed')}>
          <div className="flex flex-wrap items-center gap-3">
            {r.confirmation ? (
              <ConfirmationLine c={r.reconfirmation ? { method: r.reconfirmation.method, confirmedAt: r.reconfirmation.at } : r.confirmation} />
            ) : (
              <SourceBadge source="Portal" what={t('commune.confirmedVia')} service="MOI/CIVIL_REGISTRY/confirmRegistration" at={r.updatedAt} />
            )}
            <Kidc id={r.kidc} className="text-base" />
            <Link to={`/commune/certificate/${r.kidc}`} className="inline-flex items-center gap-1 font-semibold text-accent underline">
              <FileText className="size-4" /> {t('commune.printCertificate')}
            </Link>
          </div>
        </Notice>
        </div>
      )}

      {r.notified && (
        <div className="rounded-lg border border-teal-200 bg-teal-50 p-3 text-sm text-teal-900" data-testid="hospital-notice">
          <div className="flex flex-wrap items-center gap-2 font-bold">
            {t('commune.hospitalNotice')}
            {r.notificationRef?.startsWith('SBX-') ? (
              <SourceBadge source="CamDX sandbox" what={t('commune.fromSandbox')} service={`MOH birth-notices/${r.notificationRef.slice(4)}`} at={r.createdAt} />
            ) : (
              <SourceBadge source="MOH" what={t('commune.fromHospitalNotice')} service="MOH/BIRTH_NOTIFY/getBirthNotice" at={r.createdAt} />
            )}
          </div>
          {r.request && (
            <div className="mt-1 font-semibold" data-testid="portal-request-line">
              {t(r.request.channel === 'CAMDX_SANDBOX' ? 'commune.sandboxRequest' : r.request.channel === 'COMMUNE_OFFICE' ? 'commune.officeRequest' : 'commune.portalRequest', { who: t(`fields.${r.request.requestedBy === 'FATHER' ? 'father' : 'mother'}`).toLowerCase() })}
              {r.request.parentEditedAt && <span className="ml-2 rounded bg-amber-100 px-1.5 text-amber-900">{t('commune.parentEditedNames')}</span>}
            </div>
          )}
          <div className="mt-1 flex flex-wrap gap-x-4">
            {r.notificationRef && !r.notificationRef.startsWith('SBX-') && (
              <span className="font-mono">
                {r.notificationRef}
                {r.noticeVersion && r.noticeVersion > 1 && <span className="ml-1 font-sans text-xs">v{r.noticeVersion}</span>}
              </span>
            )}
            <span>
              {t('fields.gender')}: <b>{t(`common.sex_${r.notified.gender}`)}</b>
            </span>
            <span>
              {t('fields.dob')}: <b><KhDate date={r.notified.birthDate} /></b>
            </span>
            <span>
              {t('commune.hospitalLocation')}: <b><AreaName code={r.notified.placeOfDeliveryCode} /></b>
            </span>
          </div>
        </div>
      )}

      {r.paper && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900" data-testid="paper-certificate">
          <div className="flex flex-wrap items-center gap-2 font-bold">
            <ScrollText className="size-4" /> {t('commune.paperButton')}
            <Badge tone="amber">{t('commune.paperKept')}</Badge>
          </div>
          <div className="mt-1 flex flex-wrap gap-x-4">
            <span>
              {t('commune.paperBookNo')}: <b className="font-mono">{r.paper.registerBookNo}</b>
            </span>
            <span>
              {t('commune.paperCertificateNo')}: <b className="font-mono">{r.paper.certificateNo}</b>
            </span>
            <span>
              {t('commune.paperRegisteredAt')}: <b><KhDate date={r.paper.registeredAt} /></b>
            </span>
            <span>
              {t('commune.paperRegistrar')}: <b lang="km">{r.paper.registrarName}</b>
            </span>
            <span>
              {t('commune.legacyType')}: <b>{t(`commune.legacy_${r.paper.legacyType}`)}</b>
            </span>
          </div>
          {r.verification && <PaperVerification regId={id} v={r.verification} editable={editable} onDone={() => void reg.refetch()} />}
        </div>
      )}

      {r.declaration && (
        <div className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900" data-testid="declaration">
          <div className="flex flex-wrap items-center gap-2 font-bold">
            <UserCheck className="size-4" /> {t('commune.declaredBox')}
            {r.declaration.tier && <Badge tone={r.declaration.tier === 'ON_TIME' ? 'green' : 'amber'}>{t(`commune.tierShort_${r.declaration.tier}`)}</Badge>}
          </div>
          <div className="mt-1 flex flex-wrap gap-x-4">
            <span>
              {t('commune.declaredAt')}: <b><KhDate date={r.declaration.declaredAt} /></b>
            </span>
            <span>
              {t('commune.birthSetting')}: <b>{t(`commune.setting_${r.declaration.birthSetting}`)}</b>
            </span>
            {r.declaration.witnesses.map((w, i) => (
              <span key={w.nid}>
                {t('commune.witness', { n: i + 1 })}: <b lang="km">{w.nameKh ?? '—'}</b> <span className="font-mono">{w.nid}</span> ({t(`commune.method_${w.confirmedBy}`)})
              </span>
            ))}
            {r.declaration.villageChief && (
              <span>
                {t('commune.chiefName')}: <b lang="km">{r.declaration.villageChief.name}</b> (<KhDate date={r.declaration.villageChief.statementDate} />)
              </span>
            )}
            {r.declaration.lateReason && (
              <span>
                {t('commune.lateReason')}: <b lang="km">{r.declaration.lateReason}</b>
              </span>
            )}
            {r.declaration.birthPlace && (
              <span>
                {t('commune.actualBirthPlace')}:{' '}
                <b>
                  {r.declaration.birthPlace.villageCode && <AreaName code={r.declaration.birthPlace.villageCode} />}
                  {r.declaration.birthPlace.villageCode && r.declaration.birthPlace.detail && ' · '}
                  {r.declaration.birthPlace.detail}
                </b>
              </span>
            )}
          </div>
        </div>
      )}

      <h3 className="font-display text-lg font-bold">{t('commune.child')}</h3>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={label('lastNameKh')} issues={forField('lastNameKh')} locked={!editable}>
          <Input value={form.lastNameKh} onChange={(e) => set({ lastNameKh: e.target.value })} disabled={!editable} lang="km" />
        </Field>
        <Field label={label('firstNameKh')} issues={forField('firstNameKh')} locked={!editable}>
          <Input value={form.firstNameKh} onChange={(e) => set({ firstNameKh: e.target.value })} disabled={!editable} lang="km" />
        </Field>
        <Field label={label('lastNameEn')} issues={forField('lastNameEn')} locked={!editable}>
          <Input value={form.lastNameEn} onChange={(e) => set({ lastNameEn: e.target.value.toUpperCase() })} disabled={!editable} />
        </Field>
        <Field label={label('firstNameEn')} issues={forField('firstNameEn')} locked={!editable}>
          <Input value={form.firstNameEn} onChange={(e) => set({ firstNameEn: e.target.value.toUpperCase() })} disabled={!editable} />
        </Field>
        <Field label={label('gender')} issues={forField('gender')} locked={lk('gender')} name="gender">
          <Select value={form.gender} onChange={(e) => set({ gender: e.target.value as Fields['gender'] })} disabled={lk('gender')}>
            <option value="M">{t('common.sex_M')}</option>
            <option value="F">{t('common.sex_F')}</option>
          </Select>
        </Field>
        <Field label={label('dob')} issues={forField('dob')} locked={lk('dob')}>
          <Input type="date" value={form.dob} onChange={(e) => set({ dob: e.target.value })} disabled={lk('dob')} />
        </Field>
        <Field label={label('lunarDob')} issues={forField('lunarDob')} hint={t('commune.lunarAuto')} locked>
          <Input value={form.lunarDob ?? ''} readOnly lang="km" />
        </Field>
        <Field label={label('nationality')} issues={forField('nationality')} locked={!editable}>
          <Input value={form.nationality} onChange={(e) => set({ nationality: e.target.value.toUpperCase() })} disabled={!editable} />
        </Field>
        <div className="sm:col-span-2">
          <Field label={label('placeOfBirth')} issues={forField('placeOfBirth')} hint={placeText(r.placeOfBirth, true)} locked={!editable}>
            <VillagePicker villageCode={form.placeOfBirthCode} onChange={(c) => set({ placeOfBirthCode: c.villageCode })} disabled={!editable} label={label('placeOfBirth')} />
          </Field>
        </div>
        <div className="sm:col-span-2">
          <Field label={label('residenceAtBirth')} issues={forField('residenceAtBirth')} hint={placeText(r.residenceAtBirth, true)} locked={!editable}>
            <VillagePicker
              villageCode={form.residenceVillageCode}
              onChange={(c) => set({ provinceCode: c.provinceCode, districtCode: c.districtCode, communeCode: c.communeCode, residenceVillageCode: c.villageCode })}
              disabled={!editable}
              label={label('residenceAtBirth')}
            />
          </Field>
        </div>
      </div>

      <h3 className="font-display text-lg font-bold">{t('fields.parents')}</h3>
      <div className="grid gap-4 md:grid-cols-2">
        {(['father', 'mother'] as const).map((role) => (
          <ParentColumn
            key={role}
            role={role}
            value={form[role]}
            onChange={(p) => set({ [role]: p } as Partial<Fields>)}
            issues={issues}
            editable={editable && !r.lockedFields.includes(role)}
            fromRegisterAt={r.notified ? r.createdAt : undefined}
          />
        ))}
      </div>

      {/* Issues not tied to a visible field (e.g. missing mother) */}
      {issues
        .filter((i) => !shown(i))
        .map((i) => (
          <IssueLine key={i.code} issue={i} />
        ))}

      {editable && (
        <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
          <Button variant="secondary" icon={<ShieldCheck className="size-4" />} loading={check.isPending} onClick={() => check.mutate(diff(form))}>
            {t('common.check')}
          </Button>
          <Button variant="secondary" icon={<Save className="size-4" />} loading={save.isPending} onClick={() => save.mutate(diff(form))}>
            {t('common.save')}
          </Button>
          {isRequest ? (
            <Button
              icon={<CheckCircle2 className="size-4" />}
              loading={approve.isPending}
              disabled={errs > 0 || checksFailed || r.status !== 'SUBMITTED'}
              onClick={() => approve.mutate()}
              data-testid="approve"
            >
              {t('commune.approve')}
            </Button>
          ) : (
            <Button icon={<Send className="size-4" />} loading={send.isPending} disabled={errs > 0 || unverified} onClick={() => send.mutate()} data-testid="send-to-parents">
              {t('commune.sendToParents')}
            </Button>
          )}
          {r.confirmerRole === 'SUBJECT' && <Badge tone="blue">{t('commune.confirmer_SUBJECT')}</Badge>}
          <span className="ml-auto text-sm">
            {savedState === 'notSaved' && <Badge tone="red">{t('commune.notSaved')}</Badge>}
            {savedState === 'saved' && <Badge tone="green">{t('commune.saved')}</Badge>}
            {errs === 0 ? <Badge tone="green">{t('commune.noIssues')}</Badge> : <Badge tone="red">{t('commune.issues', { n: errs })}</Badge>}
          </span>
        </div>
      )}
    </div>
  );
}

// ── Confirmed Flow 1: automatic checks, unclaimed notices, the commune-office request ──
/** Step 8: notice valid at MOH, IDs valid at GDI, the 30-day rule, duplicates, marriage record. */
function AutoChecks({ checks }: { checks: I['AutoCheckDto'][] }) {
  const { t } = useTranslation();
  return (
    <ul className="grid gap-1 sm:grid-cols-2" data-testid="auto-checks">
      {checks.map((c) => (
        <li key={c.code} className="flex items-start gap-1.5 text-sm" data-check={c.code} data-status={c.status} title={c.detail}>
          <span className={cx('mt-0.5 font-bold', c.status === 'PASS' ? 'text-emerald-600' : c.status === 'FAIL' ? 'text-red-600' : 'text-slate-400')}>
            {c.status === 'PASS' ? '✓' : c.status === 'FAIL' ? '✗' : '–'}
          </span>
          <span>
            {t(`commune.check_${c.code}`)}
            {c.status !== 'PASS' && <span className="block text-xs text-slate-500">{c.detail}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Birth signals nobody has claimed yet (no names, no ID numbers). From 20 days: highlighted, with “រំលឹក”. */
function UnclaimedNotices() {
  const { t } = useTranslation();
  const { time } = usePrefs();
  const interval = useLiveInterval();
  const q = useQuery({ queryKey: ['live', 'moi-signals'], queryFn: () => call(inst.GET('/moi/birth-signals')), refetchInterval: interval });
  const remind = useMutation({
    mutationFn: (ref: string) => call(inst.POST('/moi/birth-signals/{ref}/remind', { params: { path: { ref } } })),
    onSuccess: (r) => {
      toast.success(t(`commune.reminded_${r.channel}`));
      void q.refetch();
    },
    onError: (e) => toastError(e),
  });
  const items = q.data ?? [];
  if (!items.length) return null;
  return (
    <div className="mt-4 border-t border-slate-100 pt-3" data-testid="unclaimed">
      <h4 className="mb-2 text-sm font-bold text-slate-700">{t('commune.unclaimed')}</h4>
      <ul className="space-y-1.5">
        {items.map((s) => (
          <li
            key={s.noticeRef}
            className={cx('rounded-md border p-2 text-sm', s.late ? 'border-red-200 bg-red-50' : s.remind ? 'border-amber-300 bg-amber-50' : 'border-slate-200')}
            data-signal={s.noticeRef}
            data-remind={s.remind}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono font-semibold">{s.noticeRef}</span>
              <span className="text-xs text-slate-500">{t('commune.daysOld', { n: s.daysSinceBirth })}</span>
            </div>
            {s.late && <div className="text-xs text-red-800">{t('commune.lateRules')}</div>}
            {s.reminderSentAt ? (
              <div className="text-xs text-slate-600">
                {t(`commune.reminded_${s.reminderChannel ?? 'PORTAL'}`)} · {time(s.reminderSentAt)}
              </div>
            ) : (
              s.remind && (
                <Button variant="secondary" className="mt-1 py-1 text-xs" icon={<Bell className="size-3.5" />} loading={remind.isPending && remind.variables === s.noticeRef} onClick={() => remind.mutate(s.noticeRef)} data-testid="remind">
                  {t('commune.remind')}
                </Button>
              )
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

const OFFICE_NAME_KEYS = ['lastNameKh', 'firstNameKh', 'lastNameEn', 'firstNameEn'] as const;

/**
 * The commune office: the clerk opens the same request form for the parent at the counter (the slip's reference and
 * the informant's ID number; without the slip, the mother's ID number + birth date + hospital). Same locked MOH and GDI
 * data; the family gives the name; the informant confirms with a thumbprint on the printed form.
 */
/** Presenter remote: the clerk fills the office form at the counter, the audience watches (see Commune: commune.office). */
interface PendingOffice {
  informantNid: string;
  noticeRef?: string;
  match?: { motherNid: string; birthDate: string; hospitalId: string };
  names: { lastNameKh: string; firstNameKh: string; lastNameEn: string; firstNameEn: string };
  resolve: (v: unknown) => void;
  reject: (e: unknown) => void;
}
type OfficeStart = { nid: string; noSlip: boolean; ref: string; match: { motherNid: string; birthDate: string; hospitalId: string } };
type OfficeNames = PendingOffice['names'];

function OfficeRequestForm({ onDone, onCancel, pending, onPendingDone }: { onDone: (regId: string) => void; onCancel: () => void; pending?: PendingOffice | null; onPendingDone?: () => void }) {
  const { t } = useTranslation();
  const label = useFieldLabel();
  const { prefs } = usePrefs();
  const [ref, setRef] = useState('');
  const [nid, setNid] = useState('');
  const [noSlip, setNoSlip] = useState(false);
  const [match, setMatch] = useState({ motherNid: '', birthDate: '', hospitalId: 'H-PP-001' });
  const [problem, setProblem] = useState<{ code: string; days?: number } | null>(null);
  const hospitals = useQuery({ queryKey: ['hospitals'], queryFn: () => call(inst.GET('/moh/hospitals')), enabled: noSlip });
  const [req, setReq] = useState<I['BirthRequestDto'] | null>(null);
  const [names, setNames] = useState({ lastNameKh: '', firstNameKh: '', lastNameEn: '', firstNameEn: '' });
  const [issues, setIssues] = useState<Issue[]>([]);
  const start = useMutation({
    mutationFn: (v: OfficeStart) =>
      call(
        inst.POST('/moi/registrations/office-requests', {
          // The mother's ID number defaults to the informant's: usually the mother is the one at the counter.
          body: v.noSlip ? { informantNid: v.nid, match: { ...v.match, motherNid: v.match.motherNid || v.nid } } : { informantNid: v.nid, noticeRef: v.ref.trim().toUpperCase() },
        }),
      ),
    onSuccess: (r) => {
      setProblem(null);
      setReq(r);
      setNames({ ...r.child });
    },
    onError: (e) => {
      // The answers a family can act on are shown in the form, as in the portal (the rest as a toast).
      if (isApiError(e) && ['NO_BIRTH_NOTICE', 'NOT_FOUND', 'LATE_REGISTRATION', 'NOTICE_ALREADY_CLAIMED'].includes(e.code)) {
        setProblem({ code: e.code === 'NOT_FOUND' ? 'NO_BIRTH_NOTICE' : e.code, days: (e.details as { daysSinceBirth?: number } | undefined)?.daysSinceBirth });
      } else toastError(e);
    },
  });
  const ready = nid.length === 9 && (noSlip ? (match.motherNid === '' || match.motherNid.length === 9) && !!match.birthDate && !!match.hospitalId : !!ref.trim());
  const save = useMutation({
    mutationFn: (v: { id: string; names: OfficeNames }) => call(inst.PATCH('/moi/registrations/office-requests/{id}', { params: { path: { id: v.id } }, body: v.names })),
    onSuccess: (r) => {
      setIssues([]);
      setReq(r);
    },
    onError: (e) => {
      const iss = issuesOf(e);
      if (iss) setIssues(iss);
      else toastError(e);
    },
  });
  const submit = useMutation({
    mutationFn: (id: string) => call(inst.POST('/moi/registrations/office-requests/{id}/submit', { params: { path: { id } }, body: { thumbprint: true } })),
    onSuccess: (r) => onDone(r.registrationId),
    onError: (e) => toastError(e),
  });

  // Presenter remote: type what the family says at the counter, find the notice, enter the name, thumbprint.
  useEffect(() => {
    if (!pending) return;
    const p = pending;
    onPendingDone?.();
    const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
    void (async () => {
      try {
        const v: OfficeStart = { nid: p.informantNid, noSlip: !!p.match, ref: p.noticeRef ?? '', match: p.match ?? { motherNid: '', birthDate: '', hospitalId: 'H-PP-001' } };
        setNid(v.nid);
        setNoSlip(v.noSlip);
        setRef(v.ref);
        setMatch(v.match);
        window.setTimeout(() => spotlight('[data-testid="office-start"]'), 50);
        await pause(1200);
        const r = await start.mutateAsync(v);
        window.setTimeout(() => spotlight('[data-testid="birth-preview"]'), 50);
        await pause(1500);
        setNames(p.names);
        await pause(900);
        await save.mutateAsync({ id: r.registrationId, names: p.names });
        window.setTimeout(() => spotlight('[data-testid="office-submit"]'), 50);
        await pause(1000);
        p.resolve(await submit.mutateAsync(r.registrationId));
      } catch (e) {
        // The form shows what the family can do instead (not found, late registration, already claimed).
        window.setTimeout(() => spotlight('[data-testid="office-problem"]'), 50);
        p.reject(e);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending]);
  return (
    <div className="space-y-4" data-testid="office-form">
      <div className="flex items-center justify-between">
        <h3 className="font-display text-lg font-bold">{t('commune.officeTitle')}</h3>
        <Button variant="secondary" onClick={onCancel}>
          {t('common.cancel')}
        </Button>
      </div>
      <p className="text-sm text-slate-600">{t('commune.officeHint')}</p>
      {!req ? (
        <div className="space-y-3">
          <form
            className="grid gap-2 sm:grid-cols-2 sm:items-start"
            onSubmit={(e) => {
              e.preventDefault();
              if (ready) start.mutate({ nid, noSlip, ref, match });
            }}
          >
            <Field label={t('commune.informantNid')}>
              <Input value={nid} onChange={(e) => setNid(e.target.value.replace(/\D/g, '').slice(0, 9))} className="font-mono" inputMode="numeric" data-testid="office-nid" />
            </Field>
            {!noSlip ? (
              <Field label={t('birth.slipRef')}>
                <Input value={ref} onChange={(e) => setRef(e.target.value.toUpperCase())} placeholder="BN-XXXXXXXX" className="font-mono" data-testid="office-ref" />
              </Field>
            ) : (
              <>
                <Field label={t('fields.motherNid')} hint={t('commune.motherNidDefault')}>
                  <Input
                    value={match.motherNid}
                    placeholder={nid || undefined}
                    onChange={(e) => setMatch((m) => ({ ...m, motherNid: e.target.value.replace(/\D/g, '').slice(0, 9) }))}
                    className="font-mono"
                    inputMode="numeric"
                    data-testid="office-mother-nid"
                  />
                </Field>
                <Field label={t('fields.dob')}>
                  <Input type="date" value={match.birthDate} onChange={(e) => setMatch((m) => ({ ...m, birthDate: e.target.value }))} required data-testid="office-birth-date" />
                </Field>
                <Field label={t('hospital.hospital')}>
                  <Select value={match.hospitalId} onChange={(e) => setMatch((m) => ({ ...m, hospitalId: e.target.value }))} data-testid="office-hospital">
                    {(hospitals.data ?? []).map((h) => (
                      <option key={h.id} value={h.id}>
                        {prefs.lang === 'km' ? h.nameKh : h.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              </>
            )}
            <div className="sm:col-span-2">
              <Button type="submit" icon={<Search className="size-4" />} loading={start.isPending} disabled={!ready} data-testid="office-start">
                {t(noSlip ? 'birth.find' : 'birth.start')}
              </Button>
            </div>
          </form>
          <button
            type="button"
            className="text-sm font-semibold text-accent underline"
            onClick={() => {
              setNoSlip((v) => !v);
              setProblem(null);
            }}
            data-testid="office-no-slip"
          >
            {t(noSlip ? 'commune.officeHaveSlip' : 'commune.officeNoSlip')}
          </button>
          {problem && (
            <div data-testid="office-problem">
              <Notice tone={problem.code === 'LATE_REGISTRATION' ? 'warning' : 'info'} title={t(`birth.problem_${problem.code}`)}>
                {t(`commune.officeProblem_${problem.code}`, { n: problem.days ?? 0 })}
              </Notice>
            </div>
          )}
        </div>
      ) : (
        <BirthRequestPreview
          req={req}
          childSlot={
            <form
              className="grid gap-3 rounded-lg bg-slate-50 p-3 sm:grid-cols-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (req) save.mutate({ id: req.registrationId, names });
              }}
            >
              {OFFICE_NAME_KEYS.map((k) => (
                <Field key={k} label={label(k)} issues={issues.filter((i) => i.field === k)} name={k}>
                  <Input value={names[k]} lang={k.endsWith('Kh') ? 'km' : undefined} onChange={(e) => setNames((n) => ({ ...n, [k]: k.endsWith('En') ? e.target.value.toUpperCase() : e.target.value }))} required />
                </Field>
              ))}
              <div className="flex flex-wrap gap-2 sm:col-span-2">
                <Button type="submit" variant="secondary" icon={<Save className="size-4" />} loading={save.isPending}>
                  {t('common.save')}
                </Button>
                <Button icon={<Fingerprint className="size-4" />} loading={submit.isPending} disabled={!req.canSubmit} onClick={() => req && submit.mutate(req.registrationId)} data-testid="office-submit">
                  {t('commune.thumbSubmit')}
                </Button>
              </div>
            </form>
          }
        />
      )}
    </div>
  );
}

// ── Drafts the clerk starts: paper certificate, or a birth declared at the commune ──
/**
 * CamDX Hackathon sandbox (read-only, fictional): birth registration requests a parent submitted there. Import → MoI
 * reads the request, its birth notice, the people, household and area, and makes the usual draft with that parent as the
 * requester (server side, team token).
 */
function SandboxImport({ onOpen, onCancel }: { onOpen: (regId: string) => void; onCancel: () => void }) {
  const { t } = useTranslation();
  const list = useQuery({ queryKey: ['sandbox-requests'], queryFn: () => call(inst.GET('/moi/sandbox/birth-requests')), staleTime: 30_000 });
  const [result, setResult] = useState<I['SandboxImportDto'] | null>(null);
  const imp = useMutation({
    mutationFn: (applicationId: string) => call(inst.POST('/moi/sandbox/birth-requests/{applicationId}/import', { params: { path: { applicationId } } })),
    onSuccess: (r) => {
      setResult(r);
      toast.success(r.alreadyImported ? t('commune.sandboxAgain') : t('commune.sandboxImported', { id: r.registrationId.slice(0, 8) }));
      void list.refetch();
    },
    onError: (e) => toastError(e),
  });
  const calls = result?.calls ?? list.data?.calls ?? [];
  return (
    <div className="space-y-3" data-testid="sandbox-import">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-bold">
          <CloudDownload className="size-5" /> {t('commune.sandboxTitle')}
        </h2>
        <Button variant="secondary" onClick={onCancel}>
          {t('common.cancel')}
        </Button>
      </div>
      <p className="text-sm text-slate-600">{t('commune.sandboxHint')}</p>
      {list.isLoading && (
        <div className="flex items-center gap-2 text-slate-600">
          <Spinner /> {t('commune.sandboxLoading')}
        </div>
      )}
      {list.error && <Notice tone="error" title={explain(list.error)} />}
      {list.data && (
        <>
          <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-700">
            {t('commune.sandboxCount', { submitted: list.data.submitted, total: list.data.total })}
            {Object.entries(list.data.byStatus).map(([status, n]) => (
              <Badge key={status} tone={status === 'SUBMITTED' ? 'amber' : status === 'COMPLETED' ? 'green' : status === 'REJECTED' ? 'red' : 'slate'}>
                {n} {t(`commune.sandboxStatus_${status}`, { defaultValue: status.toLowerCase() })}
              </Badge>
            ))}
          </div>
          {list.data.requests.length === 0 && <Empty>{t('commune.sandboxEmpty')}</Empty>}
          {list.data.requests.map((r) => (
            <div key={r.applicationId} className="rounded-lg border border-slate-200 p-3" data-testid="sandbox-request">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-lg font-bold">
                    {r.child ? (
                      <>
                        {r.child.nameKh} <span className="font-semibold text-slate-600">/ {r.child.nameEn}</span>
                      </>
                    ) : (
                      r.serviceName
                    )}
                  </div>
                  <div className="text-sm text-slate-600">
                    {t('commune.sandboxAskedBy')}: <b>{r.applicant.nameKh}</b> / {r.applicant.nameEn} · {r.serviceName} · <code>{r.applicationId}</code>
                  </div>
                  {r.noticeId ? (
                    <div className="text-sm text-slate-600">
                      {r.child && <>{t(`common.sex_${r.child.gender}`)} · </>}
                      {r.birthDate && (
                        <>
                          <KhDate date={r.birthDate} /> ·{' '}
                        </>
                      )}
                      {r.areaKh} ({r.areaEn}) · {t('commune.sandboxDelivered')}: {r.facilityName} · <code>{r.noticeId}</code>
                    </div>
                  ) : (
                    <div className="text-sm text-amber-800">{t('commune.sandboxNoNotice')}</div>
                  )}
                </div>
                {r.registrationId ? (
                  <Button variant="secondary" onClick={() => onOpen(r.registrationId!)} data-testid="sandbox-open">
                    {t('commune.sandboxOpen')} {r.registrationStatus && <StatusBadge status={r.registrationStatus} />}
                  </Button>
                ) : (
                  <Button
                    icon={<CloudDownload className="size-4" />}
                    disabled={!r.noticeId}
                    loading={imp.isPending && imp.variables === r.applicationId}
                    onClick={() => imp.mutate(r.applicationId)}
                    data-testid="sandbox-import-button"
                  >
                    {t('commune.sandboxImport')}
                  </Button>
                )}
              </div>
            </div>
          ))}
        </>
      )}
      {result && (
        <div className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-950" data-testid="sandbox-result">
          <div className="flex flex-wrap items-center justify-between gap-2 font-bold">
            {result.alreadyImported ? t('commune.sandboxAgain') : t('commune.sandboxImported', { id: result.registrationId.slice(0, 8) })}
            <Button onClick={() => onOpen(result.registrationId)} data-testid="sandbox-open-result">
              {t('commune.sandboxOpen')}
            </Button>
          </div>
          <div>{t('commune.sandboxApplication', { id: result.application.id, status: result.application.status })}</div>
          {result.notes.length > 0 && (
            <div>
              <div className="font-semibold">{t('commune.sandboxNotes')}</div>
              <ul className="ml-5 list-disc">
                {result.notes.map((n) => (
                  <li key={n.code + n.message}>{n.message}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
      {calls.length > 0 && (
        <details className="rounded-lg border border-slate-200 p-2 text-xs" data-testid="sandbox-calls">
          <summary className="cursor-pointer font-semibold">{t('commune.sandboxCalls', { n: calls.length })}</summary>
          <ul className="mt-1 space-y-0.5 font-mono">
            {calls.map((c, i) => (
              <li key={i} className={cx(c.status >= 400 || c.status === 0 ? 'text-red-700' : 'text-slate-700')}>
                {c.status} · {c.source} · GET {c.path} · {c.ms} ms
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

type ClerkMode = 'paper' | 'declaration';
type Tier = 'ON_TIME' | 'LATE';
type WitnessMethod = 'THUMBPRINT' | 'CAMDIGIKEY';
/** Mirrors the server's assumed threshold (validation.ts) to tell the clerk what to collect; the server decides. */
function tierOf(dob: string): Tier | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) return null;
  const now = new Date();
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((today - Date.parse(`${dob}T00:00:00Z`)) / 86_400_000);
  return days <= 30 ? 'ON_TIME' : 'LATE';
}

/** Paper certificate: has the issuing commune found the entry in its register book? Only that commune can record it. */
function PaperVerification({ regId, v, editable, onDone }: { regId: string; v: I['VerificationViewDto']; editable: boolean; onDone: () => void }) {
  const { t, i18n } = useTranslation();
  const [checked, setChecked] = useState(v.check?.checked ?? false);
  const [entryNo, setEntryNo] = useState(v.check?.entryNo ?? '');
  const [note, setNote] = useState(v.check?.note ?? '');
  const name = i18n.language === 'km' ? v.issuingCommune.nameKh : v.issuingCommune.nameEn;
  const otherName = v.createdByCommune ? (i18n.language === 'km' ? v.createdByCommune.nameKh : v.createdByCommune.nameEn) : '';
  const verify = useMutation({
    mutationFn: () =>
      call(
        inst.POST('/moi/registrations/{id}/register-book-check', {
          params: { path: { id: regId } },
          body: { actingCommuneCode: v.issuingCommune.code, checked, ...(entryNo.trim() ? { entryNo: entryNo.trim() } : {}), ...(note.trim() ? { note: note.trim() } : {}) },
        }),
      ),
    onSuccess: onDone,
    onError: (e) => toastError(e),
  });
  const ok = v.status === 'VERIFIED';
  return (
    <div className={cx('mt-2 space-y-2 rounded-md border p-2', ok ? 'border-green-200 bg-green-50 text-green-900' : 'border-amber-300 bg-white')} data-testid="paper-verification">
      <div className="flex flex-wrap items-center gap-2">
        <b>{t('commune.bookCheck')}</b>
        {ok ? <Badge tone="green">{t('commune.verifiedBook')}</Badge> : <Badge tone="amber">{t('commune.needsIssuing')}</Badge>}
        <span>
          {t('commune.issuingCommune')}: <b lang="km">{name}</b>
        </span>
        {v.check?.entryNo && (
          <span>
            {t('commune.bookEntryNo')}: <b className="font-mono">{v.check.entryNo}</b>
          </span>
        )}
      </div>
      {v.reason && <div>{t(`commune.verifyReason_${v.reason}`, { name: otherName })}</div>}
      {!ok && editable && (
        <div className="grid gap-2 sm:grid-cols-[auto_1fr_1fr_auto] sm:items-end">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} data-testid="book-checked" /> {t('commune.bookChecked')}
          </label>
          <Field label={t('commune.bookEntryNo')}>
            <Input value={entryNo} onChange={(e) => setEntryNo(e.target.value)} className="font-mono" data-testid="book-entry" />
          </Field>
          <Field label={t('commune.bookNote')}>
            <Input value={note} onChange={(e) => setNote(e.target.value)} lang="km" />
          </Field>
          <Button variant="secondary" icon={<ShieldCheck className="size-4" />} loading={verify.isPending} onClick={() => verify.mutate()} data-testid="book-verify">
            {t('commune.recordCheck', { name })}
          </Button>
        </div>
      )}
    </div>
  );
}

function ClerkDraftForm({ mode, onCreated, onCancel }: { mode: ClerkMode; onCreated: (regId: string) => void; onCancel: () => void }) {
  const { t } = useTranslation();
  const label = useFieldLabel();
  const [legacyType, setLegacyType] = useState<'BIRTH_CERTIFICATE' | 'BIRTH_CONFIRMATION'>('BIRTH_CERTIFICATE');
  const [paper, setPaper] = useState({ registerBookNo: '', certificateNo: '', registeredAt: '', registrarName: '' });
  const [atIssuing, setAtIssuing] = useState(true);
  const [acting, setActing] = useState<AreaChainValue>(EMPTY_CHAIN);
  const [book, setBook] = useState({ checked: false, entryNo: '', note: '' });
  const [birthSetting, setBirthSetting] = useState<'HOME' | 'HEALTH_FACILITY' | 'OTHER'>('HOME');
  const [witnesses, setWitnesses] = useState<{ nid: string; confirmedBy: WitnessMethod }[]>([
    { nid: '', confirmedBy: 'THUMBPRINT' },
    { nid: '', confirmedBy: 'THUMBPRINT' },
  ]);
  const [chief, setChief] = useState({ name: '', statementDate: '' });
  const [lateReason, setLateReason] = useState('');
  const [bornAt, setBornAt] = useState<AreaChainValue>(EMPTY_CHAIN);
  const [bornAtDetail, setBornAtDetail] = useState('');
  const [subjectIdNumber, setSubjectIdNumber] = useState('');
  const [child, setChild] = useState({ lastNameKh: '', firstNameKh: '', lastNameEn: '', firstNameEn: '', gender: 'F' as 'M' | 'F', dob: '' });
  const [home, setHome] = useState<AreaChainValue>(EMPTY_CHAIN);
  const [mother, setMother] = useState<Parent | null>(blankParent());
  const [father, setFather] = useState<Parent | null>(null);
  const [issues, setIssues] = useState<Issue[]>([]);
  const create = useMutation({
    mutationFn: (body: { paper: I['CreatePaperDraftDto'] } | { declaration: I['CreateDeclarationDto'] }) =>
      'paper' in body
        ? call(inst.POST('/moi/registrations/paper', { body: body.paper }))
        : call(inst.POST('/moi/registrations/declaration', { body: body.declaration })),
    onSuccess: (r) => onCreated(r.registrationId),
    onError: (e) => {
      setIssues(issuesOf(e) ?? []);
      toastError(e, t('commune.notSaved'));
    },
  });
  const forField = (...fs: string[]) => issues.filter((i) => fs.includes(i.field));
  const tier = mode === 'declaration' ? tierOf(child.dob) : null;
  const actingCommuneCode = atIssuing ? home.communeCode : acting.communeCode;
  const ready =
    (mode === 'declaration' || (Object.values(paper).every((v) => v.trim()) && !!actingCommuneCode)) &&
    (tier !== 'LATE' || !!lateReason.trim()) &&
    [child.lastNameKh, child.firstNameKh, child.lastNameEn, child.firstNameEn, child.dob].every((v) => v.trim()) &&
    !!home.villageCode;
  const submit = () => {
    const base = {
      ...child,
      residenceAtBirth: home,
      mother: parentPatch(mother, null) ?? {},
      ...(father ? { father: parentPatch(father, null) ?? {} } : {}),
      ...(subjectIdNumber ? { subjectIdNumber } : {}),
    };
    if (mode === 'paper')
      return create.mutate({
        paper: {
          ...base,
          paper: { ...paper, legacyType },
          actingCommuneCode,
          registerBookCheck: {
            checked: book.checked,
            ...(book.entryNo.trim() ? { entryNo: book.entryNo.trim() } : {}),
            ...(book.note.trim() ? { note: book.note.trim() } : {}),
          },
        },
      });
    const ws = witnesses.filter((w) => w.nid.trim());
    const birthPlace = bornAt.villageCode || bornAtDetail.trim() ? { ...(bornAt.villageCode ? { villageCode: bornAt.villageCode } : {}), ...(bornAtDetail.trim() ? { detail: bornAtDetail.trim() } : {}) } : null;
    create.mutate({
      declaration: {
        ...base,
        birthSetting,
        declaration: {
          ...(ws.length ? { witnesses: ws } : {}),
          ...(chief.name.trim() || chief.statementDate ? { villageChief: chief } : {}),
          ...(lateReason.trim() ? { lateReason: lateReason.trim() } : {}),
          ...(birthPlace ? { birthPlace } : {}),
        },
      },
    });
  };
  const setP = (p: Partial<typeof paper>) => setPaper((v) => ({ ...v, ...p }));
  const setC = (p: Partial<typeof child>) => setChild((v) => ({ ...v, ...p }));
  const setW = (i: number, p: Partial<(typeof witnesses)[number]>) => setWitnesses((ws) => ws.map((w, j) => (j === i ? { ...w, ...p } : w)));
  const shown = (i: Issue) =>
    CHILD_FIELDS.includes(i.field) ||
    i.field.startsWith('paper.') ||
    (i.field.startsWith('declaration.') && i.field !== 'declaration') ||
    i.field.startsWith('mother.') ||
    i.field.startsWith('father.') ||
    i.field === 'subjectIdNumber';
  const Icon = mode === 'paper' ? ScrollText : UserCheck;

  return (
    <div className="space-y-4" data-testid={`${mode}-form`}>
      <div>
        <h3 className="flex items-center gap-2 font-display text-lg font-bold">
          <Icon className="size-5" /> {t(mode === 'paper' ? 'commune.paperTitle' : 'commune.declareTitle')}
        </h3>
        <p className="text-sm text-slate-600">{t(mode === 'paper' ? 'commune.paperHint' : 'commune.declareHint')}</p>
        <p className="text-xs text-slate-500" lang="km">{t('commune.fee')}</p>
      </div>

      {mode === 'declaration' && (
        <div className="space-y-3 rounded-lg border border-sky-200 bg-sky-50 p-3" data-testid="declaration-evidence">
          <Field label={t('commune.birthSetting')}>
            <Select value={birthSetting} onChange={(e) => setBirthSetting(e.target.value as typeof birthSetting)}>
              {(['HOME', 'HEALTH_FACILITY', 'OTHER'] as const).map((k) => (
                <option key={k} value={k}>
                  {t(`commune.setting_${k}`)}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('commune.actualBirthPlace')} issues={forField('declaration.birthPlace')} hint={t('commune.placeIsResidence')}>
              <VillagePicker villageCode={bornAt.villageCode || null} onChange={setBornAt} label={t('commune.actualBirthPlace')} />
            </Field>
            <Field label={t('commune.actualBirthPlaceDetail')}>
              <Input value={bornAtDetail} onChange={(e) => setBornAtDetail(e.target.value)} lang="km" />
            </Field>
          </div>
          <div className="text-sm font-bold text-sky-900">
            {t('commune.evidence')}: {tier ? t(`commune.tier_${tier}`) : t('commune.tierNeedsDob')}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('commune.chiefName')} issues={forField('declaration.villageChief')}>
              <Input value={chief.name} onChange={(e) => setChief((c) => ({ ...c, name: e.target.value }))} lang="km" />
            </Field>
            <Field label={t('commune.chiefDate')}>
              <Input type="date" value={chief.statementDate} onChange={(e) => setChief((c) => ({ ...c, statementDate: e.target.value }))} />
            </Field>
            {witnesses.map((w, i) => (
              <div key={i} className="contents">
                <Field label={t('commune.witness', { n: i + 1 })} issues={forField(`declaration.witnesses.${i}`)}>
                  <Input value={w.nid} onChange={(e) => setW(i, { nid: e.target.value.replace(/\D/g, '').slice(0, 9) })} className="font-mono" />
                </Field>
                <Field label={t('commune.witnessMethod', { n: i + 1 })}>
                  <Select value={w.confirmedBy} onChange={(e) => setW(i, { confirmedBy: e.target.value as WitnessMethod })}>
                    {(['THUMBPRINT', 'CAMDIGIKEY'] as const).map((k) => (
                      <option key={k} value={k}>
                        {t(`commune.method_${k}`)}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
            ))}
            {tier === 'LATE' && (
              <div className="sm:col-span-2">
                <Field label={t('commune.lateReason')} issues={forField('declaration.lateReason')}>
                  <Input value={lateReason} onChange={(e) => setLateReason(e.target.value)} lang="km" data-testid="late-reason" />
                </Field>
              </div>
            )}
          </div>
        </div>
      )}

      {mode === 'paper' && (
        <div className="space-y-3 rounded-lg border border-amber-200 bg-amber-50 p-3">
          <div className="text-sm font-bold text-amber-900">{t('commune.paperEntry')}</div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Field label={t('commune.legacyType')} issues={forField('paper.legacyType')}>
                <Select value={legacyType} onChange={(e) => setLegacyType(e.target.value as typeof legacyType)}>
                  {(['BIRTH_CERTIFICATE', 'BIRTH_CONFIRMATION'] as const).map((k) => (
                    <option key={k} value={k}>
                      {t(`commune.legacy_${k}`)}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <Field label={t('commune.paperBookNo')} issues={forField('paper.registerBookNo')}>
              <Input value={paper.registerBookNo} onChange={(e) => setP({ registerBookNo: e.target.value })} placeholder="03/2019" className="font-mono" />
            </Field>
            <Field label={t('commune.paperCertificateNo')} issues={forField('paper.certificateNo')}>
              <Input value={paper.certificateNo} onChange={(e) => setP({ certificateNo: e.target.value })} placeholder="0157" className="font-mono" />
            </Field>
            <Field label={t('commune.paperRegisteredAt')} issues={forField('paper.registeredAt')}>
              <Input type="date" value={paper.registeredAt} onChange={(e) => setP({ registeredAt: e.target.value })} />
            </Field>
            <Field label={t('commune.paperRegistrar')} issues={forField('paper.registrarName')}>
              <Input value={paper.registrarName} onChange={(e) => setP({ registrarName: e.target.value })} lang="km" />
            </Field>
          </div>
          <div className="space-y-2 rounded-md border border-amber-200 bg-white p-2 text-sm">
            <div className="font-bold">{t('commune.bookCheck')}</div>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={atIssuing} onChange={(e) => setAtIssuing(e.target.checked)} /> {t('commune.atIssuingCommune')}
            </label>
            {!atIssuing && (
              <Field label={t('commune.actingCommune')} hint={t('commune.needsIssuing')}>
                <VillagePicker villageCode={acting.villageCode || null} onChange={setActing} label={t('commune.actingCommune')} />
              </Field>
            )}
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={book.checked} onChange={(e) => setBook((b) => ({ ...b, checked: e.target.checked }))} disabled={!atIssuing} />{' '}
              {t('commune.bookChecked')}
            </label>
            {atIssuing && book.checked && (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={t('commune.bookEntryNo')}>
                  <Input value={book.entryNo} onChange={(e) => setBook((b) => ({ ...b, entryNo: e.target.value }))} placeholder="0157" className="font-mono" />
                </Field>
                <Field label={t('commune.bookNote')}>
                  <Input value={book.note} onChange={(e) => setBook((b) => ({ ...b, note: e.target.value }))} lang="km" />
                </Field>
              </div>
            )}
          </div>
        </div>
      )}

      <h3 className="font-display text-lg font-bold">{t('commune.child')}</h3>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={label('lastNameKh')} issues={forField('lastNameKh')}>
          <Input value={child.lastNameKh} onChange={(e) => setC({ lastNameKh: e.target.value })} lang="km" />
        </Field>
        <Field label={label('firstNameKh')} issues={forField('firstNameKh')}>
          <Input value={child.firstNameKh} onChange={(e) => setC({ firstNameKh: e.target.value })} lang="km" />
        </Field>
        <Field label={label('lastNameEn')} issues={forField('lastNameEn')}>
          <Input value={child.lastNameEn} onChange={(e) => setC({ lastNameEn: e.target.value.toUpperCase() })} />
        </Field>
        <Field label={label('firstNameEn')} issues={forField('firstNameEn')}>
          <Input value={child.firstNameEn} onChange={(e) => setC({ firstNameEn: e.target.value.toUpperCase() })} />
        </Field>
        <Field label={label('gender')} issues={forField('gender')}>
          <Select value={child.gender} onChange={(e) => setC({ gender: e.target.value as 'M' | 'F' })}>
            <option value="M">{t('common.sex_M')}</option>
            <option value="F">{t('common.sex_F')}</option>
          </Select>
        </Field>
        <Field label={label('dob')} issues={forField('dob')}>
          <Input type="date" value={child.dob} onChange={(e) => setC({ dob: e.target.value })} />
        </Field>
        <div className="sm:col-span-2">
          <Field label={label('residenceAtBirth')} issues={forField('residenceAtBirth', 'placeOfBirth')}>
            <VillagePicker villageCode={home.villageCode || null} onChange={setHome} label={label('residenceAtBirth')} />
          </Field>
        </div>
        <div className="sm:col-span-2">
          <Field label={t('commune.subjectId')} issues={forField('subjectIdNumber')} hint={t('commune.subjectIdHint')}>
            <Input value={subjectIdNumber} onChange={(e) => setSubjectIdNumber(e.target.value.replace(/\D/g, '').slice(0, 9))} className="font-mono" data-testid="subject-id" />
          </Field>
        </div>
      </div>

      <h3 className="font-display text-lg font-bold">{t('fields.parents')}</h3>
      <div className="grid gap-4 md:grid-cols-2">
        <ParentColumn role="father" value={father} onChange={setFather} issues={issues} editable />
        <ParentColumn role="mother" value={mother} onChange={setMother} issues={issues} editable />
      </div>

      {issues
        .filter((i) => !shown(i))
        .map((i) => (
          <IssueLine key={i.code} issue={i} />
        ))}

      <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
        <Button icon={<Save className="size-4" />} loading={create.isPending} disabled={!ready} onClick={submit}>
          {t('commune.createDraft')}
        </Button>
        <Button variant="secondary" onClick={onCancel}>
          {t('common.cancel')}
        </Button>
      </div>
    </div>
  );
}

// ── Records ─────────────────────────────────────────────────────────────────
function useRecordSearch(q: string) {
  const interval = useLiveInterval();
  return useQuery({
    queryKey: ['live', 'moi-records', q],
    queryFn: () => call(inst.GET('/moi/clerk/records', { params: { query: q ? { q } : {} } })),
    refetchInterval: interval,
  });
}

function RecordsTab({ onCorrect }: { onCorrect: (id: string) => void }) {
  const { t } = useTranslation();
  const { date } = usePrefs();
  const [q, setQ] = useState('');
  const recs = useRecordSearch(q);
  return (
    <Card title={t('commune.records')}>
      <div className="relative mb-3">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('commune.searchPlaceholder')} className="pl-9" />
      </div>
      {recs.isLoading ? (
        <Spinner />
      ) : !recs.data?.length ? (
        <Empty />
      ) : (
        <ul className="divide-y divide-slate-100">
          {recs.data.map((r) => (
            <li key={r.kidc} className="flex flex-wrap items-center gap-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="font-semibold">
                  {fullNameKh(r)} <span className="text-slate-500">· {fullNameEn(r)}</span>
                </div>
                <div className="font-mono text-xs text-slate-500">
                  {r.kidc} · {date(r.dob)} · v{r.version}
                </div>
              </div>
              <StatusBadge status={r.status} />
              <Link to={`/commune/certificate/${r.kidc}`} className="inline-flex items-center gap-1 text-sm font-semibold text-accent">
                <FileText className="size-4" /> {t('commune.printCertificate')}
              </Link>
              <Button variant="secondary" icon={<PenLine className="size-4" />} onClick={() => onCorrect(r.kidc)}>
                {t('commune.correct')}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

// ── Corrections ─────────────────────────────────────────────────────────────
type CorrectionResult = I['CorrectionResultDto'];
interface PendingCorrection {
  rootRecordId: string;
  type: CorrectionType;
  changes: Record<string, string>;
  /** A change a court ordered: its decision number. */
  courtDecisionNo?: string;
  resolve: (v: unknown) => void;
  reject: (e: unknown) => void;
}

/** Values in the diff: names of a parent rather than raw JSON; places as one line. */
function showValue(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v !== 'object') return String(v);
  const o = v as Record<string, unknown>;
  if ('lastNameKh' in o) return `${fullNameKh(o as never)} · ${fullNameEn(o as never)}${o.idNumber ? ` (${String(o.idNumber)})` : ''}`;
  if ('province' in o) return placeText(o as never, true);
  return JSON.stringify(v);
}

function DiffTable({ result }: { result: CorrectionResult }) {
  const { t } = useTranslation();
  const label = useFieldLabel();
  const show = showValue;
  const internal = Object.entries(result.internalChanges as Record<string, [unknown, unknown]>).filter(
    ([k]) =>
      !result.changedFields.includes(k) &&
      k !== 'lunarDob' &&
      !(k === 'placeOfBirthCode' && result.changedFields.includes('placeOfBirth')) &&
      !(['provinceCode', 'districtCode', 'communeCode', 'residenceVillageCode'].includes(k) && result.changedFields.includes('residenceAtBirth')) &&
      !(['motherIdNumber', 'fatherIdNumber'].includes(k) && (result.changedFields.includes('mother') || result.changedFields.includes('father'))),
  );
  return (
    <table className="w-full text-left text-sm">
      <thead>
        <tr className="border-b text-slate-500">
          <th className="py-1">{t('fields.status')}</th>
          <th className="py-1">{t('commune.before')}</th>
          <th className="py-1">{t('commune.after')}</th>
        </tr>
      </thead>
      <tbody>
        {result.changedFields.map((f) => (
          <tr key={f} className="border-b border-slate-100 align-top">
            <td className="py-2 font-semibold">{label(f)}</td>
            <td className="py-2 text-red-700 line-through">{show(result.before[f])}</td>
            <td className="py-2 font-semibold text-emerald-700">{show(result.after[f])}</td>
          </tr>
        ))}
        {internal.map(([k, [a, b]]) => (
          <tr key={k} className="border-b border-slate-100 align-top">
            <td className="py-2">
              {label(k)} <span className="text-xs text-slate-400">({t('commune.internalOnly')})</span>
            </td>
            <td className="py-2 text-red-700 line-through">{show(a)}</td>
            <td className="py-2 text-emerald-700">{show(b)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Flow 5: corrections the families asked for in the citizen portal. The clerk always decides; the family is told. */
type PortalRequest = I['ClerkCorrectionRequestDto'];
const REQUEST_TONE: Record<string, 'blue' | 'amber'> = { PENDING: 'blue', DOCUMENTS_REQUESTED: 'amber' };

function PortalRequestItem({ r, clerk, onApplied }: { r: PortalRequest; clerk: string; onApplied: (result: CorrectionResult, kidc: string) => void }) {
  const { t } = useTranslation();
  const { time } = usePrefs();
  const label = useFieldLabel();
  const qc = useQueryClient();
  const [note, setNote] = useState('');
  const refresh = () => void qc.invalidateQueries({ queryKey: ['live', 'moi-correction-requests'] });
  const approve = useMutation({
    mutationFn: () => call(inst.POST('/moi/clerk/correction-requests/{id}/approve', { params: { path: { id: r.id } }, body: { clerk } })),
    onSuccess: (res) => {
      toast.success(t('commune.applied', { v: res.result.version }));
      onApplied(res.result, r.rootRecordId);
      refresh();
    },
    onError: (e) => toastError(e),
  });
  const decide = useMutation({
    mutationFn: (kind: 'ask-documents' | 'refuse') =>
      kind === 'refuse'
        ? call(inst.POST('/moi/clerk/correction-requests/{id}/refuse', { params: { path: { id: r.id } }, body: { clerk, note: note.trim() } }))
        : call(inst.POST('/moi/clerk/correction-requests/{id}/ask-documents', { params: { path: { id: r.id } }, body: { clerk, note: note.trim() || t('commune.portalRequestDocsDefault') } })),
    onSuccess: (_res, kind) => {
      toast.success(t(kind === 'refuse' ? 'commune.portalRequestRefused' : 'commune.portalRequestDocsAsked'));
      setNote('');
      refresh();
    },
    onError: (e) => toastError(e),
  });
  const show = (f: string, v: unknown) => (f === 'dob' && typeof v === 'string' ? v : showValue(v));
  return (
    <li className="space-y-2 rounded-lg border border-slate-200 p-3" data-testid="portal-correction-request" data-kidc={r.rootRecordId} data-status={r.status}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-bold">
            <span lang="km">{fullNameKh(r.person)}</span> · {fullNameEn(r.person)}
          </div>
          <Kidc id={r.rootRecordId} className="text-xs" />
        </div>
        <Badge tone={REQUEST_TONE[r.status] ?? 'slate'}>{t(`commune.portalRequestStatus_${r.status}`)}</Badge>
      </div>
      <div className="text-sm font-semibold">{t(`corrections.${r.correctionType}`)}</div>
      <table className="w-full text-left text-sm">
        <tbody>
          {r.changedFields.map((f) => (
            <tr key={f} className="border-b border-slate-100 align-top">
              <td className="py-1 font-semibold">{label(f)}</td>
              <td className="py-1 text-red-700 line-through">{show(f, r.before[f])}</td>
              <td className="py-1 font-semibold text-emerald-700">{show(f, r.after[f])}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-sm">
        <span className="text-slate-500">{t('commune.portalRequestReason')}:</span> “{r.reason}”
      </p>
      <p className="text-xs text-slate-600">
        {t('commune.portalRequestBy', { name: r.requester.nameKh ?? r.requester.nid, role: t(`commune.portalRequestRole_${r.requester.role}`) })} · <span className="font-mono">ID {r.requester.nid}</span> ·{' '}
        {t('commune.portalRequestVerified')} · {time(r.createdAt)}
      </p>
      {r.currentVersion !== r.baseVersion && <Notice tone="warning" title={t('commune.portalRequestChanged', { from: r.baseVersion, to: r.currentVersion })} />}
      {r.status === 'DOCUMENTS_REQUESTED' && r.clerkNote && <p className="rounded bg-amber-50 p-2 text-xs text-amber-900">{t('commune.portalRequestAsked', { note: r.clerkNote })}</p>}
      <Field label={t('commune.portalRequestNote')} hint={t('commune.portalRequestNoteHint')}>
        <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('commune.portalRequestDocsDefault')} maxLength={300} />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button icon={<CheckCircle2 className="size-4" />} loading={approve.isPending} onClick={() => approve.mutate()} data-testid="portal-correction-approve">
          {t('commune.portalRequestApprove')}
        </Button>
        <Button variant="secondary" icon={<ScrollText className="size-4" />} loading={decide.isPending && decide.variables === 'ask-documents'} onClick={() => decide.mutate('ask-documents')} data-testid="portal-correction-documents">
          {t('commune.portalRequestDocs')}
        </Button>
        <Button variant="secondary" loading={decide.isPending && decide.variables === 'refuse'} disabled={!note.trim()} onClick={() => decide.mutate('refuse')} data-testid="portal-correction-refuse">
          {t('commune.portalRequestRefuse')}
        </Button>
      </div>
    </li>
  );
}

function PortalCorrectionRequests({ clerk, onApplied }: { clerk: string; onApplied: (result: CorrectionResult, kidc: string) => void }) {
  const { t } = useTranslation();
  const interval = useLiveInterval();
  // Local to MoI (not CamDX traffic), so it may refresh with the exchange feed.
  const q = useQuery({ queryKey: ['live', 'moi-correction-requests'], queryFn: () => call(inst.GET('/moi/clerk/correction-requests', { params: { query: {} } })), refetchInterval: interval });
  const qc = useQueryClient();
  // Presenter remote: the clerk applies the family's request for this record.
  useRemoteCommand<{ rootRecordId: string }>('commune.correctionApprove', async (p) => {
    const list = (await q.refetch()).data?.requests ?? [];
    const r = list.find((x) => x.rootRecordId === p.rootRecordId);
    if (!r) throw new Error('No correction request from the portal for this record');
    spotlight(`[data-testid="portal-correction-request"][data-kidc="${p.rootRecordId}"]`);
    await new Promise((res) => setTimeout(res, 1500)); // let the audience read the request
    const res = await call(inst.POST('/moi/clerk/correction-requests/{id}/approve', { params: { path: { id: r.id } }, body: { clerk } }));
    onApplied(res.result, r.rootRecordId);
    void qc.invalidateQueries({ queryKey: ['live', 'moi-correction-requests'] });
    return res.result;
  });
  const items = q.data?.requests ?? [];
  return (
    <Card title={`${t('commune.portalRequests')}${items.length ? ` (${items.length})` : ''}`} className={items.length ? 'border-accent/40 ring-1 ring-accent/10' : undefined}>
      <p className="mb-3 text-sm text-slate-600">{t('commune.portalRequestsHint')}</p>
      {q.isLoading ? (
        <Spinner />
      ) : !items.length ? (
        <Empty>{t('commune.portalRequestsNone')}</Empty>
      ) : (
        <ul className="space-y-3" data-testid="portal-correction-requests">
          {items.map((r) => (
            <PortalRequestItem key={r.id} r={r} clerk={clerk} onApplied={onApplied} />
          ))}
        </ul>
      )}
    </Card>
  );
}

function CorrectionsTab({ initialRecord, pending, onPendingDone }: { initialRecord: string | null; pending: PendingCorrection | null; onPendingDone: () => void }) {
  const { t } = useTranslation();
  const { date, time } = usePrefs();
  const recs = useRecordSearch('');
  const [recordId, setRecordId] = useState<string>(initialRecord ?? '');
  const [type, setType] = useState<CorrectionType>('NAME_LATIN_SPELLING');
  const [changes, setChanges] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const [clerk, setClerk] = useState('CLERK-01');
  const [courtNo, setCourtNo] = useState('');
  const [outcome, setOutcome] = useState<{ kind: 'preview' | 'applied'; result: CorrectionResult } | { kind: 'error'; error: ApiError } | null>(null);
  // Presenter: bring the result (diff, or the court-order refusal) into view.
  useEffect(() => {
    if (outcome) spotlightWhenReady('[data-testid="correction-outcome"] > :first-child', 2000);
  }, [outcome]);

  useEffect(() => {
    if (initialRecord) setRecordId(initialRecord);
  }, [initialRecord]);
  useEffect(() => {
    if (!recordId && recs.data?.[0]) setRecordId(recs.data[0].kidc);
  }, [recs.data, recordId]);

  const record = useQuery({
    queryKey: ['live', 'moi-record', recordId],
    queryFn: () => call(inst.GET('/moi/clerk/records/{rootRecordId}', { params: { path: { rootRecordId: recordId } } })),
    enabled: !!recordId,
  });
  const history = useQuery({
    queryKey: ['live', 'moi-history', recordId],
    queryFn: () => call(inst.GET('/moi/records/{rootRecordId}/corrections', { params: { path: { rootRecordId: recordId } } })),
    enabled: !!recordId,
  });

  type Args = { id: string; ty: string; ch: Record<string, string>; court?: string };
  const body = (a: Args) => ({
    type: a.ty,
    changes: a.ch,
    reason: reason || 'Clerical error on the certificate',
    requestedBy: clerk,
    ...(a.court?.trim() ? { courtDecisionNo: a.court.trim() } : {}),
  });
  const preview = useMutation({
    mutationFn: (a: Args) => call(inst.POST('/moi/records/{rootRecordId}/corrections/preview', { params: { path: { rootRecordId: a.id } }, body: body(a) })),
    onSuccess: (result) => setOutcome({ kind: 'preview', result }),
    onError: (e) => {
      if (isApiError(e)) setOutcome({ kind: 'error', error: e });
      toastError(e);
    },
  });
  const submit = useMutation({
    mutationFn: (a: Args) => call(inst.POST('/moi/records/{rootRecordId}/corrections', { params: { path: { rootRecordId: a.id } }, body: body(a) })),
    onSuccess: (result) => {
      setOutcome({ kind: 'applied', result });
      toast.success(t('commune.applied', { v: result.version }));
      void record.refetch();
      void history.refetch();
    },
    onError: (e) => {
      if (isApiError(e)) setOutcome({ kind: 'error', error: e });
      toastError(e);
    },
  });

  // Presenter remote: fill the form, preview the diff, then submit.
  useEffect(() => {
    if (!pending) return;
    const p = pending;
    onPendingDone();
    setRecordId(p.rootRecordId);
    setType(p.type);
    setChanges(p.changes);
    setCourtNo(p.courtDecisionNo ?? '');
    setReason(p.courtDecisionNo ? 'Court decision' : 'Clerical error on the original certificate');
    (async () => {
      const args = { id: p.rootRecordId, ty: p.type, ch: p.changes, court: p.courtDecisionNo };
      try {
        await preview.mutateAsync(args);
      } catch (e) {
        if (errorCode(e) === 'COURT_ORDER_REQUIRED') {
          // Submitting is what makes the refusal visible on CamDX — do it so the exchange shows it too.
          await submit.mutateAsync(args).catch(() => undefined);
        }
        throw e;
      }
      await new Promise((r) => setTimeout(r, 1500)); // let the audience read the diff
      return submit.mutateAsync(args);
    })().then(p.resolve, p.reject);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending]);

  const cur = record.data?.internal;
  const label = useFieldLabel();
  /** Current value of a correction input (parent ID numbers live inside mother / father). */
  const before = (k: string): string | null | undefined => {
    if (!cur) return undefined;
    if (k === 'motherIdNumber') return cur.mother?.idNumber ?? null;
    if (k === 'fatherIdNumber') return cur.father?.idNumber ?? null;
    return k in cur ? String((cur as Record<string, unknown>)[k] ?? '') || null : undefined;
  };
  const inputs = CORRECTION_INPUTS[type];
  /** The address is one village picker that fills province, district, commune and village. */
  const shownInputs = type === 'REGISTRATION_ADDRESS' ? ['residenceVillageCode'] : inputs;
  const input = (k: string) => {
    const v = changes[k] ?? '';
    const on = (val: string) => setChanges((c) => ({ ...c, [k]: val }));
    if (k === 'gender')
      return (
        <Select value={v} onChange={(e) => on(e.target.value)}>
          <option value="">—</option>
          <option value="M">{t('common.sex_M')}</option>
          <option value="F">{t('common.sex_F')}</option>
        </Select>
      );
    if (k === 'dob') return <Input type="date" value={v} onChange={(e) => on(e.target.value)} />;
    if (k === 'placeOfBirthCode') return <VillagePicker villageCode={v} onChange={(c) => on(c.villageCode)} label={label(k)} />;
    if (k === 'residenceVillageCode')
      return (
        <VillagePicker
          villageCode={v}
          onChange={(c) => setChanges((x) => ({ ...x, provinceCode: c.provinceCode, districtCode: c.districtCode, communeCode: c.communeCode, residenceVillageCode: c.villageCode }))}
          label={label('residenceAtBirth')}
        />
      );
    return (
      <Input
        value={v}
        onChange={(e) => on(k.endsWith('En') ? e.target.value.toUpperCase() : e.target.value)}
        className={k.endsWith('IdNumber') || k === 'duplicateOf' ? 'font-mono' : ''}
        lang={k.endsWith('Kh') || k.endsWith('Village') ? 'km' : undefined}
      />
    );
  };
  const args: Args = { id: recordId, ty: type, ch: Object.fromEntries(Object.entries(changes).filter(([k, v]) => inputs.includes(k) && v)), court: courtNo };
  const courtRefused = outcome?.kind === 'error' && outcome.error.code === 'COURT_ORDER_REQUIRED';
  /** The court-order refusal of a name fix → a change of name by court decision, Khmer and Latin together. */
  const toCourtNameChange = () => {
    const f = record.data?.record;
    setType('NAME_CHANGE');
    setChanges({
      lastNameKh: f?.lastNameKh ?? '',
      firstNameKh: f?.firstNameKh ?? '',
      lastNameEn: f?.lastNameEn ?? '',
      firstNameEn: f?.firstNameEn ?? '',
      ...Object.fromEntries(Object.entries(changes).filter(([k]) => CORRECTION_INPUTS.NAME_CHANGE.includes(k))),
    });
    setOutcome(null);
    setTimeout(() => document.querySelector<HTMLInputElement>('[data-testid="court-decision-no"]')?.focus(), 50);
  };

  return (
    <div className="space-y-4">
    <PortalCorrectionRequests
      clerk={clerk}
      onApplied={(result, kidc) => {
        setRecordId(kidc);
        setOutcome({ kind: 'applied', result });
        void record.refetch();
        void history.refetch();
      }}
    />
    <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
      <Card title={t('commune.corrections')}>
        <div className="grid gap-4">
          <Field label={t('commune.pickRecord')}>
            <Select
              value={recordId}
              onChange={(e) => {
                setRecordId(e.target.value);
                setOutcome(null);
              }}
            >
              {recs.data?.map((r) => (
                <option key={r.kidc} value={r.kidc}>
                  {fullNameEn(r)} — {r.kidc}
                </option>
              ))}
            </Select>
          </Field>
          {record.data && (
            <div className="rounded-lg bg-slate-50 p-3 text-sm">
              <b>{fullNameKh(record.data.record)}</b> · {fullNameEn(record.data.record)} · {t(`common.sex_${record.data.record.gender}`)} · {date(record.data.record.dob)} · v
              {record.data.version}
            </div>
          )}
          <Field label={t('commune.pickType')}>
            <Select
              value={type}
              onChange={(e) => {
                setType(e.target.value as CorrectionType);
                setChanges({});
                setCourtNo('');
                setOutcome(null);
              }}
            >
              {CORRECTION_TYPES.map((c) => (
                <option key={c} value={c}>
                  {t(`corrections.${c}`)}
                </option>
              ))}
            </Select>
          </Field>
          {shownInputs.map((k) => (
            <Field key={k} label={label(k === 'residenceVillageCode' ? 'residenceAtBirth' : k)} hint={before(k) !== undefined ? `${t('commune.before')}: ${before(k) ?? '—'}` : undefined}>
              {input(k)}
            </Field>
          ))}
          {(type === 'NAME_CHANGE' || courtRefused || courtNo) && (
            <Field label={t('commune.courtDecisionNo')} hint={t('commune.courtDecisionHint')}>
              <Input value={courtNo} onChange={(e) => setCourtNo(e.target.value)} lang="km" data-testid="court-decision-no" />
            </Field>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('commune.reason')}>
              <Input value={reason} onChange={(e) => setReason(e.target.value)} />
            </Field>
            <Field label={t('commune.clerk')}>
              <Input value={clerk} onChange={(e) => setClerk(e.target.value)} />
            </Field>
          </div>
          <div className="flex gap-2">
            <Button variant="secondary" loading={preview.isPending} disabled={!recordId} onClick={() => preview.mutate(args)}>
              {t('common.preview')}
            </Button>
            <Button loading={submit.isPending} disabled={!recordId} onClick={() => submit.mutate(args)}>
              {t('common.submit')}
            </Button>
          </div>
        </div>
      </Card>

      <div className="space-y-4" data-testid="correction-outcome">
        {outcome?.kind === 'error' && outcome.error.code === 'COURT_ORDER_REQUIRED' && (
          <div className="rounded-xl border-4 border-red-500 bg-red-50 p-5 text-red-900" role="alert" data-testid="court-order">
            <div className="flex items-center gap-3">
              <Gavel className="size-10 shrink-0 text-red-600" />
              <div>
                <div className="font-display text-2xl font-bold">{t('commune.courtOrder')}</div>
                <code className="text-sm">COURT_ORDER_REQUIRED</code>
              </div>
            </div>
            <p className="mt-3">{t('commune.courtOrderHint')}</p>
            <p className="mt-2 text-sm text-red-800">{outcome.error.message}</p>
            <p className="mt-3 text-sm font-semibold">{t('commune.courtOrderHasDecision')}</p>
            {(type === 'NAME_LATIN_SPELLING' || type === 'NAME_KH_SPELLING') && (
              <Button variant="secondary" className="mt-2" icon={<Gavel className="size-4" />} onClick={toCourtNameChange} data-testid="use-court-decision">
                {t('commune.useCourtDecision')}
              </Button>
            )}
          </div>
        )}
        {outcome?.kind === 'error' && outcome.error.code !== 'COURT_ORDER_REQUIRED' && <Notice tone="error" title={explain(outcome.error)}>{outcome.error.message}</Notice>}
        {(outcome?.kind === 'preview' || outcome?.kind === 'applied') && (
          <Card title={outcome.kind === 'preview' ? t('commune.previewOk') : t('commune.applied', { v: outcome.result.version })}>
            {outcome.result.legalBasis === 'COURT_DECISION' && (
              <div className="mb-3 flex items-center gap-2 rounded-lg bg-indigo-50 p-2 text-sm font-semibold text-indigo-900" data-testid="court-applied">
                <Gavel className="size-4 shrink-0" /> {t('commune.byCourt', { no: outcome.result.courtDecisionNo })}
              </div>
            )}
            <DiffTable result={outcome.result} />
            {outcome.kind === 'applied' && (
              <Notice tone="success" title={t('commune.pushedTo')}>
                {outcome.result.eventId && <span className="font-mono text-xs">event {outcome.result.eventId.slice(0, 8)}</span>}
              </Notice>
            )}
          </Card>
        )}
        <Card title={t('commune.history')}>
          {!history.data?.revisions.length ? (
            <Empty />
          ) : (
            <ul className="space-y-2 text-sm">
              {history.data.revisions.map((rv) => (
                <li key={rv.id} className="rounded-lg bg-slate-50 p-2">
                  <div className="flex justify-between">
                    <b>
                      v{rv.version} · {t(`corrections.${rv.correctionType}`)}
                    </b>
                    <span className="text-slate-500">{time(rv.createdAt)}</span>
                  </div>
                  <div className="text-slate-600">{rv.changedFields.map(label).join(', ') || '—'}</div>
                  {rv.courtDecisionNo && (
                    <div className="mt-0.5 flex items-center gap-1 text-xs font-semibold text-indigo-800">
                      <Gavel className="size-3.5" /> {t('commune.byCourt', { no: rv.courtDecisionNo })}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
    </div>
  );
}

// ── Page ────────────────────────────────────────────────────────────────────
export default function Commune() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') ?? 'inbox') as 'inbox' | 'records' | 'corrections';
  const regId = params.get('reg');
  const newParam = params.get('new');
  const clerkMode: ClerkMode | null = newParam === 'paper' || newParam === 'declaration' ? newParam : null;
  const sandboxMode = newParam === 'sandbox' && FEATURES.camdxSandbox;
  const officeMode = newParam === 'office';
  const recordParam = params.get('record');
  const [pendingEdit, setPendingEdit] = useState<PendingEdit | null>(null);
  const [pendingCorrection, setPendingCorrection] = useState<PendingCorrection | null>(null);
  const [pendingOffice, setPendingOffice] = useState<PendingOffice | null>(null);

  const go = (p: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(p)) {
      if (v === null) next.delete(k);
      else next.set(k, v);
    }
    setParams(next, { replace: true });
  };

  useRemoteCommand<{ regId: string; patch: Patch }>('commune.editAndSave', ({ regId: id, patch }) => {
    go({ tab: 'inbox', reg: id });
    return new Promise((resolve, reject) => setPendingEdit({ regId: id, patch, resolve, reject }));
  });
  const qcPage = useQueryClient();
  useRemoteCommand<{ noticeRef: string }>('commune.remind', async ({ noticeRef }) => {
    go({ tab: 'inbox' });
    window.setTimeout(() => spotlight(`[data-signal="${noticeRef}"]`), 50);
    const r = await call(inst.POST('/moi/birth-signals/{ref}/remind', { params: { path: { ref: noticeRef } } }));
    void qcPage.invalidateQueries({ queryKey: ['live', 'moi-signals'] });
    return r;
  });
  useRemoteCommand<Omit<PendingOffice, 'resolve' | 'reject'>>('commune.office', (p) => {
    go({ tab: 'inbox', reg: null, new: 'office' });
    return new Promise((resolve, reject) => setPendingOffice({ ...p, resolve, reject }));
  });
  useRemoteCommand<{ regId: string }>('commune.open', async ({ regId: id }) => go({ tab: 'inbox', reg: id }));
  useRemoteCommand<{ rootRecordId: string; type: CorrectionType; changes: Record<string, string>; courtDecisionNo?: string }>('commune.correct', (p) => {
    go({ tab: 'corrections', record: p.rootRecordId });
    return new Promise((resolve, reject) => setPendingCorrection({ ...p, resolve, reject }));
  });

  // Notices arriving while this screen is open: toast + pulse the inbox tab.
  const interval = useLiveInterval();
  const inbox = useQuery({ queryKey: ['live', 'moi-inbox'], queryFn: () => call(inst.GET('/moi/registrations')), refetchInterval: interval });
  const knownIds = useRef<Set<string> | null>(null);
  const [pulse, setPulse] = useState(0);
  useEffect(() => {
    if (!inbox.data) return;
    const ids = new Set(inbox.data.map((r) => r.registrationId));
    if (knownIds.current) {
      const fresh = inbox.data.filter((r) => !knownIds.current!.has(r.registrationId));
      if (fresh.length) {
        const r = fresh[0]!;
        toast.info(t('commune.newNotice', { name: `${fullNameKh(r.fields)} · ${fullNameEn(r.fields)}` }));
        setPulse((p) => p + 1);
      }
    }
    knownIds.current = ids;
  }, [inbox.data, t]);
  const waiting = tab === 'inbox' && !regId && !clerkMode && !sandboxMode && !officeMode && inbox.data?.length === 0;
  const clerkButtons = (
    <div className="flex flex-wrap gap-2">
      <Button variant="secondary" icon={<Fingerprint className="size-4" />} onClick={() => go({ reg: null, new: 'office' })} data-testid="office-open">
        {t('commune.officeButton')}
      </Button>
      <Button variant="secondary" icon={<UserCheck className="size-4" />} onClick={() => go({ reg: null, new: 'declaration' })} data-testid="declaration-open">
        {t('commune.declareButton')}
      </Button>
      <Button variant="secondary" icon={<ScrollText className="size-4" />} onClick={() => go({ reg: null, new: 'paper' })} data-testid="paper-open">
        {t('commune.paperButton')}
      </Button>
      {FEATURES.camdxSandbox && (
        <Button variant="secondary" icon={<CloudDownload className="size-4" />} onClick={() => go({ reg: null, new: 'sandbox' })} data-testid="sandbox-open-panel">
          {t('commune.sandboxButton')}
        </Button>
      )}
    </div>
  );

  const tabs = useMemo(
    () => [
      { key: 'inbox', icon: Inbox, label: t('commune.inbox') },
      { key: 'records', icon: CheckCircle2, label: t('commune.records') },
      { key: 'corrections', icon: PenLine, label: t('commune.corrections') },
    ],
    [t],
  );

  return (
    <Shell inst="commune" wide>
      <nav className="mb-4 flex gap-1 rounded-xl bg-white p-1 shadow-sm">
        {tabs.map(({ key, icon: Icon, label }) => (
          <button
            key={key === 'inbox' ? `inbox-${pulse}` : key}
            onClick={() => go({ tab: key })}
            data-testid={`tab-${key}`}
            className={cx(
              'flex flex-1 items-center justify-center gap-2 rounded-lg px-3 py-2 font-semibold',
              tab === key ? 'bg-accent text-accent-ink' : 'text-slate-600 hover:bg-slate-100',
              key === 'inbox' && pulse > 0 && 'rr-pulse',
            )}
          >
            <Icon className="size-4" /> {label}
          </button>
        ))}
      </nav>
      {waiting && (
        <Card>
          <div className="flex items-center justify-center gap-3 py-10 text-lg text-slate-600" data-testid="waiting-notice" role="status">
            <span className="rr-breathe inline-block size-3 rounded-full bg-accent" aria-hidden />
            {t('commune.waitingNotice')}
          </div>
          <div className="flex justify-center pb-4">{clerkButtons}</div>
          <UnclaimedNotices />
        </Card>
      )}
      {tab === 'inbox' && !waiting && (
        <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
          <Card title={t('commune.inbox')}>
            <div className="mb-3">{clerkButtons}</div>
            <InboxList selected={regId} onSelect={(id) => go({ reg: id, new: null })} />
            <UnclaimedNotices />
          </Card>
          <Card>
            {officeMode ? (
              <OfficeRequestForm onDone={(id) => go({ new: null, reg: id })} onCancel={() => go({ new: null })} pending={pendingOffice} onPendingDone={() => setPendingOffice(null)} />
            ) : sandboxMode ? (
              <SandboxImport onOpen={(id) => go({ new: null, reg: id })} onCancel={() => go({ new: null })} />
            ) : clerkMode ? (
              <ClerkDraftForm key={clerkMode} mode={clerkMode} onCreated={(id) => go({ new: null, reg: id })} onCancel={() => go({ new: null })} />
            ) : regId ? (
              <RegistrationEditor key={regId} id={regId} pending={pendingEdit} onPendingDone={() => setPendingEdit(null)} />
            ) : (
              <Empty>{t('commune.selectDraft')}</Empty>
            )}
          </Card>
        </div>
      )}
      {tab === 'records' && <RecordsTab onCorrect={(id) => go({ tab: 'corrections', record: id })} />}
      {tab === 'corrections' && <CorrectionsTab initialRecord={recordParam} pending={pendingCorrection} onPendingDone={() => setPendingCorrection(null)} />}
    </Shell>
  );
}
