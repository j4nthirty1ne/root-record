import type { FeedRow } from '../realtime/ExchangeProvider';

/** CamDX members on the live screens, with the colours of their institution screens. */
export type Member = 'MOH' | 'MOI' | 'CAMDIGIKEY' | 'PORTAL' | 'MOEYS' | 'GDI' | 'PASSPORT' | 'COMMUNE_POLICE' | 'GATEWAY';
export const MEMBERS: Member[] = ['MOH', 'MOI', 'CAMDIGIKEY', 'PORTAL', 'MOEYS', 'GDI', 'PASSPORT', 'COMMUNE_POLICE', 'GATEWAY'];
export const MEMBER_COLOR: Record<Member, string> = {
  MOH: '#0d9488',
  MOI: '#4f46e5',
  CAMDIGIKEY: '#1d4ed8',
  PORTAL: '#be123c',
  MOEYS: '#15803d',
  GDI: '#b45309',
  PASSPORT: '#be185d',
  COMMUNE_POLICE: '#9a3412',
  GATEWAY: '#0284c7',
};
/** Member codes as printed on packets and badges (keywords stay untranslated). */
export const MEMBER_CODE: Record<Member, string> = { MOH: 'MOH', MOI: 'MOI', CAMDIGIKEY: 'CamDigiKey', PORTAL: 'Portal', MOEYS: 'MoEYS', GDI: 'GDI', PASSPORT: 'Passport', COMMUNE_POLICE: 'Police', GATEWAY: 'CamDX' };
export const asMember = (m: string): Member => ((MEMBERS as string[]).includes(m) ? (m as Member) : 'GATEWAY');

const OK_STATUS = ['OK', 'DELIVERED', 'ACCEPTED'];
export const okStatus = (s: string) => OK_STATUS.includes(s);
/** A published correction.rejected is a refusal even though the event itself was accepted. */
export const isOk = (r: { status: string; detail: string | null }) => okStatus(r.status) && r.detail !== 'COURT_ORDER_REQUIRED';

/** "MOH/BIRTH_NOTIFY/findBirthNotices" → "findBirthNotices"; "EVENT x (delivery)" → "x · delivery". */
export function shortService(s: string): string {
  const ev = /^EVENT (\S+) \((\w+)\)$/.exec(s);
  if (ev) return `${ev[1]} · ${ev[2]}`;
  return s.split('/').pop() ?? s;
}

/** Service as shown on a packet: "MOH/BIRTH_NOTIFY/findBirthNotices" → "moh-birth-notify/findBirthNotices"; events → "event/record.created". */
export function laneService(s: string): string {
  const ev = /^EVENT (\S+) \((\w+)\)$/.exec(s);
  if (ev) return `event/${ev[1]}`;
  const parts = s.split('/');
  if (parts.length < 3) return s;
  const sub = `${parts[0]}-${parts[1]}`.toLowerCase().replace(/_/g, '-');
  return `${sub}/${parts.slice(2).join('/')}`;
}

/** `holder`: a holder pulling corrected fields it already holds (getRecordUpdate): no new consent, holders only. */
export type ConsentState = 'ok' | 'missing' | 'notNeeded' | 'holder';
export function consentState(r: FeedRow): ConsentState {
  if (r.consentIdShort) return 'ok';
  if (r.detail === 'CONSENT_REQUIRED' || r.detail === 'CONSENT_INVALID' || r.detail === 'CONSENT_REVOKED') return 'missing';
  if (r.service.endsWith('/getRecordUpdate')) return 'holder';
  return 'notNeeded';
}

/** Hops of a packet on the lane: 0 sender · 1 its security server · 2 CamDX · 3 receiver's security server · 4 receiver. */
export function hopsOf(r: FeedRow): { from: number; to: number; sender: Member; receiver: Member; stopsAtCamdx: boolean } {
  const sender = asMember(r.clientMember);
  const receiver = asMember(r.providerMember);
  if (r.kind === 'EVENT_PUBLISH') return { from: 0, to: 2, sender, receiver: 'GATEWAY', stopsAtCamdx: !isOk(r) };
  if (r.kind === 'EVENT_DELIVERY') return { from: 2, to: 4, sender: 'GATEWAY', receiver, stopsAtCamdx: false };
  // A request refused at CamDX never reaches the provider.
  const refusedAtCamdx = !isOk(r) && r.status !== 'UPSTREAM_ERROR';
  return { from: 0, to: refusedAtCamdx ? 2 : 4, sender, receiver, stopsAtCamdx: refusedAtCamdx };
}

/** Field paths → a nested JSON skeleton with masked values (the public screen never shows values). */
export function maskedShape(paths: readonly string[]): string {
  const out: Record<string, unknown> = {};
  for (const p of paths) {
    const [head, ...rest] = p.split('.');
    if (!head) continue;
    if (rest.length) {
      const sub = (out[head] && typeof out[head] === 'object' ? out[head] : (out[head] = {})) as Record<string, unknown>;
      sub[rest.join('.')] = '•••';
    } else {
      out[head] = '•••';
    }
  }
  return JSON.stringify(out, null, 2);
}

/** Which member a pane URL shows (to point the lane at the left or right pane). */
export function memberOfPane(url: string): Member | null {
  const p = url.split('?')[0] ?? url;
  if (p.startsWith('/hospital')) return 'MOH';
  if (p.startsWith('/commune')) return 'MOI';
  if (p.startsWith('/citizen')) return 'CAMDIGIKEY';
  if (p.startsWith('/portal')) return 'PORTAL';
  if (p.startsWith('/school')) return 'MOEYS';
  if (p.startsWith('/id-office')) return 'GDI';
  if (p.startsWith('/police')) return 'COMMUNE_POLICE';
  return null;
}
