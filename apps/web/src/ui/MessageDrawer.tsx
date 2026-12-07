import { useQuery } from '@tanstack/react-query';
import { Link2, X } from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { call, gw } from '../api/client';
import { MEMBER_COLOR, asMember, isOk, maskedShape } from '../lib/exchange';
import { useFieldLabel } from '../lib/fields';
import { usePrefs } from '../lib/prefs';
import { cx } from './ui';

const memberOfClient = (client: string) => (client.includes('/') ? (client.split('/')[2] ?? client) : client);
const short = (h: string) => `${h.slice(0, 12)}…${h.slice(-8)}`;

function Section({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-1.5 text-sm font-semibold uppercase tracking-wide text-slate-400">{title}</h3>
      {children}
    </section>
  );
}

function Headers({ h }: { h: Record<string, string> }) {
  return (
    <pre className="whitespace-pre-wrap break-all rounded-lg bg-black/50 p-3 font-mono text-xs leading-relaxed text-emerald-300">
      {Object.entries(h)
        .map(([k, v]) => `${k}: ${v}`)
        .join('\n')}
    </pre>
  );
}

/**
 * One CamDX message: X-Road headers, the minimised payload (field names only — this is a public screen)
 * and its entry in the audit hash chain. Used by the presenter's lane and by /exchange.
 */
export function MessageDrawer({ requestId, onClose }: { requestId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { time } = usePrefs();
  const label = useFieldLabel();
  const q = useQuery({ queryKey: ['exchange-detail', requestId], queryFn: () => call(gw.GET('/exchange/requests/{requestId}', { params: { path: { requestId } } })) });
  const chain = useQuery({ queryKey: ['exchange-chain', requestId], queryFn: () => call(gw.GET('/exchange/chain')), staleTime: 0 });
  const r = q.data?.[0];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const from = r ? asMember(r.kind === 'EVENT_DELIVERY' ? 'GATEWAY' : memberOfClient(r.client)) : null;
  const to = r ? asMember(r.kind === 'EVENT_DELIVERY' ? r.client : (r.providerMember ?? 'GATEWAY')) : null;
  const released = r && (r.fieldsReturned.length > 0 || r.fieldsStripped.length > 0);
  const ok = r ? isOk(r) : true;

  return (
    <motion.aside
      initial={{ x: 560 }}
      animate={{ x: 0 }}
      exit={{ x: 560 }}
      transition={{ duration: 0.25 }}
      role="dialog"
      aria-label={t('exchange.detail')}
      data-testid="message-drawer"
      className="fixed inset-y-0 right-0 z-50 w-[min(34rem,92vw)] overflow-y-auto border-l border-white/10 bg-slate-950 p-5 text-slate-100 shadow-2xl"
    >
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-xl font-bold">{t('exchange.detail')}</h2>
        <button onClick={onClose} className="rounded p-1 hover:bg-white/10" aria-label={t('common.close')}>
          <X className="size-5" />
        </button>
      </div>
      {!r ? (
        <div className="text-slate-400">{t('common.loading')}</div>
      ) : (
        <div className="space-y-5 text-base">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-lg font-bold">
              <span className="inline-flex items-center gap-1.5">
                <span className="size-3 rounded-full" style={{ background: MEMBER_COLOR[from!] }} aria-hidden />
                {t(`membersShort.${from}`)}
              </span>
              <span className="text-slate-500">→</span>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-3 rounded-full" style={{ background: MEMBER_COLOR[to!] }} aria-hidden />
                {t(`membersShort.${to}`)}
              </span>
            </div>
            <div className="break-all font-mono text-sm text-slate-300">{r.service}</div>
            <div className={cx('mt-1 font-semibold', ok ? 'text-emerald-400' : 'text-red-400')}>
              {/* A refusal leads with its reason (a published correction.rejected is itself ACCEPTED by CamDX). */}
              {ok ? `✓ ${r.status}${r.detail ? ` · ${r.detail}` : ''}` : `✗ ${r.detail ?? r.status}`} · HTTP {r.httpStatus} · {time(r.createdAt)}
            </div>
            {r.purpose && <div className="text-sm text-slate-400">{r.purpose}</div>}
          </div>

          <Section title={t('lane.requestHeaders')}>
            <Headers h={r.requestHeaders} />
          </Section>
          {r.responseHeaders && (
            <Section title={t('lane.responseHeaders')}>
              <Headers h={r.responseHeaders as unknown as Record<string, string>} />
            </Section>
          )}

          <Section title={t('lane.payload')}>
            {released ? (
              <>
                <div className="mb-1 text-sm text-slate-300">{t('lane.payloadReleased', { member: t(`membersShort.${r.kind === 'EVENT_DELIVERY' ? to : from}`) })}</div>
                <pre className="overflow-x-auto rounded-lg bg-black/50 p-3 font-mono text-xs text-sky-200" data-testid="payload-shape">
                  {maskedShape(r.fieldsReturned)}
                </pre>
                {r.fieldsStripped.length > 0 && (
                  <div className="mt-2">
                    <div className="mb-1 text-sm text-slate-300">{t('lane.strippedTitle')}</div>
                    <div className="flex flex-wrap gap-1">
                      {r.fieldsStripped.map((f) => (
                        <span key={f} className="rounded bg-red-500/20 px-2 py-0.5 text-sm text-red-300 line-through">
                          {label(f)}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </>
            ) : r.fieldsSent.length > 0 ? (
              <>
                <div className="mb-1 text-sm text-slate-300">{t('lane.payloadSent', { member: t(`membersShort.${from}`) })}</div>
                <pre className="overflow-x-auto rounded-lg bg-black/50 p-3 font-mono text-xs text-sky-200" data-testid="payload-shape">
                  {maskedShape(r.fieldsSent)}
                </pre>
              </>
            ) : (
              <div className="text-sm text-slate-400">{t('lane.payloadNone')}</div>
            )}
            <div className="mt-1 text-xs text-slate-500">{t('lane.payloadNote')}</div>
          </Section>

          <Section
            title={
              <span className="inline-flex items-center gap-1.5">
                <Link2 className="size-4" /> {t('lane.chain')}
              </span>
            }
          >
            {r.chain ? (
              <div className="space-y-1 rounded-lg bg-black/40 p-3 text-sm" data-testid="chain-entry">
                <div className="font-semibold">{t('lane.chainEntry', { seq: r.chain.seq })}</div>
                <div className="font-mono text-xs text-slate-400">
                  {t('lane.prevHash')}: {short(r.chain.prevHash)}
                </div>
                <div className="font-mono text-xs text-slate-200">
                  {t('lane.thisHash')}: {short(r.chain.hash)}
                </div>
                <div className={cx('font-semibold', r.chain.verified ? 'text-emerald-400' : 'text-red-400')}>{r.chain.verified ? t('lane.verified') : t('lane.notVerified')}</div>
              </div>
            ) : (
              <div className="text-sm text-slate-400">{t('lane.noChain')}</div>
            )}
            {chain.data && (
              <div className={cx('mt-2 text-sm font-semibold', chain.data.intact ? 'text-emerald-400' : 'text-red-400')} data-testid="chain-status">
                {chain.data.intact ? t('lane.chainIntact', { n: chain.data.entries }) : t('lane.chainBroken', { seq: chain.data.brokenAtSeq })}
              </div>
            )}
          </Section>
        </div>
      )}
    </motion.aside>
  );
}
