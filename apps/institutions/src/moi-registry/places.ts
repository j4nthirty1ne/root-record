import type { AdminCodes } from '@rr/shared';
import type { DraftFields } from './validation';

/**
 * Places of a new birth record from a hospital notification (MoI civil registration handbook): the child's place of
 * birth AND residence at birth are the parents' permanent residence, and the record is issued by its commune/sangkat.
 * The place of delivery (the hospital) is deliberately not an input: it never reaches the birth record.
 */
export function placesFromNotification(
  parentsResidence: AdminCodes,
): Pick<DraftFields, 'placeOfBirthCode' | 'provinceCode' | 'districtCode' | 'communeCode' | 'residenceVillageCode'> {
  return {
    placeOfBirthCode: parentsResidence.villageCode,
    provinceCode: parentsResidence.provinceCode,
    districtCode: parentsResidence.districtCode,
    communeCode: parentsResidence.communeCode,
    residenceVillageCode: parentsResidence.villageCode,
  };
}
