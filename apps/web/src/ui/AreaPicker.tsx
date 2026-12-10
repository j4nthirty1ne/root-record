import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { EMPTY_CHAIN, areaLabel, chainFromPath, useAreaChildren, useAreaPath, type AreaChainValue } from '../lib/areas';
import { Select } from './ui';

const LEVELS = [
  { key: 'provinceCode', label: 'fields.province' },
  { key: 'districtCode', label: 'fields.district' },
  { key: 'communeCode', label: 'fields.commune' },
  { key: 'villageCode', label: 'fields.village' },
] as const;

/**
 * Province → district → commune → village dropdowns from the Ministry of Planning 2023 list (Khmer names first).
 * Controlled by the village code; a half-finished choice stays inside the picker and reports villageCode ''.
 */
export function VillagePicker({
  villageCode,
  onChange,
  disabled,
  label,
  compact,
}: {
  villageCode: string | null | undefined;
  onChange: (next: AreaChainValue) => void;
  disabled?: boolean;
  label?: string;
  /** One row of four small selects, Khmer names only (the hospital form). */
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const path = useAreaPath(villageCode);
  const [sel, setSel] = useState<AreaChainValue>(EMPTY_CHAIN);

  // Follow the stored village code (also after a save or a presenter edit).
  useEffect(() => {
    if (villageCode && villageCode !== sel.villageCode && path.data) setSel(chainFromPath(path.data.path));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [villageCode, path.data]);

  const options = [
    useAreaChildren(undefined),
    useAreaChildren(sel.provinceCode || null),
    useAreaChildren(sel.districtCode || null),
    useAreaChildren(sel.communeCode || null),
  ];

  const pick = (i: number, code: string) => {
    const next = { ...sel, [LEVELS[i].key]: code };
    for (const l of LEVELS.slice(i + 1)) next[l.key] = '';
    setSel(next);
    onChange(next);
  };

  return (
    <div className={compact ? 'grid grid-cols-4 gap-1.5' : 'grid grid-cols-2 gap-2 lg:grid-cols-4'} role="group" aria-label={label}>
      {LEVELS.map((l, i) => (
        <Select
          key={l.key}
          value={sel[l.key]}
          onChange={(e) => pick(i, e.target.value)}
          disabled={disabled || (i > 0 && !sel[LEVELS[i - 1].key])}
          aria-label={label ? `${label}: ${t(l.label)}` : t(l.label)}
          title={options[i].data?.find((a) => a.code === sel[l.key]) ? areaLabel(options[i].data!.find((a) => a.code === sel[l.key])!) : t(l.label)}
          className={compact ? 'min-w-0 px-1.5 py-1.5 text-sm' : undefined}
          lang="km"
        >
          <option value="">{t(l.label)}</option>
          {options[i].data?.map((a) => (
            <option key={a.code} value={a.code}>
              {compact ? a.nameKh || a.nameEn || a.code : areaLabel(a)}
            </option>
          ))}
        </Select>
      ))}
    </div>
  );
}

/** Village, commune, district, province of a code (Khmer first), e.g. for the hospital location. */
export function AreaName({ code }: { code: string | null | undefined }) {
  const path = useAreaPath(code);
  if (!code) return <>—</>;
  if (!path.data) return <>{code}</>;
  return (
    <>
      {[...path.data.path]
        .reverse()
        .map((a) => a.nameKh || a.nameEn || a.code)
        .join(', ')}{' '}
      <span className="font-mono text-xs opacity-70">({code})</span>
    </>
  );
}
