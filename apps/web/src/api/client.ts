import createClient from 'openapi-fetch';
import { GATEWAY_URL, INST_URL } from '../lib/env';
import type { components as GwComponents, paths as GwPaths } from './gateway';
import type { components as InstComponents, paths as InstPaths } from './institutions';

/** Typed clients generated from the Swagger specs (pnpm gen:api). */
export const gw = createClient<GwPaths>({ baseUrl: GATEWAY_URL });
export const inst = createClient<InstPaths>({ baseUrl: INST_URL });

export type I = InstComponents['schemas'];
export type G = GwComponents['schemas'];

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

type FetchResult = { data?: unknown; error?: unknown; response: Response };

/** Await an openapi-fetch call; throw ApiError (with the backend's error code) on failure. */
export async function call<P extends Promise<FetchResult>>(p: P): Promise<NonNullable<Awaited<P>['data']>> {
  let r: FetchResult;
  try {
    r = await p;
  } catch {
    throw new ApiError(0, 'NETWORK', 'Cannot reach the server');
  }
  if (!r.response.ok || r.error !== undefined) {
    const b = (r.error ?? {}) as { error?: string; message?: string; details?: unknown };
    throw new ApiError(r.response.status, b.error ?? `HTTP_${r.response.status}`, b.message ?? r.response.statusText, b.details);
  }
  return r.data as NonNullable<Awaited<P>['data']>;
}

export const isApiError = (e: unknown): e is ApiError => e instanceof ApiError;
