import { useQuery } from '@tanstack/react-query';
import { call, inst } from '../api/client';

/** Bearer header for a CamDigiKey session token. */
export const cdkAuth = (token: string) => ({ authorization: `Bearer ${token}` });
/** openapi-fetch params carrying the CamDigiKey session. */
export const cdkHeader = (token: string) => ({ header: cdkAuth(token) });

/**
 * CamDigiKey session per demo user, for the CamDigiKey phone (so a parent phone and a teen phone can sit side by side).
 * The citizen portal has its own session (lib/portal.ts), made from a one-time CamDigiKey identity assertion.
 */
export function useCdkSession(userId: string | null) {
  return useQuery({
    queryKey: ['session', userId],
    enabled: !!userId,
    staleTime: Infinity,
    queryFn: async () => {
      const key = `cdk:${userId}`;
      try {
        const cached = sessionStorage.getItem(key);
        if (cached) {
          await call(inst.GET('/camdigikey/me', { params: cdkHeader(cached) }));
          return cached;
        }
      } catch {
        /* expired or storage unavailable → log in again */
      }
      const r = await call(inst.POST('/camdigikey/login', { body: { userId: userId! } }));
      try {
        sessionStorage.setItem(key, r.sessionToken);
      } catch {
        /* ignore */
      }
      return r.sessionToken;
    },
  });
}

/** Forget a stored session (after a demo reset wiped the sessions). */
export function forgetCdkSession(userId: string) {
  try {
    sessionStorage.removeItem(`cdk:${userId}`);
  } catch {
    /* ignore */
  }
}
