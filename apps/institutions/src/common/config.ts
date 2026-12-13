import { MemberCode, optionalEnv, requireEnv } from '@rr/shared';

export const instConfig = {
  port: () => Number(optionalEnv('INSTITUTIONS_PORT', '4100')),
  databaseUrl: () => requireEnv('DATABASE_URL'),
  gatewayUrl: () => optionalEnv('GATEWAY_URL', 'http://localhost:4000'),
  institutionsUrl: () => optionalEnv('INSTITUTIONS_URL', 'http://localhost:4100'),
  gatewayPublicKey: () => requireEnv('GATEWAY_PUBLIC_KEY'),
  memberApiKey: (m: MemberCode) => requireEnv(`MEMBER_KEY_${m}`),
  demoProbes: () => optionalEnv('DEMO_PROBES', 'false') === 'true',
  /** CamDX Hackathon sandbox API (read-only, fictional): the team token stays here, on the server, never in the browser. */
  sandboxUrl: () => optionalEnv('SANDBOX_API_URL', 'https://sbh-api.tsc.gov.kh').replace(/\/+$/, ''),
  sandboxToken: () => optionalEnv('SANDBOX_API_TOKEN', '').trim(),
};
