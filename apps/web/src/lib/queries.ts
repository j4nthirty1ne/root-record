import { useQuery } from '@tanstack/react-query';
import { call, inst } from '../api/client';

export function useDemoUsers() {
  return useQuery({ queryKey: ['live', 'demo-users'], queryFn: () => call(inst.GET('/camdigikey/demo-users')), staleTime: 60_000 });
}

export const CORRECTION_TYPES = [
  'NAME_KH_SPELLING',
  'NAME_LATIN_SPELLING',
  'GENDER',
  'DATE_OF_BIRTH',
  'LUNAR_DATE_OF_BIRTH',
  'PLACE_OF_BIRTH',
  'REGISTRATION_ADDRESS',
  'PARENT_DETAILS',
  'DUPLICATE_REGISTRATION',
  // Court only: applied with the court decision number.
  'NAME_CHANGE',
] as const;
export type CorrectionType = (typeof CORRECTION_TYPES)[number];

/** Inputs a clerk fills for each correction type (mirrors the backend CORRECTION_INPUT). */
export const CORRECTION_INPUTS: Record<CorrectionType, string[]> = {
  NAME_KH_SPELLING: ['lastNameKh', 'firstNameKh'],
  NAME_LATIN_SPELLING: ['lastNameEn', 'firstNameEn'],
  GENDER: ['gender'],
  DATE_OF_BIRTH: ['dob'],
  LUNAR_DATE_OF_BIRTH: [],
  PLACE_OF_BIRTH: ['placeOfBirthCode'],
  REGISTRATION_ADDRESS: ['provinceCode', 'districtCode', 'communeCode', 'residenceVillageCode'],
  PARENT_DETAILS: ['motherIdNumber', 'fatherIdNumber'],
  DUPLICATE_REGISTRATION: ['duplicateOf'],
  NAME_CHANGE: ['lastNameKh', 'firstNameKh', 'lastNameEn', 'firstNameEn'],
};
