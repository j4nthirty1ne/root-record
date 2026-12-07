import { useQuery } from '@tanstack/react-query';
import { call, inst, type I } from '../api/client';

export type Area = I['AdminAreaDto'];

/** Codes of a village and its parents (empty strings while the clerk is still choosing). */
export interface AreaChainValue {
  provinceCode: string;
  districtCode: string;
  communeCode: string;
  villageCode: string;
}

export const EMPTY_CHAIN: AreaChainValue = { provinceCode: '', districtCode: '', communeCode: '', villageCode: '' };

/** Children of an area for a cascading dropdown; `parent` undefined = provinces, null = nothing chosen yet. */
export function useAreaChildren(parent: string | null | undefined) {
  return useQuery({
    queryKey: ['areas', parent ?? 'provinces'],
    queryFn: () => call(inst.GET('/moi/admin-areas', { params: { query: parent ? { parent } : {} } })),
    enabled: parent !== null && parent !== '',
    staleTime: Infinity,
  });
}

/** One area with its parents (province first). */
export function useAreaPath(code: string | null | undefined) {
  return useQuery({
    queryKey: ['area', code],
    queryFn: () => call(inst.GET('/moi/admin-areas/{code}', { params: { path: { code: code! } } })),
    enabled: !!code,
    staleTime: Infinity,
    retry: false,
  });
}

export function chainFromPath(path: Area[]): AreaChainValue {
  const at = (level: string) => path.find((a) => a.level === level)?.code ?? '';
  return { provinceCode: at('PROVINCE'), districtCode: at('DISTRICT'), communeCode: at('COMMUNE'), villageCode: at('VILLAGE') };
}

/** Khmer name first, then the Latin name; the code when the source list has no name. */
export function areaLabel(a: Pick<Area, 'code' | 'nameKh' | 'nameEn'>): string {
  if (!a.nameKh && !a.nameEn) return `(${a.code})`;
  return a.nameKh && a.nameEn ? `${a.nameKh} · ${a.nameEn}` : a.nameKh || a.nameEn;
}
