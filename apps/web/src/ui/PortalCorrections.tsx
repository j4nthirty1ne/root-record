import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, FileText, Gavel, PenLine, Search, Send } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { call, inst, isApiError, type I } from '../api/client';
import { explain, toastError } from '../lib/errors';
import { placeText, useFieldLabel } from '../lib/fields';
import { portalHeader } from '../lib/portal';
import { usePrefs } from '../lib/prefs';
import { useRemoteCommand } from '../lib/remote';
import { spotlight, spotlightWhenReady } from '../lib/spotlight';
import { useExchange, useLiveInterval } from '../realtime/ExchangeProvider';
import { VillagePicker } from './AreaPicker';
import { Badge, Button, Field, Input, Notice, Select, Spinner, cx } from './ui';
import { Kidc } from './widgets';

/**
 * Flow 5: a correction requested in the portal. Whoever decides for the person (a parent for a child, the person
 * themself from 15 with an account) picks what is wrong, types the right value and why, checks it (old → new, with the
 * commune's own rules) and sends it to the commune. A clerk always decides: applies it, asks them to bring documents to
 * the office, or refuses it; the family is told. The portal keeps nothing: MoI keeps the request.
 */
const H = portalHeader;
type Data = I['PortalCorrectionsDto'];
type Person = I['PortalCorrectionPersonDto'];
type Preview = I['PortalCorrectionPreviewDto'];
type Request = I['PortalCorrectionRequestDto'];
type Args = I['PortalCorrectionInDto'];
type CorrectionKind = Args['type'];

/** Asked for, answered by the commune (notifyCitizen), or applied (record.corrected): the view may have changed. */
const CORRECTION_CHANGES = /requestCorrection|notifyCitizen|record\.corrected/;
const STATUS_TONE: Record<string, 'blue' | 'green' | 'red' | 'amber'> = { PENDING: 'blue', DOCUMENTS_REQUESTED: 'amber', APPLIED: 'green', REFUSED: 'red' };
/** The record fields each kind of fix lets the family type (the clerk's form has the same ones). */
const INPUTS: Record<string, string[]> = {
  NAME_KH_SPELLING: ['lastNameKh', 'firstNameKh'],
  NAME_LATIN_SPELLING: ['lastNameEn', 'firstNameEn'],
  DATE_OF_BIRTH: ['dob'],
  PLACE_OF_BIRTH: ['placeOfBirthCode'],
};

const nameKh = (p: Person) => `${p.current.lastNameKh} ${p.current.firstNameKh}`;
const nameEn = (p: Person) => `${p.current.lastNameEn} ${p.current.firstNameEn}`;

/** A value in the old → new table: a place as one line, a date as a date. */
function useShow() {
  const { date } = usePrefs();
  return (field: string, v: unknown): string => {
    if (v === null || v === undefined || v === '') return '—';
    if (typeof v === 'object' && v && 'province' in v) return placeText(v as never, true);
    if (field === 'dob' && typeof v === 'string') return date(v);
    return String(v);
  };
}

function OldNew({ fields, before, after }: { fields: string[]; before: Record<string, unknown>; after: Record<string, unknown> }) {
  const label = useFieldLabel();
  const show = useShow();
  return (
    <dl className="space-y-1 text-sm">
      {fields.map((f) => (
        <div key={f} className="flex flex-wrap items-baseline gap-x-2">
          <dt className="w-32 shrink-0 text-xs font-semibold text-slate-500">{label(f)}</dt>
          <dd className="text-red-700 line-through" lang="km">
            {show(f, before[f])}
          </dd>
          <dd aria-hidden>→</dd>
          <dd className="font-semibold text-emerald-700" lang="km">
            {show(f, after[f])}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function RequestForm({
  person,
  types,
  token,
  userId,
  preset,
  onRemote,
  onClose,
}: {
  person: Person;
  types: string[];
  token: string;
  userId: string;
  /** Presenter remote: what to fill in, check and send. */
  preset: Args | null;
  onRemote: (ok: boolean, value: unknown) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const label = useFieldLabel();
  const qc = useQueryClient();
  const [type, setType] = useState<CorrectionKind>(preset?.type ?? (types[0] as CorrectionKind | undefined) ?? 'NAME_LATIN_SPELLING');
  const current = person.current as unknown as Record<string, string>;
  const startValues = (ty: string) => Object.fromEntries((INPUTS[ty] ?? []).map((k) => [k, current[k] ?? '']));
  const [values, setValues] = useState<Record<string, string>>(() => ({ ...startValues(type), ...(preset?.changes ?? {}) }));
  const [reason, setReason] = useState(preset?.reason ?? '');
  const [checked, setChecked] = useState<Preview | null>(null);
  const [error, setError] = useState<unknown>(null);
  const changes = Object.fromEntries(Object.entries(values).filter(([k, v]) => v && v !== (current[k] ?? '')));
  const args: Args = { kidc: person.kidc, type, changes, reason: reason.trim() };

  const preview = useMutation({
    mutationFn: (a: Args) => call(inst.POST('/portal/me/corrections/preview', { params: H(token), body: a })),
    onSuccess: (r) => {
      setChecked(r);
      setError(null);
      spotlightWhenReady('[data-testid="correction-check"]', 2000);
    },
    onError: (e) => {
      setChecked(null);
      setError(e);
    },
  });
  const send = useMutation({
    mutationFn: (a: Args) => call(inst.POST('/portal/me/corrections', { params: H(token), body: a })),
    onSuccess: () => {
      onClose();
      void qc.invalidateQueries({ queryKey: ['portal-corrections', userId] });
      spotlightWhenReady('[data-testid="correction-requests"]', 4000, { block: 'start' });
    },
    onError: (e) => {
      setError(e);
      toastError(e);
    },
  });
  // Presenter remote: fill the form, check it (the audience reads old → new), then send it.
  const started = useRef<Args | null>(null);
  useEffect(() => {
    if (!preset || started.current === preset) return;
    started.current = preset;
    void (async () => {
      try {
        await preview.mutateAsync(preset);
        await new Promise((r) => setTimeout(r, 1500)); // let the audience read old → new
        spotlight('[data-testid="correction-send"]');
        onRemote(true, await send.mutateAsync(preset));
      } catch (e) {
        onRemote(false, e); // the form shows the refusal too
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset]);

  const pick = (ty: CorrectionKind) => {
    setType(ty);
    setValues(startValues(ty));
    setChecked(null);
    setError(null);
  };
  const input = (k: string) => {
    const v = values[k] ?? '';
    const on = (val: string) => {
      setValues((x) => ({ ...x, [k]: val }));
      setChecked(null);
    };
    if (k === 'dob') return <Input type="date" value={v} onChange={(e) => on(e.target.value)} data-testid={`correction-${k}`} />;
    if (k === 'placeOfBirthCode') return <VillagePicker villageCode={v} onChange={(c) => on(c.villageCode)} label={label('placeOfBirth')} />;
    return <Input value={v} onChange={(e) => on(k.endsWith('En') ? e.target.value.toUpperCase() : e.target.value)} lang={k.endsWith('Kh') ? 'km' : undefined} data-testid={`correction-${k}`} />;
  };
  const court = isApiError(error) && error.code === 'COURT_ORDER_REQUIRED';
  const nothing = Object.keys(changes).length === 0;

  return (
    <div className="space-y-3 rounded-xl border border-accent/40 bg-white p-3 ring-1 ring-accent/10" data-testid="correction-form">
      <div className="text-sm font-semibold text-slate-700">
        <span lang="km">{nameKh(person)}</span> · {nameEn(person)}
      </div>
      <Field label={t('correctionRequest.what')} className="max-w-md">
        <Select value={type} onChange={(e) => pick(e.target.value as CorrectionKind)} data-testid="correction-type">
          {types.map((ty) => (
            <option key={ty} value={ty}>
              {t(`corrections.${ty}`)}
            </option>
          ))}
        </Select>
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        {(INPUTS[type] ?? []).map((k) => (
          <Field key={k} label={label(k === 'placeOfBirthCode' ? 'placeOfBirth' : k)} hint={k === 'placeOfBirthCode' ? `${t('correctionRequest.now')}: ${placeText(person.current.placeOfBirth, true)}` : `${t('correctionRequest.now')}: ${current[k] || '—'}`} className={k === 'placeOfBirthCode' ? 'sm:col-span-2' : undefined}>
            {input(k)}
          </Field>
        ))}
      </div>
      <Field label={t('correctionRequest.reason')} hint={t('correctionRequest.reasonHint')}>
        <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} data-testid="correction-reason" />
      </Field>
      <p className="text-xs text-slate-600">{t('correctionRequest.onlyThese')}</p>
      {court && (
        <div className="flex items-start gap-2 rounded-lg border-2 border-red-300 bg-red-50 p-3 text-sm text-red-900" role="alert" data-testid="correction-court">
          <Gavel className="mt-0.5 size-5 shrink-0 text-red-600" />
          <div>
            <div className="font-bold">{t('correctionRequest.courtTitle')}</div>
            <p>{t('correctionRequest.courtText')}</p>
          </div>
        </div>
      )}
      {!!error && !court && <Notice tone="error" title={explain(error)} />}
      {checked && (
        <div className="space-y-2 rounded-lg bg-emerald-50 p-3" data-testid="correction-check">
          <div className="flex items-center gap-1.5 text-sm font-bold text-emerald-900">
            <CheckCircle2 className="size-4" /> {t('correctionRequest.clerical')}
          </div>
          <OldNew fields={checked.changedFields} before={checked.before} after={checked.after} />
          <p className="text-xs text-slate-700">{t('correctionRequest.clerkReviews')}</p>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button variant="secondary" icon={<Search className="size-4" />} loading={preview.isPending} disabled={nothing || !args.reason} onClick={() => preview.mutate(args)} data-testid="correction-preview">
          {t('correctionRequest.check')}
        </Button>
        <Button icon={<Send className="size-4" />} loading={send.isPending} disabled={!checked} onClick={() => send.mutate(args)} data-testid="correction-send">
          {t('correctionRequest.send')}
        </Button>
      </div>
    </div>
  );
}

export function Corrections({ token, userId }: { token: string; userId: string }) {
  const { t } = useTranslation();
  const { time } = usePrefs();
  const interval = useLiveInterval();
  // Not 'live': it reads MoI over CamDX, so refreshing on every message would loop.
  const q = useQuery({ queryKey: ['portal-corrections', userId], queryFn: () => call(inst.GET('/portal/me/corrections', { params: H(token) })), refetchInterval: interval });
  const { subscribe } = useExchange();
  const { refetch } = q;
  useEffect(() => subscribe((row) => CORRECTION_CHANGES.test(row.service) && void refetch()), [subscribe, refetch]);
  const [openFor, setOpenFor] = useState<string | null>(null);
  const [preset, setPreset] = useState<Args | null>(null);
  const remote = useRef<{ resolve: (v: unknown) => void; reject: (e: unknown) => void } | null>(null);
  const qc = useQueryClient();

  // Presenter remote: the parent opens the form for the child, fills it, checks it and sends it.
  useRemoteCommand<Args & { userId: string }>('portal.correctionRequest', async (p) => {
    if (p.userId !== userId) throw new Error(`The portal is signed in as ${userId}, not ${p.userId}`);
    const { userId: _u, ...a } = p;
    setOpenFor(a.kidc);
    setPreset(a);
    window.setTimeout(() => spotlight('[data-testid="correction-form"]'), 80);
    return new Promise((resolve, reject) => {
      remote.current = { resolve, reject };
    });
  });
  const remoteDone = (ok: boolean, value: unknown) => {
    const r = remote.current;
    remote.current = null;
    setPreset(null);
    if (ok) r?.resolve(value);
    else r?.reject(value);
  };

  if (q.isLoading) return <Spinner />;
  if (q.isError || !q.data) return <Notice tone="error" title={explain(q.error)} />;
  const data: Data = q.data;
  if (!data.people.length) return <p className="text-sm text-slate-500">{t('correctionRequest.noRecords')}</p>;
  const byKidc = new Map(data.people.map((p) => [p.kidc, p]));

  return (
    <div className="space-y-3" data-testid="corrections">
      <p className="text-sm text-slate-600">{t('correctionRequest.intro')}</p>
      <ul className="space-y-2">
        {data.people.map((p) => (
          <li key={p.kidc} className="space-y-2" data-testid="correction-person" data-kidc={p.kidc}>
            <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 p-3">
              <div className="min-w-48 flex-1">
                <div className="font-bold" lang="km">
                  {nameKh(p)} {p.self && <Badge tone="slate">{t('correctionRequest.you')}</Badge>}
                </div>
                <div className="text-sm text-slate-600">{nameEn(p)}</div>
                <Kidc id={p.kidc} className="text-xs" />
              </div>
              {p.eligibility.selectable ? (
                openFor !== p.kidc && (
                  <Button variant="secondary" icon={<PenLine className="size-4" />} onClick={() => setOpenFor(p.kidc)} data-testid="correction-open">
                    {t('correctionRequest.open')}
                  </Button>
                )
              ) : (
                <span className="max-w-64 text-xs text-slate-500" data-testid="correction-not-now">
                  {t(`correctionRequest.reason_${p.eligibility.reason}`)}
                </span>
              )}
            </div>
            {openFor === p.kidc && (
              <RequestForm
                person={p}
                types={data.types}
                token={token}
                userId={userId}
                preset={preset?.kidc === p.kidc ? preset : null}
                onRemote={remoteDone}
                onClose={() => {
                  setOpenFor(null);
                  void qc.invalidateQueries({ queryKey: ['portal-corrections', userId] });
                }}
              />
            )}
          </li>
        ))}
      </ul>
      {data.requests.length > 0 && (
        <ul className="space-y-2" data-testid="correction-requests">
          {data.requests.map((r: Request) => {
            const p = byKidc.get(r.rootRecordId);
            return (
              <li key={r.id} className={cx('rounded-lg border p-3', r.status === 'APPLIED' ? 'border-emerald-200 bg-emerald-50/50' : 'border-slate-200')} data-testid="correction-request" data-status={r.status}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-bold">{t(`corrections.${r.correctionType}`)}</div>
                    {p && (
                      <div className="text-sm text-slate-600" lang="km">
                        {nameKh(p)}
                      </div>
                    )}
                  </div>
                  <Badge tone={STATUS_TONE[r.status] ?? 'slate'}>{t(`correctionRequest.status_${r.status}`)}</Badge>
                </div>
                <div className="mt-2">
                  <OldNew fields={r.changedFields} before={r.before} after={r.after} />
                </div>
                {r.status === 'PENDING' && <p className="mt-2 text-sm text-blue-900">{t('correctionRequest.pendingHint')}</p>}
                {r.status === 'DOCUMENTS_REQUESTED' && (
                  <div className="mt-2" data-testid="correction-documents">
                    <Notice tone="warning" title={t('correctionRequest.bringTitle')}>
                      {r.clerkNote}
                    </Notice>
                  </div>
                )}
                {r.status === 'REFUSED' && (
                  <div className="mt-2">
                    <Notice tone="error" title={t('correctionRequest.refusedTitle')}>
                      {r.clerkNote}
                    </Notice>
                  </div>
                )}
                {r.status === 'APPLIED' && (
                  <p className="mt-2 flex flex-wrap items-center gap-3 text-sm font-semibold text-emerald-800" data-testid="correction-applied">
                    <span className="inline-flex items-center gap-1">
                      <CheckCircle2 className="size-4" /> {t('correctionRequest.applied', { v: r.appliedVersion })}
                    </span>
                    <Link to={`/portal/certificate/${encodeURIComponent(r.rootRecordId)}?as=${encodeURIComponent(userId)}`} className="inline-flex items-center gap-1 text-accent underline">
                      <FileText className="size-4" /> {t('portal.viewCertificate')}
                    </Link>
                  </p>
                )}
                <div className="mt-1 text-xs text-slate-500">{time(r.decidedAt ?? r.createdAt)}</div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
