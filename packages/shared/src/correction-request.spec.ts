import { ALL_CORRECTION_TYPES, CorrectionType } from './records';
import { PORTAL_CORRECTION_TYPES, correctionRequestEligibility, isOpenCorrectionRequest, isPortalCorrectionType } from './correction-request';

describe('Flow 5: a correction requested in the portal', () => {
  it('only the commune clerical fixes of the person’s own details', () => {
    expect([...PORTAL_CORRECTION_TYPES].sort()).toEqual(['DATE_OF_BIRTH', 'NAME_KH_SPELLING', 'NAME_LATIN_SPELLING', 'PLACE_OF_BIRTH']);
    for (const t of PORTAL_CORRECTION_TYPES) expect(ALL_CORRECTION_TYPES).toContain(t);
    for (const t of [CorrectionType.GENDER, CorrectionType.PARENT_DETAILS, CorrectionType.REGISTRATION_ADDRESS, CorrectionType.DUPLICATE_REGISTRATION, CorrectionType.NAME_CHANGE]) {
      expect(isPortalCorrectionType(t)).toBe(false);
    }
    expect(isPortalCorrectionType('NAME_LATIN_SPELLING')).toBe(true);
  });

  it('whoever decides for the person, one open request per record', () => {
    expect(correctionRequestEligibility({ refusal: null, open: false })).toEqual({ selectable: true, reason: null });
    expect(correctionRequestEligibility({ refusal: 'SUBJECT_MUST_APPROVE', open: false }).reason).toBe('SUBJECT_MUST_APPROVE');
    expect(correctionRequestEligibility({ refusal: 'NOT_A_GUARDIAN', open: false }).reason).toBe('NOT_A_GUARDIAN');
    expect(correctionRequestEligibility({ refusal: null, open: true }).reason).toBe('ALREADY_REQUESTED');
  });

  it('open until the clerk applies or refuses it', () => {
    expect(isOpenCorrectionRequest('PENDING')).toBe(true);
    expect(isOpenCorrectionRequest('DOCUMENTS_REQUESTED')).toBe(true);
    expect(isOpenCorrectionRequest('APPLIED')).toBe(false);
    expect(isOpenCorrectionRequest('REFUSED')).toBe(false);
  });
});
