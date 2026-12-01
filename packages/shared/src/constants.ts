/** CamDX (X-Road style) identifiers used by every member. */
export const XROAD_INSTANCE = 'CAMBODIA';
export const MEMBER_CLASS = 'GOV';

export enum MemberCode {
  MOH = 'MOH',
  MOI = 'MOI',
  CAMDIGIKEY = 'CAMDIGIKEY',
  MOEYS = 'MOEYS',
  GDI = 'GDI',
  PASSPORT = 'PASSPORT',
}

export const ALL_MEMBER_CODES = Object.values(MemberCode);

/** Each member exposes exactly one subsystem in this prototype. */
export const MEMBER_SUBSYSTEM: Record<MemberCode, string> = {
  [MemberCode.MOH]: 'BIRTH_NOTIFY',
  [MemberCode.MOI]: 'CIVIL_REGISTRY',
  [MemberCode.CAMDIGIKEY]: 'CONSENT',
  [MemberCode.MOEYS]: 'SIS',
  [MemberCode.GDI]: 'ID_REGISTRY',
  [MemberCode.PASSPORT]: 'PASSPORT_REGISTRY',
};

/** Client identity the gateway uses when it pushes events to subscribers. */
export const GATEWAY_EVENTS_CLIENT = `${XROAD_INSTANCE}/${MEMBER_CLASS}/GATEWAY/EVENTS`;

export const ServiceCode = {
  createDraft: 'createDraft',
  getRecord: 'getRecord',
  getGuardians: 'getGuardians',
  lookupParent: 'lookupParent',
  getChildren: 'getChildren',
  confirmRegistration: 'confirmRegistration',
  createConsentRequest: 'createConsentRequest',
  getConsentToken: 'getConsentToken',
} as const;

/** Display names (English) for dashboards and logs. */
export const MEMBER_NAMES: Record<string, string> = {
  MOH: 'Ministry of Health',
  MOI: 'Ministry of Interior — Civil Registration',
  CAMDIGIKEY: 'CamDigiKey',
  MOEYS: 'Ministry of Education, Youth and Sport',
  GDI: 'General Department of Identification',
  PASSPORT: 'Passport Office',
  GATEWAY: 'CamDX Gateway',
};

/** HTTP header names (lower-case, as Node exposes them). */
export const H = {
  client: 'x-road-client',
  requestId: 'x-road-request-id',
  timestamp: 'x-road-timestamp',
  /** Gateway signature over the response it returns to a client. */
  responseSignature: 'x-road-signature',
  /** Gateway signature over a request it forwards to a provider. */
  gatewaySignature: 'x-gateway-signature',
  consent: 'x-consent-token',
  authorization: 'authorization',
} as const;

export interface ClientId {
  instance: string;
  memberClass: string;
  member: string;
  subsystem: string;
}

export function formatClientId(member: string, subsystem: string): string {
  return `${XROAD_INSTANCE}/${MEMBER_CLASS}/${member}/${subsystem}`;
}

export function parseClientId(value: string | undefined | null): ClientId | null {
  if (!value) return null;
  const parts = value.split('/');
  if (parts.length !== 4 || parts.some((p) => p.length === 0)) return null;
  const [instance, memberClass, member, subsystem] = parts as [string, string, string, string];
  return { instance, memberClass, member, subsystem };
}

/** Cambodia local time (ICT, UTC+7) — used for "date of birth" boundaries. */
export const ICT_OFFSET_MINUTES = 7 * 60;
