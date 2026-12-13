import {
  approveCheck,
  autoChecks,
  autoChecksPass,
  checkClerkEdit,
  checkParentEdit,
  clerkEditOutcome,
  notifiesRequester,
  reconfirmCheck,
  REQUEST_STATUS,
  routeCheck,
  snapshotOf,
} from './birth-request-flow';
import { placesFromNotification } from './places';

const confirmed = snapshotOf({
  lastNameKh: 'កែវ',
  firstNameKh: 'សុវណ្ណ',
  lastNameEn: 'KEO',
  firstNameEn: 'SOVANN',
  nationality: 'KHM',
  residenceVillageCode: '12010103',
  placeOfBirthCode: '12010103',
});

describe('Confirmed Flow 1: who may change what', () => {
  it('the parent may change only the child’s name', () => {
    expect(checkParentEdit(['lastNameKh', 'firstNameKh', 'lastNameEn', 'firstNameEn'], { noticeHasFather: true })).toEqual({ ok: true });
  });

  it('the parent cannot change hospital (MOH) fields: the refusal names MOH', () => {
    for (const f of ['gender', 'dob', 'birthAt', 'childGender', 'birthWeightGrams', 'placeOfDelivery']) {
      expect(checkParentEdit([f], { noticeHasFather: true })).toMatchObject({ ok: false, code: 'FIELD_OWNED_BY_MOH', owner: 'MOH', field: f });
    }
  });

  it('the parent cannot change parents’ identity (GDI) fields: the refusal names GDI', () => {
    for (const f of ['mother', 'father', 'mother.lastNameKh', 'father.dob', 'motherIdNumber']) {
      expect(checkParentEdit([f], { noticeHasFather: true })).toMatchObject({ ok: false, code: 'FIELD_OWNED_BY_GDI', owner: 'GDI' });
    }
  });

  it('the father’s ID number: only when the hospital notice has no father', () => {
    expect(checkParentEdit(['fatherIdNumber'], { noticeHasFather: false })).toEqual({ ok: true });
    expect(checkParentEdit(['fatherIdNumber'], { noticeHasFather: true })).toMatchObject({ ok: false, code: 'FIELD_OWNED_BY_MOH' });
  });

  it('anything else is not editable in this flow', () => {
    expect(checkParentEdit(['communeCode'], { noticeHasFather: true })).toMatchObject({ ok: false, code: 'FIELD_NOT_EDITABLE' });
  });

  it('the clerk cannot change MOH fields either, nor a parent who is in the GDI register', () => {
    for (const f of ['gender', 'dob', 'birthAt']) {
      expect(checkClerkEdit([f], { motherLocked: true, fatherLocked: true })).toMatchObject({ ok: false, code: 'FIELD_OWNED_BY_MOH' });
    }
    expect(checkClerkEdit(['mother'], { motherLocked: true, fatherLocked: false })).toMatchObject({ ok: false, code: 'FIELD_OWNED_BY_GDI' });
    expect(checkClerkEdit(['father'], { motherLocked: true, fatherLocked: false })).toEqual({ ok: true });
    expect(checkClerkEdit(['firstNameEn', 'residenceVillageCode'], { motherLocked: true, fatherLocked: true })).toEqual({ ok: true });
  });
});

describe('Confirmed Flow 1: submit, approve, re-confirm', () => {
  it('the parent who made the request hears about it in the portal, from the portal or the commune office', () => {
    expect(notifiesRequester('PORTAL')).toBe(true);
    expect(notifiesRequester('COMMUNE_OFFICE')).toBe(true);
    // Paper certificates and declarations (no channel) and sandbox imports keep their own path.
    expect(notifiesRequester(null)).toBe(false);
    expect(notifiesRequester('CAMDX_SANDBOX')).toBe(false);
  });

  it('submitting is the informant’s confirmation: the commune can approve right away', () => {
    // Submit stores the CamDigiKey confirmation and sets SUBMITTED; nothing else is waiting for the parent.
    expect(approveCheck(REQUEST_STATUS.SUBMITTED)).toEqual({ ok: true });
    expect(approveCheck(REQUEST_STATUS.UNSUBMITTED)).toMatchObject({ ok: false, code: 'NOT_SUBMITTED' });
  });

  it('the clerk approves without edits: registered, no second confirmation', () => {
    const outcome = clerkEditOutcome(confirmed, { ...confirmed });
    expect(outcome).toEqual({ status: REQUEST_STATUS.SUBMITTED, changes: [] });
    expect(approveCheck(outcome.status)).toEqual({ ok: true });
    expect(reconfirmCheck(outcome.status)).toMatchObject({ ok: false, code: 'NOTHING_TO_RECONFIRM' });
  });

  it('a clerk edit sends it back to the parent once, with the old → new diff', () => {
    const outcome = clerkEditOutcome(confirmed, { ...confirmed, firstNameEn: 'SOVAN' });
    expect(outcome.status).toBe(REQUEST_STATUS.RECONFIRM);
    expect(outcome.changes).toEqual([{ field: 'firstNameEn', old: 'SOVANN', new: 'SOVAN' }]);
    expect(approveCheck(outcome.status)).toMatchObject({ ok: false, code: 'AWAITING_RECONFIRMATION' });
    expect(reconfirmCheck(outcome.status)).toEqual({ ok: true });
  });

  it('a clerk who undoes the edit puts it back to SUBMITTED', () => {
    expect(clerkEditOutcome(confirmed, snapshotOf({ ...confirmed })).status).toBe(REQUEST_STATUS.SUBMITTED);
  });
});

describe('Confirmed Flow 1: notice, routing and the commune’s automatic checks', () => {
  const base = {
    notice: { found: true, version: 1, confirmedVersion: 1 },
    ids: [
      { nid: '100000006', found: true },
      { nid: '100000007', found: true },
    ],
    birthDate: '2026-12-08',
    submittedOn: '2026-12-10',
    duplicates: [] as string[],
    hasFather: true,
  };

  // The birth signal (no personal data) and the hospital's correction of its notice are tested at MOH
  // (moh/notification-payload.spec.ts); here: what MoI does with the notice it pulls.
  it('the request goes to the commune of the parents’ residence, not the hospital’s', () => {
    const places = placesFromNotification({ provinceCode: '17', districtCode: '1710', communeCode: '171002', villageCode: '17100201' });
    expect(places.communeCode).toBe('171002');
    expect(places.placeOfBirthCode).toBe('17100201');
    expect(places.residenceVillageCode).not.toBe('17100101'); // the hospital's village is not an input
  });

  it('a hospital correction after the parent confirmed fails the MOH check until the parent sees the new version', () => {
    const changed = autoChecks({ ...base, notice: { found: true, version: 2, confirmedVersion: 1 } });
    expect(changed[0]).toMatchObject({ code: 'NOTICE_VALID_AT_MOH', status: 'FAIL' });
  });

  it('more than 30 days after the birth: late registration (declaration rules)', () => {
    expect(routeCheck('2026-11-12', '2026-12-12')).toEqual({ ok: true, route: 'ONLINE_REQUEST', daysSinceBirth: 30 });
    expect(routeCheck('2026-11-11', '2026-12-12')).toEqual({ ok: false, route: 'LATE_REGISTRATION', daysSinceBirth: 31 });
  });

  it('all checks pass; the marriage lookup is skipped (no marriage register yet)', () => {
    const checks = autoChecks(base);
    expect(checks.map((c) => [c.code, c.status])).toEqual([
      ['NOTICE_VALID_AT_MOH', 'PASS'],
      ['IDS_VALID_AT_GDI', 'PASS'],
      ['WITHIN_30_DAYS', 'PASS'],
      ['NO_DUPLICATE', 'PASS'],
      ['MARRIAGE_RECORD', 'SKIPPED'],
    ]);
    expect(autoChecksPass(checks)).toBe(true);
  });

  it('each failing check blocks the approval', () => {
    const fails = [
      autoChecks({ ...base, notice: { found: false, version: null, confirmedVersion: 1 } }),
      autoChecks({ ...base, notice: { found: true, version: 2, confirmedVersion: 1 } }),
      autoChecks({ ...base, ids: [{ nid: '100000006', found: false }] }),
      autoChecks({ ...base, submittedOn: '2027-01-20' }),
      autoChecks({ ...base, duplicates: ['1760895687'] }),
    ];
    for (const checks of fails) expect(autoChecksPass(checks)).toBe(false);
  });
});
