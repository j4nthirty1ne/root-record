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
      expect(features()).toEqual({ familyBook: true });
    }
  });
});
