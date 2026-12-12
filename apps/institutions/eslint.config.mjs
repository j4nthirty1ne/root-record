import base from '../../eslint.base.mjs';

/**
 * Isolation rule: an institution module may only import shared infrastructure
 * (src/common, @rr/shared) — never another institution's module, service or Prisma client.
 * Cross-institution calls go over HTTP through the CamDX gateway.
 */
const MODULES = ['moh', 'moi-registry', 'camdigikey', 'portal', 'moeys-school', 'gdi-id', 'passport', 'commune-police'];

const restrict = (self) => ({
  files: [self ? `src/${self}/**/*.ts` : 'src/common/**/*.ts'],
  rules: {
    'no-restricted-imports': [
      'error',
      {
        patterns: MODULES.filter((m) => m !== self).map((m) => ({
          group: [`**/${m}`, `**/${m}/**`],
          message: `Isolation: ${self ?? 'common'} must not import ${m}. Call it over HTTP through the CamDX gateway.`,
        })),
      },
    ],
  },
});

export default [...base, ...MODULES.map(restrict), restrict(null)];
