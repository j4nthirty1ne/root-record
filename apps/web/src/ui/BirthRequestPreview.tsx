import { AlertTriangle, ArrowRight, ExternalLink, Fingerprint, KeyRound, Lock } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { I } from '../api/client';
import { placeText } from '../lib/fields';
import { usePrefs } from '../lib/prefs';
import { AreaName } from './AreaPicker';
import { Badge, Button, Input, IssueLine, Select, SourceBadge, cx } from './ui';
import { KhDate } from './widgets';

/**
 * The full preview of a birth certificate request (confirmed Flow 1), as the parent sees it in the portal and the clerk
 * at the commune office. Hospital data (MOH) and the parents' identity (GDI) are pulled for each view and shown
 * read-only with where they came from; only the child's name is typed in. A mistake in hospital data is reported to the
 * hospital ("រាយការណ៍កំហុស"), identity data is corrected through GDI.
 */
type Req = I['BirthRequestDto'];
type MohField = I['NoticeCorrectionViewDto']['field'];
export const MOH_FIELDS: MohField[] = ['childGender', 'birthAt', 'birthWeightGrams', 'placeOfDelivery'];

/** A read-only value: a small label with a lock, the value under it (no box: the panel around it groups them). */
function LockedValue({ label, value, testid, wide }: { label: ReactNode; value: ReactNode; testid?: string; wide?: boolean }) {
  return (
    <div className={cx('min-w-0', wide && 'col-span-2')} data-testid={testid}>
      <div className="flex items-center gap-1 text-xs font-semibold text-slate-500">
        <Lock className="size-3 shrink-0" aria-hidden /> {label}
      </div>
      <div className="break-words font-semibold text-slate-900">{value}</div>
    </div>
  );
}

/** The fields the parent types: their rule messages are shown at the inputs, not again in the list below. */
const NAME_FIELDS = ['lastNameKh', 'firstNameKh', 'lastNameEn', 'firstNameEn'];

function StepHeading({ n, children }: { n: number; children: ReactNode }) {
  return (
    <h4 className="flex items-center gap-2 font-bold">
      <span className="grid size-6 shrink-0 place-items-center rounded-full bg-accent text-xs text-accent-ink">{n}</span>
      {children}
    </h4>
  );
}

/** "រាយការណ៍កំហុស": what is wrong in the hospital notice, sent to the hospital as a correction request. */
function ReportMistake({ onReport, busy }: { onReport: (field: MohField, note: string) => void; busy: boolean }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [field, setField] = useState<MohField>('birthAt');
  const [note, setNote] = useState('');
  if (!open) {
    return (
      <Button variant="secondary" className="text-sm" icon={<AlertTriangle className="size-4" />} onClick={() => setOpen(true)} data-testid="report-mistake-open">
        {t('birth.reportMistake')}
      </Button>
    );
  }
  return (
    <form
      className="mt-2 grid gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 sm:grid-cols-[12rem_1fr_auto]"
      data-testid="report-mistake-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (note.trim()) onReport(field, note.trim());
        setOpen(false);
        setNote('');
      }}
    >
      <Select value={field} onChange={(e) => setField(e.target.value as MohField)} aria-label={t('birth.reportField')}>
        {MOH_FIELDS.map((f) => (
          <option key={f} value={f}>
            {t(`birth.f_${f}`)}
          </option>
        ))}
      </Select>
      <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('birth.reportNote')} maxLength={300} required data-testid="report-mistake-note" lang="km" />
      <Button type="submit" loading={busy} data-testid="report-mistake-send">
        {t('birth.reportSend')}
      </Button>
    </form>
  );
}

function ParentBlock({ role, p }: { role: 'mother' | 'father'; p: I['ParentIdentityDto'] }) {
  const { t } = useTranslation();
  return (
    <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-3" data-testid={`gdi-${role}`}>
      <div className="flex flex-wrap items-center gap-2 font-bold">
        {t(`fields.${role}`)}
        {p.found ? (
          <SourceBadge source="GDI" what={t('birth.parentsData')} service="GDI/ID_REGISTRY/getParentIdentity" />
        ) : (
          <Badge tone="red">{t('birth.notInRegister')}</Badge>
        )}
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-2.5">
        <LockedValue label={t('fields.idNumber')} value={<span className="font-mono">{p.idNumber ?? '—'}</span>} />
        <LockedValue label={t('fields.nationality')} value={p.nationality} />
        <LockedValue
          label={t('birth.nameKh')}
          value={
            <span lang="km">
              {p.lastNameKh} {p.firstNameKh}
            </span>
          }
        />
        <LockedValue label={t('birth.nameEn')} value={`${p.lastNameEn} ${p.firstNameEn}`} />
        <LockedValue label={t('fields.dob')} value={<KhDate date={p.dob} />} />
        <LockedValue label={t('birth.residence')} value={<span lang="km">{p.residence ? placeText(p.residence, true) : '—'}</span>} wide />
      </div>
    </div>
  );
}

export function ConfirmationLine({ c, label }: { c: I['ConfirmationViewDto']; label?: string }) {
  const { t } = useTranslation();
  const { time } = usePrefs();
  const Icon = c.method === 'THUMBPRINT' ? Fingerprint : KeyRound;
  return (
    <div className="flex items-center gap-2 text-sm font-semibold text-emerald-800" data-testid="confirmation-line" data-method={c.method}>
      <Icon className="size-4" /> {label ?? t(`birth.confirmedBy_${c.method}`, { time: time(c.confirmedAt) })}
    </div>
  );
}

/** The clerk's changes the parent re-confirms once: old → new. */
export function ClerkDiff({ changes }: { changes: I['ValueChangeDto'][] }) {
  const { t, i18n } = useTranslation();
  if (!changes.length) return null;
  const label = (f: string) => (i18n.exists(`fields.${f}`) ? t(`fields.${f}`) : f);
  return (
    <div className="rounded-lg border border-amber-300 bg-amber-50 p-3" data-testid="clerk-diff">
      <div className="mb-2 font-bold text-amber-900">{t('birth.clerkChanged')}</div>
      <table className="w-full text-sm">
        <tbody>
          {changes.map((c) => (
            <tr key={c.field} className="border-t border-amber-200">
              <td className="py-1 pr-2 font-semibold">{label(c.field)}</td>
              <td className="py-1 pr-2 text-red-700 line-through">{String(c.old ?? '—')}</td>
              <td className="py-1 pr-2">
                <ArrowRight className="size-4 text-amber-700" />
              </td>
              <td className="py-1 font-semibold text-emerald-800">{String(c.new ?? '—')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function BirthRequestPreview({
  req,
  childSlot,
  onReport,
  reporting,
  fatherSlot,
}: {
  req: Req;
  /** The child's name: the parent's form while unsubmitted, else read-only. */
  childSlot?: ReactNode;
  /** "រាយការណ៍កំហុស" (only the parent, before submitting). */
  onReport?: (field: MohField, note: string) => void;
  reporting?: boolean;
  /** The father's ID number input, when the notice has no father. */
  fatherSlot?: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const { time, n } = usePrefs();
  const notice = req.notice;
  const lang = i18n.language;
  // With the name form open, its rule messages are at the inputs; the list keeps only the others.
  const otherIssues = childSlot ? req.issues.filter((i) => !NAME_FIELDS.includes(i.field)) : req.issues;
  return (
    <div className="space-y-4" data-testid="birth-preview">
      {/* The child: the only part the parent fills in, so it comes first */}
      <section className="space-y-2" data-testid="child-name">
        {childSlot ? <StepHeading n={1}>{t('birth.childName')}</StepHeading> : <h4 className="font-bold">{t('birth.childName')}</h4>}
        {childSlot ?? (
          <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 rounded-lg border border-slate-200 bg-white p-3">
            <LockedValue
              label={t('birth.nameKh')}
              value={
                <span lang="km">
                  {req.child.lastNameKh} {req.child.firstNameKh}
                </span>
              }
            />
            <LockedValue label={t('birth.nameEn')} value={`${req.child.lastNameEn} ${req.child.firstNameEn}`} />
          </div>
        )}
      </section>

      {childSlot && <StepHeading n={2}>{t('birth.checkDetails')}</StepHeading>}

      {/* Hospital data: MOH owns it, nobody edits it here */}
      <section className="rounded-xl border border-teal-200 bg-teal-50/60 p-3" data-testid="moh-notice">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <h4 className="font-bold text-teal-900">{t('birth.hospitalData')}</h4>
          {notice && <SourceBadge source="MOH" what={t('birth.hospitalData')} service="MOH/BIRTH_NOTIFY/getBirthNotice" />}
          {notice && (
            <span className="font-mono text-xs text-slate-600">
              {notice.noticeRef} · {t('birth.version', { v: n(notice.version) })}
            </span>
          )}
        </div>
        {!notice ? (
          <p className="text-sm text-red-700">{t('birth.mohUnreachable')}</p>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 rounded-lg bg-white p-3">
              <LockedValue label={t('birth.f_childGender')} value={t(`common.sex_${notice.childGender}`)} testid="moh-sex" />
              <LockedValue
                label={t('birth.f_birthAt')}
                value={
                  <>
                    <KhDate date={notice.birthDate} /> · {time(notice.birthAt)}
                  </>
                }
                testid="moh-birth-at"
              />
              <LockedValue label={t('birth.f_birthWeightGrams')} value={`${n(notice.birthWeightGrams)} g`} />
              <LockedValue
                wide
                label={t('birth.f_placeOfDelivery')}
                value={
                  <span lang="km">
                    {lang === 'km' ? notice.placeOfDelivery.hospitalNameKh : notice.placeOfDelivery.hospitalName} · <AreaName code={notice.placeOfDelivery.villageCode} />
                  </span>
                }
              />
            </div>
            <p className="mt-2 text-xs text-slate-600">{t('birth.hospitalLocked')}</p>
            {notice.corrections.length > 0 && (
              <ul className="mt-2 space-y-1 text-sm" data-testid="corrections">
                {notice.corrections.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center gap-2" data-status={c.status}>
                    <Badge tone={c.status === 'OPEN' ? 'amber' : c.status === 'CORRECTED' ? 'green' : 'slate'}>{t(`birth.correction_${c.status}`)}</Badge>
                    <b>{t(`birth.f_${c.field}`)}</b> <span className="text-slate-600">“{c.note}”</span>
                  </li>
                ))}
              </ul>
            )}
            {onReport && (
              <div className="mt-2">
                <ReportMistake onReport={onReport} busy={!!reporting} />
              </div>
            )}
          </>
        )}
      </section>

      {/* Parents: GDI owns the identity data */}
      <section className="space-y-2" data-testid="gdi-parents">
        <h4 className="font-bold">{t('birth.parentsTitle')}</h4>
        <div className="grid gap-3 md:grid-cols-2">
          <ParentBlock role="mother" p={req.parents.mother} />
          {req.parents.father ? (
            <ParentBlock role="father" p={req.parents.father} />
          ) : (
            <div className="rounded-lg border border-dashed border-slate-300 p-3 text-sm">
              <div className="mb-1 font-bold">{t('fields.father')}</div>
              <p className="text-slate-500">{t('birth.noFather')}</p>
              {fatherSlot}
            </div>
          )}
        </div>
        {req.parents.father && !req.parents.fatherFromNotice && fatherSlot}
        <p className="flex items-center gap-1 text-xs text-slate-600">
          <Lock className="size-3" /> {t('birth.gdiLocked')}{' '}
          <a href="https://www.idcard.gov.kh" target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 font-semibold text-accent underline">
            {t('birth.gdiCorrection')} <ExternalLink className="size-3" />
          </a>
        </p>
      </section>

      <section className="grid grid-cols-1 gap-x-4 gap-y-2.5 rounded-lg border border-slate-200 bg-white p-3 sm:grid-cols-3">
        <LockedValue label={t('birth.registeredBy')} value={<span lang="km">{lang === 'km' ? req.commune.nameKh : req.commune.nameEn}</span>} testid="receiving-commune" />
        <LockedValue label={t('fields.placeOfBirth')} value={<span lang="km">{placeText(req.placeOfBirth, true)}</span>} />
        <LockedValue label={t('fields.residenceAtBirth')} value={<span lang="km">{placeText(req.residenceAtBirth, true)}</span>} />
      </section>

      <ClerkDiff changes={req.clerkChanges} />
      {otherIssues.length > 0 && (
        <div className={cx('rounded-lg p-2', otherIssues.some((i) => i.severity === 'ERROR') ? 'bg-red-50' : 'bg-amber-50')}>
          {otherIssues.map((i) => (
            <IssueLine key={i.code + i.field} issue={i} />
          ))}
        </div>
      )}
      {req.confirmation && <ConfirmationLine c={req.confirmation} />}
      {req.reconfirmation && <ConfirmationLine c={req.reconfirmation} label={t('birth.reconfirmedBy', { time: time(req.reconfirmation.confirmedAt) })} />}
      {req.route === 'LATE_REGISTRATION' && <IssueLine issue={{ code: 'LATE_REGISTRATION', severity: 'ERROR', message: t('birth.lateHint', { n: n(req.daysSinceBirth) }) }} />}
    </div>
  );
}
