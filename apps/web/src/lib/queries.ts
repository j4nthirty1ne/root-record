import { useQuery } from '@tanstack/react-query';
import { call, inst, type I } from '../api/client';

/** Admin areas (MOI public code list) — rarely changes. */
export function useAdminAreas() {
  return useQuery({ queryKey: ['areas'], queryFn: () => call(inst.GET('/moi/admin-areas')), staleTime: Infinity });
}

export function areaName(areas: I['AdminAreaDto'][] | undefined, code: string | null | undefined, lang: 'km' | 'en'): string {
  const a = areas?.find((x) => x.code === code);
  return a ? (lang === 'km' ? a.nameKh : a.nameEn) : (code ?? '—');
}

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
] as const;
export type CorrectionType = (typeof CORRECTION_TYPES)[number];

/** Inputs a clerk fills for each correction type (mirrors the backend CORRECTION_INPUT). */
export const CORRECTION_INPUTS: Record<CorrectionType, string[]> = {
  NAME_KH_SPELLING: ['lastNameKh', 'firstNameKh'],
  NAME_LATIN_SPELLING: ['lastNameEn', 'firstNameEn'],
  GENDER: ['gender'],
  DATE_OF_BIRTH: ['dob'],
  LUNAR_DATE_OF_BIRTH: [],
  PLACE_OF_BIRTH: ['placeOfBirthCode', 'pobVillage'],
  REGISTRATION_ADDRESS: ['provinceCode', 'districtCode', 'communeCode', 'residenceVillage'],
  PARENT_DETAILS: ['motherIdNumber', 'fatherIdNumber'],
  DUPLICATE_REGISTRATION: ['duplicateOf'],
};
