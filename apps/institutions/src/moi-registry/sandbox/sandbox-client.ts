import { apiError } from '../../common/api-error';
import { instConfig } from '../../common/config';

/** One sandbox call, shown to the clerk after an import (which source was asked, for what, and the answer). */
export interface SandboxCall {
  source: 'MOH' | 'MOI' | 'MOP';
  path: string;
  status: number;
  ms: number;
}

/**
 * Read-only client for the CamDX Hackathon sandbox API. The team token stays on the server (the API sends no CORS
 * headers, and a token in browser code would leak). Every call is kept in `calls`, in order.
 */
export class SandboxClient {
  readonly calls: SandboxCall[] = [];

  constructor(
    private readonly baseUrl = instConfig.sandboxUrl(),
    private readonly token = instConfig.sandboxToken(),
  ) {}

  async get<T>(path: string, query: Record<string, string | number | undefined> = {}): Promise<T> {
    const qs = new URLSearchParams(Object.entries(query).filter((e): e is [string, string | number] => e[1] !== undefined).map(([k, v]): [string, string] => [k, String(v)]));
    const full = `${path}${qs.size ? `?${qs}` : ''}`;
    const source = (path.split('/')[1] ?? '').toUpperCase() as SandboxCall['source'];
    const started = Date.now();
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${full}`, {
        headers: { authorization: `Bearer ${this.token}`, accept: 'application/json' },
        signal: AbortSignal.timeout(15_000),
      });
    } catch (e) {
      this.calls.push({ source, path: full, status: 0, ms: Date.now() - started });
      throw apiError(502, 'SANDBOX_UNAVAILABLE', `The CamDX sandbox did not answer (${(e as Error).message})`, { calls: this.calls });
    }
    this.calls.push({ source, path: full, status: res.status, ms: Date.now() - started });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      const why = res.status === 401 || res.status === 403 ? 'check SANDBOX_API_TOKEN (the team token, not the public wiki token)' : (body.message ?? res.statusText);
      throw apiError(502, 'SANDBOX_UNAVAILABLE', `CamDX sandbox ${full} → HTTP ${res.status}: ${why}`, { calls: this.calls });
    }
    return (await res.json()) as T;
  }
}
