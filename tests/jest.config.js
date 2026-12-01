/** E2E suite: real HTTP against both apps, started on test ports with a dedicated test database. */
/** @type {import('jest').Config} */
module.exports = {
  rootDir: '.',
  testRegex: 'e2e/.*\\.e2e-spec\\.ts$',
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.json', diagnostics: { ignoreCodes: [151002] } }] },
  globalSetup: '<rootDir>/e2e/global-setup.ts',
  globalTeardown: '<rootDir>/e2e/global-teardown.ts',
  testEnvironment: 'node',
  testTimeout: 60_000,
};
