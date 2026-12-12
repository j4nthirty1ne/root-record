import { useQuery } from '@tanstack/react-query';
import { call, inst, type I } from '../api/client';
import { cdkHeader } from './camdigikey';

/** openapi-fetch params carrying the portal session (the portal's own, not a CamDigiKey session). */
export const portalHeader = (token: string) => ({ header: { authorization: `Bearer ${token}` } });

export interface PortalSession {
  token: string;
  user: I['PortalUserDto'];
}

const key = (userId: string) => `portal:${userId}`;

export function storePortalSession(s: PortalSession) {
  try {
    sessionStorage.setItem(key(s.user.id), s.token);
  } catch {
    /* ignore */
  }
}

/** Forget a stored portal session (sign-out, or after a demo reset wiped the sessions). */
export function forgetPortalSession(userId: string) {
  try {
    sessionStorage.removeItem(key(userId));
  } catch {
    /* ignore */
  }
}

/** Exchange a CamDigiKey identity assertion for a portal session. */
export async function openPortalSession(assertion: string): Promise<PortalSession> {
  const r = await call(inst.POST('/portal/sessions', { body: { assertion } }));
  const s = { token: r.sessionToken, user: r.user };
  storePortalSession(s);
  return s;
}

/**
 * Demo shortcut for Login with CamDigiKey (picker and presenter): sign in to CamDigiKey as the demo user, ask it for
 * an identity assertion, and open a portal session with it. The QR flow does the same with the phone in between.
 */
export async function signInWithCamDigiKey(userId: string): Promise<PortalSession> {
  const cdk = await call(inst.POST('/camdigikey/login', { body: { userId } }));
  const { identityAssertion } = await call(inst.POST('/camdigikey/me/identity-assertion', { params: cdkHeader(cdk.sessionToken) }));
  return openPortalSession(identityAssertion);
}

/**
 * Demo shortcut for "confirm with CamDigiKey": a fresh identity assertion for the demo user (single use, two
 * minutes). The portal sends its id to MoI as the informant's confirmation. The QR flow gets one from the phone.
 */
export async function camDigiKeyAssertion(userId: string): Promise<string> {
  const cdk = await call(inst.POST('/camdigikey/login', { body: { userId } }));
  const { identityAssertion } = await call(inst.POST('/camdigikey/me/identity-assertion', { params: cdkHeader(cdk.sessionToken) }));
  return identityAssertion;
}

/** The portal session of a demo user: the stored one if it still works, else a new sign-in with CamDigiKey. */
export async function portalSession(userId: string): Promise<PortalSession> {
  try {
    const cached = sessionStorage.getItem(key(userId));
    if (cached) return { token: cached, user: await call(inst.GET('/portal/me', { params: portalHeader(cached) })) };
  } catch {
    /* expired, wiped by a reset, or storage unavailable → sign in again */
  }
  return signInWithCamDigiKey(userId);
}

export function usePortalSession(userId: string | null) {
  return useQuery({
    queryKey: ['portal-session', userId],
    enabled: !!userId,
    staleTime: Infinity,
    queryFn: () => portalSession(userId!),
  });
}
