import { useMutation, useQuery } from '@tanstack/react-query';
import { GraduationCap, Hourglass, RefreshCcw, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { call, inst, type I } from '../api/client';
import { explain, toastError } from '../lib/errors';
import { fullNameEn, fullNameKh, useFieldLabel } from '../lib/fields';
import { extractRootRecordId } from '../lib/format';
import { usePrefs } from '../lib/prefs';
import { useLiveInterval } from '../realtime/ExchangeProvider';
import { Shell } from '../ui/Shell';
import { KhDate, QrInput } from '../ui/widgets';
import { Badge, Button, Card, Chip, Empty, Field, Input, Notice, ReadOnlyValue, Select, SourceBadge, Spinner, StatusBadge, cx } from '../ui/ui';

/** What a school asks for: the child's identity and the parents' names (never their ID numbers). */
const SCHOOL_FIELDS = ['lastNameKh', 'firstNameKh', 'lastNameEn', 'firstNameEn', 'dob', 'gender', 'father', 'mother'];

type PartialParent = { lastNameKh?: string; firstNameKh?: string; lastNameEn?: string; firstNameEn?: string } | null | undefined;
const parentName = (p: PartialParent) => (p && (p.lastNameKh || p.firstNameKh) ? `${fullNameKh(p)} (${fullNameEn(p)})` : '—');

function AccessPanel({ ar, onDone }: { ar: I['AccessRequestDto']; onDone: () => void }) {
  const { t } = useTranslation();
  const label = useFieldLabel();
  const [grade, setGrade] = useState(1);
  const [className, setClassName] = useState('A');
  const enroll = useMutation({
    mutationFn: () => call(inst.POST('/moeys/enrollments', { body: { accessRequestId: ar.id, grade, className: `${grade}${className}` } })),
    onSuccess: (r) => {
      toast.success(t('school.enrolled', { name: fullNameKh(r.student) }));
      onDone();
    },
    onError: (e) => toastError(e),
  });
  if (ar.status === 'REQUESTED') {
    return (
      <div className="space-y-3">
        <Notice tone="warning" title={t('school.waiting')}>
          <Hourglass className="inline size-4 animate-pulse" /> <span className="font-mono">{ar.rootRecordId}</span>
        </Notice>
        <div className="text-sm">
          <div className="mb-1 font-semibold text-slate-600">{t('school.fieldsRequested')}</div>
          <div className="flex flex-wrap gap-1">
            {SCHOOL_FIELDS.map((f) => (
              <Chip key={f}>{label(f)}</Chip>
            ))}
          </div>
        </div>
      </div>
    );
  }
  if (ar.status === 'READY' && ar.preview) {
    const p = ar.preview;
    return (
      <div className="space-y-3">
        <Notice
          tone="success"
          title={
            <span className="flex flex-wrap items-center gap-2">
              {t('school.filled')}
              <SourceBadge source="MOI" what={t('school.filled')} service="MOI/CIVIL_REGISTRY/getRecord" at={ar.updatedAt} />
              <SourceBadge source="Portal" what="consent" service="PORTAL/CITIZEN_SERVICES/getConsentToken" at={ar.updatedAt} />
            </span>
          }
        >
          <div className="flex flex-wrap gap-1">
            {ar.fieldsReceived.map((f) => (
              <Chip key={f} tone="green">
                {label(f)}
              </Chip>
            ))}
          </div>
        </Notice>
        <div className="grid gap-2 sm:grid-cols-2">
          <ReadOnlyValue label={t('fields.nameKh')} value={fullNameKh(p)} />
          <ReadOnlyValue label={t('fields.nameEn')} value={fullNameEn(p)} />
          <ReadOnlyValue label={t('fields.dob')} value={<KhDate date={p.dob} />} />
          <ReadOnlyValue label={t('fields.gender')} value={p.gender ? t(`common.sex_${p.gender}`) : '—'} />
          <ReadOnlyValue label={t('fields.father')} value={parentName(p.father)} />
          <ReadOnlyValue label={t('fields.mother')} value={parentName(p.mother)} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('school.grade')}>
            <Select value={grade} onChange={(e) => setGrade(Number(e.target.value))}>
              {Array.from({ length: 12 }, (_, i) => i + 1).map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('school.className')}>
            <Input value={className} onChange={(e) => setClassName(e.target.value.toUpperCase().slice(0, 3))} />
          </Field>
        </div>
        <Button className="w-full" icon={<UserPlus className="size-4" />} loading={enroll.isPending} onClick={() => enroll.mutate()}>
          {t('school.enrollBtn')}
        </Button>
      </div>
    );
  }
  if (ar.status === 'DONE') return <Notice tone="success" title={t('status.DONE')} />;
  return (
    <Notice tone="error" title={ar.errorCode && t(`errors.${ar.errorCode}`, { defaultValue: '' }) ? t(`errors.${ar.errorCode}`) : t(`status.${ar.status}`)}>
      {ar.errorMessage}
    </Notice>
  );
}

function StudentRow({ s }: { s: I['StudentDto'] }) {
  const { t } = useTranslation();
  const label = useFieldLabel();
  const { time } = usePrefs();
  const [open, setOpen] = useState(false);
  const recent = s.changes.some((c) => c.createdAt && Date.now() - Date.parse(c.createdAt) < 120_000);
  return (
    <li className={cx('rounded-lg border border-slate-200 bg-white p-3', recent && 'rr-pulse border-accent')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="font-semibold">
            {fullNameKh(s)} <span className="text-slate-500">· {fullNameEn(s)}</span>
          </div>
          <div className="text-xs text-slate-500">
            <KhDate date={s.dob} /> · {t(`common.sex_${s.gender}`)} · {t('school.grade')} {s.grade ?? '—'} {s.className && `· ${s.className}`}
          </div>
        </div>
        {s.changes.length > 0 && (
          <button onClick={() => setOpen((o) => !o)}>
            <Badge tone="accent">
              <RefreshCcw className="size-3.5" /> {t('school.updated')}
            </Badge>
          </button>
        )}
      </div>
      {(open || recent) && s.changes.length > 0 && (
        <ul className="mt-2 space-y-1 rounded-lg bg-accent-soft p-2 text-sm">
          {s.changes.map((c) => (
            <li key={`${c.sourceEventId}-${c.field}`}>
              <b>{label(c.field)}</b>: <span className="text-red-700 line-through">{String(c.oldValue)}</span> →{' '}
              <span className="font-semibold text-emerald-700">{String(c.newValue)}</span>{' '}
              <span className="text-xs text-slate-500">
                ({t(`corrections.${c.correctionType}`)} · {time(c.createdAt)})
              </span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

export default function School() {
  const { t } = useTranslation();
  const { prefs } = usePrefs();
  const interval = useLiveInterval();
  const [params, setParams] = useSearchParams();
  const schoolId = params.get('school') ?? 'S-PP-001';
  const schools = useQuery({ queryKey: ['schools'], queryFn: () => call(inst.GET('/moeys/schools')) });
  const requests = useQuery({ queryKey: ['live', 'moeys-access'], queryFn: () => call(inst.GET('/moeys/access-requests')), refetchInterval: interval || 3000 });
  const students = useQuery({ queryKey: ['live', 'moeys-students'], queryFn: () => call(inst.GET('/moeys/students')), refetchInterval: interval });
  const [dismissed, setDismissed] = useState<string | null>(null);

  // The newest open request for this school (also picks up requests started by the presenter).
  const active = requests.data?.find((r) => r.schoolId === schoolId && r.status !== 'DONE' && r.id !== dismissed);

  const request = useMutation({
    mutationFn: (rootRecordId: string) => call(inst.POST('/moeys/access-requests', { body: { schoolId, rootRecordId } })),
    onSuccess: () => void requests.refetch(),
    onError: (e) => toastError(e),
  });

  const list = students.data?.filter((s) => s.schoolId === schoolId) ?? [];

  return (
    <Shell inst="school">
      <div className="mb-4 flex items-center gap-2">
        <GraduationCap className="size-5 text-accent" />
        <Select className="max-w-md" value={schoolId} onChange={(e) => setParams({ school: e.target.value }, { replace: true })} aria-label={t('school.school')}>
          {schools.data?.map((s) => (
            <option key={s.id} value={s.id}>
              {prefs.lang === 'km' ? s.nameKh : s.name}
            </option>
          ))}
        </Select>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={t('school.enroll')} actions={active && <StatusBadge status={active.status} />}>
          {!active ? (
            <div className="space-y-2">
              <p className="text-sm text-slate-600">{t('school.scanOrPaste')}</p>
              <QrInput
                buttonLabel={t('school.request')}
                placeholder="1760895687"
                loading={request.isPending}
                onCode={(raw) => {
                  const id = extractRootRecordId(raw);
                  if (!id) {
                    toast.warning(t('school.notAnId'));
                    return;
                  }
                  request.mutate(id);
                }}
              />
            </div>
          ) : (
            <>
              <AccessPanel ar={active} onDone={() => setDismissed(active.id)} />
              {active.status !== 'REQUESTED' && active.status !== 'READY' && (
                <Button variant="ghost" className="mt-2" onClick={() => setDismissed(active.id)}>
                  {t('school.newRequest')}
                </Button>
              )}
            </>
          )}
          {requests.isError && <div className="mt-2 text-sm text-red-700">{explain(requests.error)}</div>}
        </Card>
        <Card title={t('school.students')}>
          {students.isLoading ? <Spinner /> : !list.length ? <Empty>{t('school.noStudents')}</Empty> : <ul className="space-y-2">{list.map((s) => <StudentRow key={s.id} s={s} />)}</ul>}
        </Card>
      </div>
    </Shell>
  );
}
