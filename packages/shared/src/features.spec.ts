import { familyBookEnabled, features } from './features';

describe('feature flags', () => {
  const saved = process.env.FEATURE_FAMILY_BOOK;
  afterEach(() => {
    process.env.FEATURE_FAMILY_BOOK = saved ?? '';
  });

  it('the family book is off unless FEATURE_FAMILY_BOOK turns it on (the MVP)', () => {
    for (const v of ['', 'false', '0', 'no', 'off', 'maybe']) {
      process.env.FEATURE_FAMILY_BOOK = v;
      expect(familyBookEnabled()).toBe(false);
    }
    for (const v of ['true', 'TRUE', '1', 'yes', 'on', ' true ']) {
      process.env.FEATURE_FAMILY_BOOK = v;
      expect(features().familyBook).toBe(true);
    }
  });

  it('the CamDX sandbox import is on only with SANDBOX_ENABLED and a token', () => {
    const env = { enabled: process.env.SANDBOX_ENABLED, token: process.env.SANDBOX_API_TOKEN };
    try {
      process.env.SANDBOX_ENABLED = 'true';
      process.env.SANDBOX_API_TOKEN = '';
      expect(features().camdxSandbox).toBe(false);
      process.env.SANDBOX_API_TOKEN = 'camdx_test';
      expect(features().camdxSandbox).toBe(true);
      process.env.SANDBOX_ENABLED = 'false';
      expect(features().camdxSandbox).toBe(false);
    } finally {
      process.env.SANDBOX_ENABLED = env.enabled ?? '';
      process.env.SANDBOX_API_TOKEN = env.token ?? '';
    }
  });
});
