import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import { CAMDIGIKEY_KYC, KYC_ENDPOINTS } from '@rr/shared';

const EXTENSION = 'Root Record extension (not part of the real CamDigiKey API).';
export const ASSUMED = 'Assumed contract — to confirm with the ministry.';

/** Tag descriptions: say plainly which contracts are mirrored from a published API and which are assumed. */
const TAGS: Array<{ name: string; description: string }> = [
  { name: 'moh', description: `MoH birth notifications. ${ASSUMED}` },
  { name: 'moi-registry', description: `MoI civil registry (birth record owner). ${ASSUMED}` },
  { name: 'verify', description: `Public certificate check (QR). ${ASSUMED}` },
  {
    name: 'camdigikey-kyc',
    description: 'CamDigiKey KYC — mirrors the published API (/r1/CAMBODIA/GOV/CAMDX-20201222/CAMDIGIKEY_KYC/{info-v2.1 | info-face-v2.1 | ocr-idcard-v2.1}).',
  },
  { name: 'camdigikey-app', description: `CamDigiKey app: identity only (account from an ID card, sign-in, digital ID card, Login with CamDigiKey and identity assertions). ${EXTENSION}` },
  {
    name: 'portal',
    description: `Citizen portal (a CamDX member): sign in with a CamDigiKey identity assertion, approvals, birth confirmations, birth certificate requests, own records. ${ASSUMED}`,
  },
  { name: 'portal-consent', description: `Consent requests and portal-signed consent tokens (the citizen portal collects consent; CamDigiKey takes no part). ${ASSUMED}` },
  { name: 'moeys-school', description: `MoEYS school enrolment. ${ASSUMED}` },
  { name: 'gdi-id', description: 'GDI national ID applications (prototype).' },
  { name: 'passport', description: 'Passport applications (prototype).' },
  { name: 'commune-police', description: `Commune administrative police post (ប៉ុស្តិ៍នគរបាលរដ្ឋបាល): family books and residence books. ${ASSUMED}` },
  { name: 'admin', description: 'Demo tooling.' },
  { name: 'health', description: 'Liveness.' },
];

export function buildOpenApi(app: INestApplication): OpenAPIObject {
  const builder = new DocumentBuilder()
    .setTitle('Root Record — institution mocks')
    .setDescription(
      'MOH, MOI civil registry (birth record owner), CamDigiKey (identity only: KYC mirror + sign-in extension), citizen portal (consent and online services), MOEYS school, GDI national ID, Passport, ' +
        'commune police (family books). ' +
        'Endpoints marked [gateway only] reject calls that do not carry a CamDX gateway signature. ' +
        'Only the CamDigiKey KYC endpoints follow a published API; the other contracts are assumptions to confirm with each ministry.',
    )
    .setVersion('0.3.0')
    .addBearerAuth()
    .addApiKey({ type: 'apiKey', in: 'header', name: 'X-Gateway-Signature' }, 'gateway-signature');
  for (const t of TAGS) builder.addTag(t.name, t.description);
  return SwaggerModule.createDocument(app, builder.build(), { operationIdFactory: (controller, method) => `${controller.replace(/Controller$/, '')}_${method}` });
}

/** One file per mock service with no public spec (plus the KYC mirror, for reference). */
export const SPLIT: Array<{ file: string; title: string; tags: string[]; status: 'assumed' | 'mirrors-published-api' }> = [
  { file: 'moi-civil-registry.json', title: 'MoI civil registry (mock)', tags: ['moi-registry'], status: 'assumed' },
  { file: 'moh.json', title: 'MoH birth notifications (mock)', tags: ['moh'], status: 'assumed' },
  { file: 'portal.json', title: 'Citizen portal (mock)', tags: ['portal', 'portal-consent'], status: 'assumed' },
  { file: 'moeys.json', title: 'MoEYS school enrolment (mock)', tags: ['moeys-school'], status: 'assumed' },
  { file: 'commune-police.json', title: 'Commune police family books (mock)', tags: ['commune-police'], status: 'assumed' },
  { file: 'verify.json', title: 'Certificate verification (mock)', tags: ['verify'], status: 'assumed' },
  { file: 'camdigikey-kyc.json', title: 'CamDigiKey KYC (mock of the published API)', tags: ['camdigikey-kyc'], status: 'mirrors-published-api' },
];

/** The KYC file lists the three published CamDX paths instead of the mock's internal `/camdigikey/kyc/{endpoint}`. */
function kycPublishedPaths(paths: OpenAPIObject['paths']): OpenAPIObject['paths'] {
  const internal = paths['/camdigikey/kyc/{endpoint}'];
  if (!internal?.post) return paths;
  const { parameters = [], ...post } = internal.post;
  const rest = parameters.filter((p) => !('name' in p) || p.name !== 'endpoint');
  return Object.fromEntries(
    KYC_ENDPOINTS.map((endpoint) => [
      `/r1/CAMBODIA/GOV/${CAMDIGIKEY_KYC.member}/${CAMDIGIKEY_KYC.subsystem}/${endpoint}`,
      { post: { ...post, operationId: `kyc_${endpoint.replace(/[^a-z0-9]/gi, '_')}`, summary: `CamDigiKey KYC ${endpoint}`, parameters: rest } },
    ]),
  );
}

/** Every `#/components/schemas/X` reachable from `node`. */
function collectRefs(node: unknown, schemas: Record<string, unknown>, seen: Set<string>): void {
  if (Array.isArray(node)) return node.forEach((n) => collectRefs(n, schemas, seen));
  if (!node || typeof node !== 'object') return;
  for (const [k, v] of Object.entries(node)) {
    if (k === '$ref' && typeof v === 'string' && v.startsWith('#/components/schemas/')) {
      const name = v.slice('#/components/schemas/'.length);
      if (!seen.has(name)) {
        seen.add(name);
        collectRefs(schemas[name], schemas, seen);
      }
    } else collectRefs(v, schemas, seen);
  }
}

/** The operations of `tags` only, with just the schemas they use. */
export function splitOpenApi(doc: OpenAPIObject, part: (typeof SPLIT)[number]): OpenAPIObject {
  const paths: OpenAPIObject['paths'] = {};
  for (const [path, item] of Object.entries(doc.paths)) {
    const kept = Object.fromEntries(
      Object.entries(item).filter(([, op]) => Array.isArray((op as { tags?: string[] })?.tags) && (op as { tags: string[] }).tags.some((t) => part.tags.includes(t))),
    );
    if (Object.keys(kept).length) paths[path] = kept;
  }
  const all = (doc.components?.schemas ?? {}) as Record<string, unknown>;
  const used = new Set<string>();
  collectRefs(paths, all, used);
  const assumed = part.status === 'assumed';
  const outPaths = assumed ? paths : kycPublishedPaths(paths);
  return {
    ...doc,
    info: {
      ...doc.info,
      title: part.title,
      description: assumed
        ? `${ASSUMED} This contract is what the Root Record prototype assumes; no public specification exists. Field names and paths may change once confirmed.`
        : 'Mirrors the published CamDigiKey KYC API (paths, request fields, response wrapper). Error codes other than 0 are assumptions; image inputs are not modelled.',
      ...({ 'x-contract-status': part.status } as object),
    },
    tags: (doc.tags ?? []).filter((t) => part.tags.includes(t.name)),
    paths: outPaths,
    components: { ...doc.components, schemas: Object.fromEntries([...used].sort().map((n) => [n, all[n]])) as never },
  };
}
