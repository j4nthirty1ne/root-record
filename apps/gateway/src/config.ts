import { optionalEnv, requireEnv } from '@rr/shared';

export interface GatewayConfig {
  port: number;
  databaseUrl: string;
  gatewayPrivateKey: string;
  /** Verifies consent tokens: the citizen portal collects consent and signs them. */
  portalPublicKey: string;
  outboxIntervalMs: number;
  maxDeliveryAttempts: number;
}

let cached: GatewayConfig | null = null;

export function gatewayConfig(): GatewayConfig {
  cached ??= {
    port: Number(optionalEnv('GATEWAY_PORT', '4000')),
    databaseUrl: requireEnv('DATABASE_URL'),
    gatewayPrivateKey: requireEnv('GATEWAY_PRIVATE_KEY'),
    portalPublicKey: requireEnv('PORTAL_PUBLIC_KEY'),
    outboxIntervalMs: Number(optionalEnv('OUTBOX_INTERVAL_MS', '1000')),
    maxDeliveryAttempts: 6,
  };
  return cached;
}
