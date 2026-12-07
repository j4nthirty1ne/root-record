import { useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { call, gw, type G } from '../api/client';
import { GATEWAY_URL, IS_EMBEDDED, SUPABASE_ANON_KEY, SUPABASE_URL } from '../lib/env';

export type FeedRow = G['FeedRowDto'];
export type LiveStatus = 'connecting' | 'live' | 'polling' | 'offline';
type Listener = (row: FeedRow) => void;

interface Ctx {
  rows: FeedRow[];
  status: LiveStatus;
  transport: 'sse' | 'supabase' | 'relay';
  subscribe: (fn: Listener) => () => void;
  refreshAll: () => void;
}

const ExchangeContext = createContext<Ctx | null>(null);
const CHANNEL = 'rr-exchange';
type RelayMsg = { kind: 'feed'; row: FeedRow } | { kind: 'reset' } | { kind: 'status'; status: LiveStatus };

/** Supabase Realtime delivers snake_case DB columns. */
function fromDb(r: Record<string, unknown>): FeedRow {
  return {
    id: String(r.id),
    requestId: String(r.request_id),
    kind: String(r.kind) as FeedRow['kind'],
    clientMember: String(r.client_member),
    providerMember: String(r.provider_member),
    service: String(r.service),
    subjectMasked: (r.subject_masked as string | null) ?? null,
    fieldsReturned: (r.fields_returned as string[]) ?? [],
    fieldsStripped: (r.fields_stripped as string[]) ?? [],
    fieldsSent: (r.fields_sent as string[]) ?? [],
    signed: Boolean(r.signed),
    consentIdShort: (r.consent_id_short as string | null) ?? null,
    purpose: (r.purpose as string | null) ?? null,
    status: String(r.status),
    detail: (r.detail as string | null) ?? null,
    httpStatus: Number(r.http_status),
    createdAt: String(r.created_at),
  };
}

/**
 * Live feed of the (masked) CamDX exchange.
 *  - top-level window: Supabase Realtime if configured, else the gateway SSE stream, else polling;
 *  - iframes (presenter split view): receive the parent's stream over a BroadcastChannel so the
 *    browser's 6-connections-per-host limit is never hit; fall back to their own stream if no relay.
 * Every new row invalidates queries whose key starts with 'live', so screens update by themselves.
 */
export function ExchangeProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [rows, setRows] = useState<FeedRow[]>([]);
  const [status, setStatus] = useState<LiveStatus>('connecting');
  const [transport, setTransport] = useState<Ctx['transport']>(IS_EMBEDDED ? 'relay' : SUPABASE_URL ? 'supabase' : 'sse');
  const listeners = useRef(new Set<Listener>());
  const seen = useRef(new Set<string>());
  const invalidateTimer = useRef<number | null>(null);

  const refreshAll = useCallback(() => void qc.invalidateQueries({ queryKey: ['live'] }), [qc]);

  const scheduleInvalidate = useCallback(() => {
    if (invalidateTimer.current) return;
    invalidateTimer.current = window.setTimeout(() => {
      invalidateTimer.current = null;
      refreshAll();
    }, 250);
  }, [refreshAll]);

  const ingest = useCallback(
    (row: FeedRow, notify = true) => {
      if (seen.current.has(row.id)) return false;
      seen.current.add(row.id);
      setRows((cur) => [row, ...cur].slice(0, 200));
      if (notify) {
        listeners.current.forEach((fn) => fn(row));
        scheduleInvalidate();
      }
      return true;
    },
    [scheduleInvalidate],
  );

  const reset = useCallback(() => {
    seen.current.clear();
    setRows([]);
    void qc.invalidateQueries();
  }, [qc]);

  // Initial history (not animated).
  useEffect(() => {
    call(gw.GET('/exchange/feed', { params: { query: { limit: 100 } } }))
      .then((list) => [...list].reverse().forEach((r) => ingest(r, false)))
      .catch(() => setStatus('offline'));
  }, [ingest]);

  useEffect(() => {
    let bc: BroadcastChannel | null = null;
    try {
      bc = new BroadcastChannel(CHANNEL);
    } catch {
      bc = null;
    }
    const cleanups: (() => void)[] = [];
    let pollTimer: number | null = null;

    const startPolling = () => {
      if (pollTimer) return;
      setStatus('polling');
      pollTimer = window.setInterval(() => {
        call(gw.GET('/exchange/feed', { params: { query: { limit: 50 } } }))
          .then((list) => {
            [...list].reverse().forEach((r) => ingest(r));
            refreshAll(); // polling mode: refresh screens regularly too
          })
          .catch(() => setStatus('offline'));
      }, 3000);
    };
    const stopPolling = () => {
      if (pollTimer) window.clearInterval(pollTimer);
      pollTimer = null;
    };

    const relay = (msg: RelayMsg) => {
      try {
        bc?.postMessage(msg);
      } catch {
        /* ignore */
      }
    };

    const connectOwn = () => {
      if (SUPABASE_URL && SUPABASE_ANON_KEY) {
        setTransport('supabase');
        void import('@supabase/supabase-js').then(({ createClient }) => {
          const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
          const ch = sb
            .channel('exchange-feed')
            .on('postgres_changes', { event: 'INSERT', schema: 'gateway', table: 'exchange_feed' }, (p) => {
              const row = fromDb(p.new as Record<string, unknown>);
              if (ingest(row)) relay({ kind: 'feed', row });
            })
            .subscribe((s) => {
              if (s === 'SUBSCRIBED') {
                stopPolling();
                setStatus('live');
                relay({ kind: 'status', status: 'live' });
              } else if (s === 'CHANNEL_ERROR' || s === 'TIMED_OUT' || s === 'CLOSED') startPolling();
            });
          cleanups.push(() => void sb.removeChannel(ch));
        });
        return;
      }
      setTransport('sse');
      const es = new EventSource(`${GATEWAY_URL}/exchange/stream`);
      es.onopen = () => {
        stopPolling();
        setStatus('live');
        relay({ kind: 'status', status: 'live' });
      };
      es.addEventListener('feed', (e) => {
        const row = JSON.parse((e as MessageEvent<string>).data) as FeedRow;
        if (ingest(row)) relay({ kind: 'feed', row });
      });
      es.addEventListener('reset', () => {
        reset();
        relay({ kind: 'reset' });
      });
      es.addEventListener('ping', () => relay({ kind: 'status', status: 'live' }));
      es.onerror = () => {
        startPolling(); // EventSource keeps retrying; poll meanwhile
        relay({ kind: 'status', status: 'polling' });
      };
      cleanups.push(() => es.close());
    };

    if (IS_EMBEDDED && bc) {
      // Use the presenter's stream; if nobody relays within 20 s, open our own.
      let lastHeard = Date.now();
      setStatus('live');
      bc.onmessage = (ev: MessageEvent<RelayMsg>) => {
        lastHeard = Date.now();
        const m = ev.data;
        if (m.kind === 'feed') ingest(m.row);
        else if (m.kind === 'reset') reset();
        else if (m.kind === 'status') setStatus(m.status);
      };
      const watchdog = window.setInterval(() => {
        if (Date.now() - lastHeard > 20_000) {
          window.clearInterval(watchdog);
          if (bc) bc.onmessage = null;
          connectOwn();
        }
      }, 5000);
      cleanups.push(() => window.clearInterval(watchdog));
    } else {
      connectOwn();
    }

    return () => {
      cleanups.forEach((c) => c());
      stopPolling();
      bc?.close();
    };
  }, [ingest, refreshAll, reset]);

  const subscribe = useCallback((fn: Listener) => {
    listeners.current.add(fn);
    return () => void listeners.current.delete(fn);
  }, []);

  const value = useMemo(() => ({ rows, status, transport, subscribe, refreshAll }), [rows, status, transport, subscribe, refreshAll]);
  return <ExchangeContext.Provider value={value}>{children}</ExchangeContext.Provider>;
}

export function useExchange(): Ctx {
  const c = useContext(ExchangeContext);
  if (!c) throw new Error('ExchangeProvider missing');
  return c;
}

/** Polling interval for 'live' queries: none while the stream is up, 4 s otherwise. */
export function useLiveInterval(): number | false {
  return useExchange().status === 'live' ? false : 4000;
}
