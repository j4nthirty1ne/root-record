import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, GraduationCap, Lock, Send, ShieldCheck, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PortalEmpty } from '../components/portal/PortalEmpty';
import { call, inst, type I } from '../api/client';
import { explain, toastError } from '../lib/errors';
import { fullNameEn, fullNameKh } from '../lib/fields';
import { portalHeader } from '../lib/portal';
import { usePrefs } from '../lib/prefs';
import { useRemoteCommand } from '../lib/remote';
import { spotlight, spotlightWhenReady } from '../lib/spotlight';
import { useExchange, useLiveInterval } from '../realtime/ExchangeProvider';
import { Badge, Button, Field, Input, Notice, Select, SourceBadge, Spinner, cx } from './ui';
import { KhDate } from './widgets';

/**
 * Flow 2: enrolling at school from the school's QR form. The form comes from the school (MoEYS) over CamDX, the children
 * and their data from MoI; nothing is stored by the portal. The parent ticks children and confirms once: that is the
 * consent (one per child, for this school, these fields), and the school then pulls each record from MoI itself.
 */
type Enrolment = I['PortalEnrolmentDto'];
type Child = I['PortalEnrolmentChildDto'];
type Application = I['PortalSchoolApplicationDto'];
const H = portalHeader;

/** What the school asks for, grouped as a parent reads it (the parents' four name parts are "their names"). */
function askedFor(fields: string[]): string[] {
  const out: string[] = [];
  const has = (f: string) => fields.includes(f);
  if (has('lastNameKh') || has('firstNameKh') || has('lastNameEn') || has('firstNameEn')) out.push('childName');
  if (has('dob')) out.push('dob');
  if (has('gender')) out.push('gender');
  if (fields.some((f) => f.startsWith('father.'))) out.push('fatherName');
  if (fields.some((f) => f.startsWith('mother.'))) out.push('motherName');
  return out;
}

const parentLine = (p: Child['mother']) => (p ? `${fullNameKh(p)} · ${fullNameEn(p)}` : '—');

function ChildCard({
  c,
  form,
  picked,
  grade,
  onPick,
  onGrade,
}: {
  c: Child;
  form: Enrolment['form'];
  picked: boolean;
  grade: number;
  onPick: (on: boolean) => void;
  onGrade: (g: number) => void;
}) {
  const { t } = useTranslation();
  const { n } = usePrefs();
  const can = c.eligibility.selectable;
  return (
    <li
      className={cx('rounded-xl border p-3 transition', picked ? 'border-accent bg-accent-soft/40 ring-1 ring-accent/30' : 'border-slate-200 bg-white', !can && 'opacity-70')}
      data-testid="enrol-child"
      data-kidc={c.kidc}
      data-selectable={can}
    >
      <label className={cx('flex items-start gap-3', can ? 'cursor-pointer' : 'cursor-not-allowed')}>
        <input type="checkbox" className="mt-1.5 size-5 accent-[var(--color-accent)]" checked={picked} disabled={!can} onChange={(e) => onPick(e.target.checked)} data-testid="enrol-pick" />
        <div className="min-w-0 flex-1">
          <div className="text-lg font-bold" lang="km">
            {fullNameKh(c)}
          </div>
          <div className="text-sm font-semibold text-slate-600">
            {fullNameEn(c)} · {t('school.portalAge', { n: n(c.age) })}
          </div>
          {!can && <div className="mt-1 text-sm font-semibold text-slate-600">{t(`school.reason_${c.eligibility.reason}`)}</div>}
          {c.eligibility.warning && (
            <div className="mt-1 inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 text-xs font-semibold text-amber-900">
              <AlertTriangle className="size-3.5" /> {t(`school.warning_${c.eligibility.warning}`)}
            </div>
          )}
        </div>
      </label>
      {picked && (
        <div className="mt-3 space-y-3 border-t border-slate-200 pt-3">
          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-600">
            <Lock className="size-3.5" /> {t('school.filledFromMoi')}
            <SourceBadge source="MOI" what={t('school.filledFromMoi')} service="MOI/CIVIL_REGISTRY/getChildren" />
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm" data-testid="enrol-preview">
            <div>
              <dt className="text-xs font-semibold text-slate-500">{t('fields.nameKh')}</dt>
              <dd className="font-semibold" lang="km">
                {fullNameKh(c)}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-semibold text-slate-500">{t('fields.nameEn')}</dt>
              <dd className="font-semibold">{fullNameEn(c)}</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold text-slate-500">{t('fields.dob')}</dt>
              <dd className="font-semibold">
                <KhDate date={c.dob} />
              </dd>
            </div>
            <div>
              <dt className="text-xs font-semibold text-slate-500">{t('fields.gender')}</dt>
              <dd className="font-semibold">{t(`common.sex_${c.gender}`)}</dd>
            </div>
            <div className="col-span-2 sm:col-span-1">
              <dt className="text-xs font-semibold text-slate-500">{t('fields.father')}</dt>
              <dd className="font-semibold" lang="km">
                {parentLine(c.father)}
              </dd>
            </div>
            <div className="col-span-2 sm:col-span-1">
              <dt className="text-xs font-semibold text-slate-500">{t('fields.mother')}</dt>
              <dd className="font-semibold" lang="km">
                {parentLine(c.mother)}
              </dd>
            </div>
          </dl>
          <Field label={t('school.grade')} className="max-w-40">
            <Select value={grade} onChange={(e) => onGrade(Number(e.target.value))} data-testid="enrol-grade">
              {form.grades.map((g) => (
                <option key={g} value={g}>
                  {t('school.gradeN', { n: n(g) })}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      )}
    </li>
  );
}

/** The school's form, opened from its QR: pick children, check what is filled in, confirm once. */
export function SchoolEnrolmentForm({ formId, token, userId, onClose }: { formId: string; token: string; userId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { prefs } = usePrefs();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['portal-school-form', formId, userId], queryFn: () => call(inst.GET('/portal/me/school-forms/{formId}', { params: { ...H(token), path: { formId } } })) });
  const [picked, setPicked] = useState<Record<string, number>>({});
  const [phone, setPhone] = useState('');
  const apply = useMutation({
    mutationFn: (children: { kidc: string; grade: number }[]) =>
      call(inst.POST('/portal/me/school-forms/{formId}/apply', { params: { ...H(token), path: { formId } }, body: { children, ...(phone ? { contactPhone: phone } : {}) } })),
    onSuccess: () => {
      setPicked({});
      spotlightWhenReady('[data-testid="enrol-sent"]', 4000, { block: 'center' });
      void q.refetch();
      void qc.invalidateQueries({ queryKey: ['portal-school-applications', userId] });
    },
    onError: (e) => toastError(e),
  });
  const chosen = Object.entries(picked).map(([kidc, grade]) => ({ kidc, grade }));

  // Presenter remote: the parent ticks these children (by KIDC) and confirms, in this pane.
  useRemoteCommand<{ userId: string; formId: string; children: string[]; contactPhone?: string }>('portal.enrol', async (p) => {
    if (p.userId !== userId || p.formId !== formId) throw new Error(`This pane shows ${formId} for ${userId}`);
    const data = q.data ?? (await q.refetch()).data;
    if (!data) throw new Error('The school form did not load');
    const children = p.children.map((kidc) => {
      const c = data.children.find((x) => x.kidc === kidc);
      if (!c) throw new Error(`Not your child: ${kidc}`);
      return { kidc, grade: c.eligibility.suggestedGrade };
    });
    setPicked(Object.fromEntries(children.map((c) => [c.kidc, c.grade])));
    if (p.contactPhone) setPhone(p.contactPhone);
    window.setTimeout(() => spotlight('[data-testid="enrol-confirm"]'), 50);
    await new Promise((r) => setTimeout(r, 900));
    return apply.mutateAsync(children);
  });

  if (q.isLoading) return <Spinner />;
  if (q.isError || !q.data) return <Notice tone="error" title={explain(q.error)} />;
  const { form, children } = q.data;
  const schoolName = prefs.lang === 'km' ? form.school.nameKh : form.school.name;
  const sent = apply.data?.applications ?? [];
  // Nothing left to pick (all applied, or 15+ deciding for themselves): no phone, no confirm button.
  const anyLeft = children.some((c) => c.eligibility.selectable);

  return (
    <div className="space-y-4" data-testid="school-enrol-form" data-form={form.id}>
      <div className="flex flex-wrap items-start gap-3 rounded-xl bg-emerald-50 p-3">
        <GraduationCap className="mt-0.5 size-6 shrink-0 text-emerald-700" />
        <div className="min-w-0 flex-1">
          <div className="text-lg font-bold" lang="km">
            {schoolName}
          </div>
          <div className="text-sm text-slate-700">
            {t('school.enrolYear', { year: form.schoolYear })} · {t('school.gradesRange', { from: form.grades[0], to: form.grades[form.grades.length - 1] })}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm font-semibold text-emerald-800">
            <ShieldCheck className="size-4" /> {t('school.verifiedSchool')}
            <SourceBadge source="MoEYS" what={t('school.verifiedSchool')} service="MOEYS/SIS/getEnrollmentForm" />
          </div>
        </div>
        <button type="button" onClick={onClose} className="rounded-md p-1 text-slate-500 hover:bg-white" aria-label={t('common.close')}>
          <X className="size-5" />
        </button>
      </div>

      <div className="text-sm">
        <div className="mb-1 font-semibold text-slate-600">{t('school.asksFor')}</div>
        <div className="flex flex-wrap gap-1.5">
          {askedFor(form.fields).map((k) => (
            <span key={k} className="rounded-full bg-slate-100 px-2.5 py-0.5 font-semibold text-slate-700">
              {t(`school.ask_${k}`)}
            </span>
          ))}
          {form.extraFields.includes('contactPhone') && <span className="rounded-full border border-dashed border-slate-300 px-2.5 py-0.5 text-slate-600">{t('school.ask_contactPhone')}</span>}
        </div>
      </div>

      {sent.length > 0 && (
        <div data-testid="enrol-sent">
          <Notice tone="success" title={t('school.sentTitle', { n: sent.length })}>
            {t('school.sentHint')}
          </Notice>
        </div>
      )}

      {!children.length ? (
        <p className="rounded-lg bg-slate-50 px-3 py-2.5 text-sm text-slate-500">{t('school.noChildren')}</p>
      ) : (
        <>
          <div>
            <h4 className="mb-2 font-bold">{t('school.pickChildren')}</h4>
            <ul className="space-y-2">
              {children.map((c) => (
                <ChildCard
                  key={c.kidc}
                  c={c}
                  form={form}
                  picked={c.kidc in picked}
                  grade={picked[c.kidc] ?? c.eligibility.suggestedGrade}
                  onPick={(on) =>
                    setPicked((p) => {
                      const next = { ...p };
                      if (on) next[c.kidc] = c.eligibility.suggestedGrade;
                      else delete next[c.kidc];
                      return next;
                    })
                  }
                  onGrade={(g) => setPicked((p) => ({ ...p, [c.kidc]: g }))}
                />
              ))}
            </ul>
          </div>

          {anyLeft && form.extraFields.includes('contactPhone') && (
            <Field label={t('school.contactPhone')} hint={t('school.contactPhoneHint')} className="max-w-xs">
              <Input value={phone} onChange={(e) => setPhone(e.target.value.replace(/[^\d]/g, '').slice(0, 10))} inputMode="tel" placeholder="012345678" className="font-mono" data-testid="enrol-phone" />
            </Field>
          )}

          {anyLeft && (
            <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
              <p className="text-sm text-slate-700">{t('school.consentLine', { school: schoolName })}</p>
              <Button
                icon={<Send className="size-4" />}
                loading={apply.isPending}
                disabled={!chosen.length || (!!phone && !/^0\d{8,9}$/.test(phone))}
                onClick={() => apply.mutate(chosen)}
                data-testid="enrol-confirm"
              >
                {t('school.confirmSend', { n: chosen.length })}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** An application was sent, or a school answered (it notifies the family through the portal). */
const SCHOOL_CHANGES = /submitEnrollmentApplication|notifyCitizen/;

const STATUS_TONE: Record<string, 'blue' | 'green' | 'red' | 'slate' | 'amber'> = {
  SENT: 'amber',
  RECEIVED: 'blue',
  ACCEPTED: 'green',
  REFUSED: 'red',
  FAILED: 'red',
  WITHDRAWN: 'slate',
};

/** "My school applications": each child's application and the school's answer, fetched from MoEYS for each view. */
export function SchoolApplications({ token, userId, highlight }: { token: string; userId: string; highlight: string | null }) {
  const { t } = useTranslation();
  const { prefs, time, n } = usePrefs();
  const interval = useLiveInterval();
  // Not 'live': it reads MoI and MoEYS over CamDX, so refreshing it on every message would loop. It refreshes when an
  // application is sent or a school tells the family (notifyCitizen).
  const q = useQuery({
    queryKey: ['portal-school-applications', userId],
    queryFn: () => call(inst.GET('/portal/me/school-applications', { params: H(token) })),
    refetchInterval: interval,
  });
  const { subscribe } = useExchange();
  const { refetch } = q;
  useEffect(() => subscribe((row) => SCHOOL_CHANGES.test(row.service) && void refetch()), [subscribe, refetch]);
  if (q.isLoading) return <Spinner />;
  if (q.isError) return <Notice tone="error" title={explain(q.error)} />;
  const items: Application[] = q.data?.applications ?? [];
  if (!items.length) return <PortalEmpty>{t('school.noApplications')}</PortalEmpty>;
  return (
    <ul className="space-y-2" data-testid="school-applications">
      {items.map((a) => (
        <li
          key={a.id}
          className={cx('rounded-lg border p-3', highlight === a.id ? 'border-accent ring-2 ring-accent/30' : 'border-slate-200')}
          data-testid="school-application"
          data-status={a.status}
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="font-bold" lang="km">
                {a.child ? fullNameKh(a.child) : a.rootRecordId}
              </div>
              <div className="text-sm text-slate-600" lang="km">
                {prefs.lang === 'km' ? a.school.nameKh : a.school.name} · {t('school.gradeN', { n: n(a.grade) })}
                {a.className && ` · ${t('school.classN', { c: a.className })}`}
              </div>
            </div>
            <Badge tone={STATUS_TONE[a.status] ?? 'slate'}>{t(`school.app_${a.status}`)}</Badge>
          </div>
          {a.status === 'ACCEPTED' && (
            <p className="mt-1 flex items-center gap-1 text-sm font-semibold text-emerald-800">
              <CheckCircle2 className="size-4" /> {t('school.acceptedLine', { c: a.className ?? '' })}
            </p>
          )}
          {a.status === 'REFUSED' && a.refusedReason && <p className="mt-1 text-sm text-red-800">“{a.refusedReason}”</p>}
          <div className="mt-1 text-xs text-slate-500">{time(a.decidedAt ?? a.createdAt)}</div>
        </li>
      ))}
    </ul>
  );
}
