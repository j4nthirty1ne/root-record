import { useMutation } from '@tanstack/react-query';
import { CheckCircle2, ShieldCheck, XCircle } from 'lucide-react';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { call, inst } from '../api/client';
import { toastError } from '../lib/errors';
import { extractVerifyCode } from '../lib/format';
import { usePrefs } from '../lib/prefs';
import { Shell } from '../ui/Shell';
import { QrInput } from '../ui/widgets';
import { Card } from '../ui/ui';

/** Public verification (like verify.gov.kh): valid/invalid, issuing commune, issue date — nothing personal. */
export default function Verify() {
  const { t } = useTranslation();
  const { prefs, date } = usePrefs();
  const [params, setParams] = useSearchParams();
  const code = params.get('code');
  const check = useMutation({
    mutationFn: (raw: string) => call(inst.GET('/moi/verify/{qrToken}', { params: { path: { qrToken: extractVerifyCode(raw) } } })),
    onError: (e) => toastError(e),
  });
  const { mutate } = check;
  useEffect(() => {
    if (code) mutate(code);
  }, [code, mutate]);
  const r = check.data;
  return (
    <Shell inst="verify">
      <div className="mx-auto max-w-xl space-y-4">
        <Card title={t('verify.title')}>
          <p className="mb-3 text-slate-600">{t('verify.hint')}</p>
          <QrInput
            initial={code ?? ''}
            buttonLabel={t('verify.check')}
            loading={check.isPending}
            onCode={(raw) => {
              setParams({ code: extractVerifyCode(raw) }, { replace: true });
              mutate(raw);
            }}
          />
        </Card>
        {r && (
          <div className={`rounded-2xl border-4 p-6 text-center ${r.valid ? 'border-emerald-500 bg-emerald-50' : 'border-red-500 bg-red-50'}`} role="status">
            {r.valid ? <CheckCircle2 className="mx-auto size-16 text-emerald-600" /> : <XCircle className="mx-auto size-16 text-red-600" />}
            <div className="mt-2 font-display text-3xl font-bold">{r.valid ? t('verify.valid') : t('verify.invalid')}</div>
            {r.valid && r.issuingCommune && (
              <dl className="mx-auto mt-4 grid max-w-sm grid-cols-2 gap-2 text-left">
                <dt className="text-slate-600">{t('commune.issuedBy')}</dt>
                <dd className="font-semibold">{prefs.lang === 'km' ? r.issuingCommune.nameKh : r.issuingCommune.nameEn}</dd>
                <dt className="text-slate-600">{t('commune.issueDate')}</dt>
                <dd className="font-semibold">{date(r.issueDate)}</dd>
              </dl>
            )}
            {!r.valid && r.reason && <code className="mt-2 block text-sm text-red-800">{r.reason}</code>}
            <div className="mt-4 flex items-center justify-center gap-1.5 text-sm text-slate-600">
              <ShieldCheck className="size-4" /> {t('verify.noPersonal')}
            </div>
          </div>
        )}
      </div>
    </Shell>
  );
}
