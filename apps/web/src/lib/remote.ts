import { useEffect, useRef } from 'react';

/**
 * Presenter remote control: the presenter sends a command over a BroadcastChannel and the
 * screen showing in the matching split-view pane performs it in its own UI (so the audience
 * sees the commune form react). If nobody acknowledges, the presenter falls back to calling
 * the API directly.
 */
type Msg =
  | { kind: 'cmd'; id: string; type: string; pane: string | null; payload: unknown }
  | { kind: 'ack'; id: string }
  | { kind: 'result'; id: string; ok: boolean; data?: unknown; error?: string };

const CHANNEL = 'rr-remote';
const myPane = (): string | null => new URLSearchParams(window.location.search).get('pane');

function channel(): BroadcastChannel | null {
  try {
    return new BroadcastChannel(CHANNEL);
  } catch {
    return null;
  }
}

/** Handle one remote command type outside React (e.g. pane navigation in main.tsx). Returns a cleanup. */
export function listenRemote<P>(type: string, handler: (payload: P) => Promise<unknown>): () => void {
  const bc = channel();
  if (!bc) return () => undefined;
  const done = new Set<string>();
  bc.onmessage = (ev: MessageEvent<Msg>) => {
    const m = ev.data;
    if (m.kind !== 'cmd' || m.type !== type || done.has(m.id)) return;
    if (m.pane && m.pane !== myPane()) return;
    done.add(m.id);
    bc.postMessage({ kind: 'ack', id: m.id } satisfies Msg);
    handler(m.payload as P).then(
      (data) => bc.postMessage({ kind: 'result', id: m.id, ok: true, data } satisfies Msg),
      (err: unknown) => bc.postMessage({ kind: 'result', id: m.id, ok: false, error: err instanceof Error ? err.message : String(err) } satisfies Msg),
    );
  };
  return () => bc.close();
}

export function useRemoteCommand<P>(type: string, handler: (payload: P) => Promise<unknown>): void {
  const ref = useRef(handler);
  useEffect(() => {
    ref.current = handler;
  });
  useEffect(() => listenRemote<P>(type, (p) => ref.current(p)), [type]);
}

export type RemoteResult = { handled: false } | { handled: true; ok: boolean; data?: unknown; error?: string };

export function sendRemote(type: string, payload: unknown, pane: string | null, ackTimeoutMs = 6000, resultTimeoutMs = 25_000): Promise<RemoteResult> {
  const bc = channel();
  if (!bc) return Promise.resolve({ handled: false });
  const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return new Promise((resolve) => {
    let acked = false;
    const finish = (r: RemoteResult) => {
      window.clearInterval(resend);
      window.clearTimeout(ackTimer);
      window.clearTimeout(resultTimer);
      bc.close();
      resolve(r);
    };
    bc.onmessage = (ev: MessageEvent<Msg>) => {
      const m = ev.data;
      if (m.id !== id) return;
      if (m.kind === 'ack') acked = true;
      if (m.kind === 'result') finish({ handled: true, ok: m.ok, data: m.data, error: m.error });
    };
    const post = () => bc.postMessage({ kind: 'cmd', id, type, pane, payload } satisfies Msg);
    post();
    // The pane may still be loading: resend until someone acknowledges.
    const resend = window.setInterval(() => !acked && post(), 500);
    const ackTimer = window.setTimeout(() => !acked && finish({ handled: false }), ackTimeoutMs);
    const resultTimer = window.setTimeout(() => finish({ handled: true, ok: false, error: 'timeout' }), resultTimeoutMs);
  });
}
