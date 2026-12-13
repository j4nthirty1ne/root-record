/**
 * Administrative areas for the seed: province → district → commune → village.
 *
 * The official source is the Ministry of Planning 2023 list (data/admin, see SOURCE.md). Until those CSVs are
 * added and their loader is written, the seed uses the small SAMPLE list below so the demo keeps working.
 * Sample codes follow the MoP shape (2/4/6/8 digits); names and codes are illustrative.
 */
import { features, optionalEnv } from '@rr/shared';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { mergeSandboxAreas, type SbxGeoArea, type SbxList } from '../src/moi-registry/sandbox/sandbox-mapping';

export interface AdminAreaRow {
  code: string;
  type: string;
  nameKh: string;
  nameEn: string;
  parentCode: string | null;
}

type Row = [code: string, type: string, nameKh: string, nameEn: string];

/** Parent = the code without its last two digits (province codes have no parent). */
const rows = (list: Row[]): AdminAreaRow[] =>
  list.map(([code, type, nameKh, nameEn]) => ({ code, type, nameKh, nameEn, parentCode: code.length > 2 ? code.slice(0, -2) : null }));

export const SAMPLE_ADMIN_AREAS: AdminAreaRow[] = rows([
  ['12', 'PROVINCE', 'រាជធានីភ្នំពេញ', 'Phnom Penh'],
  ['1201', 'KHAN', 'ខណ្ឌចំការមន', 'Chamkar Mon'],
  ['120101', 'SANGKAT', 'សង្កាត់ទន្លេបាសាក់', 'Tonle Basak'],
  ['12010101', 'VILLAGE', 'ភូមិ១', 'Phum 1'],
  ['12010103', 'VILLAGE', 'ភូមិ៣', 'Phum 3'],
  ['120102', 'SANGKAT', 'សង្កាត់ទួលទំពូងទី១', 'Tuol Tumpung Ti Muoy'],
  ['12010204', 'VILLAGE', 'ភូមិ៤', 'Phum 4'],
  ['1202', 'KHAN', 'ខណ្ឌដូនពេញ', 'Doun Penh'],
  ['120201', 'SANGKAT', 'សង្កាត់ផ្សារថ្មីទី១', 'Phsar Thmei Ti Muoy'],
  ['12020102', 'VILLAGE', 'ភូមិ២', 'Phum 2'],
  ['120202', 'SANGKAT', 'សង្កាត់វត្តភ្នំ', 'Voat Phnum'],
  ['12020203', 'VILLAGE', 'ភូមិ៣', 'Phum 3'],
  ['12020205', 'VILLAGE', 'ភូមិ៥', 'Phum 5'],
  ['17', 'PROVINCE', 'ខេត្តសៀមរាប', 'Siem Reap'],
  ['1710', 'KRONG', 'ក្រុងសៀមរាប', 'Krong Siem Reap'],
  ['171001', 'SANGKAT', 'សង្កាត់ស្វាយដង្គំ', 'Svay Dankum'],
  ['17100101', 'VILLAGE', 'ភូមិស្វាយដង្គំ', 'Svay Dankum'],
  ['171002', 'SANGKAT', 'សង្កាត់ស្លក្រាម', 'Sla Kram'],
  ['17100201', 'VILLAGE', 'ភូមិវត្តបូព៌', 'Voat Bou'],
  ['08', 'PROVINCE', 'ខេត្តកណ្ដាល', 'Kandal'],
  ['0805', 'DISTRICT', 'ស្រុកកៀនស្វាយ', 'Kien Svay'],
  ['080510', 'COMMUNE', 'ឃុំព្រែកតាកែវ', 'Preaek Ta Kaev'],
  ['08051001', 'VILLAGE', 'ភូមិព្រែកតាកែវ', 'Preaek Ta Kaev'],
  ['0811', 'KRONG', 'ក្រុងតាខ្មៅ', 'Krong Ta Khmau'],
  ['081101', 'SANGKAT', 'សង្កាត់តាខ្មៅ', 'Ta Khmau'],
  ['08110101', 'VILLAGE', 'ភូមិតាខ្មៅ', 'Ta Khmau'],
  ['21', 'PROVINCE', 'ខេត្តតាកែវ', 'Takeo'],
  ['2108', 'KRONG', 'ក្រុងដូនកែវ', 'Krong Doun Kaev'],
  ['210801', 'SANGKAT', 'សង្កាត់រការក្នុង', 'Roka Knong'],
  ['21080101', 'VILLAGE', 'ភូមិត្រពាំងស្លា', 'Trapeang Sla'],
  ['03', 'PROVINCE', 'ខេត្តកំពង់ចាម', 'Kampong Cham'],
  ['0302', 'KRONG', 'ក្រុងកំពង់ចាម', 'Krong Kampong Cham'],
  ['030201', 'SANGKAT', 'សង្កាត់វាលវង់', 'Veal Vong'],
  ['03020101', 'VILLAGE', 'ភូមិវាលវង់', 'Veal Vong'],
  ['14', 'PROVINCE', 'ខេត្តព្រៃវែង', 'Prey Veng'],
  ['1408', 'KRONG', 'ក្រុងព្រៃវែង', 'Krong Prey Veng'],
  ['140801', 'SANGKAT', 'សង្កាត់កំពង់លាវ', 'Kampong Leav'],
  ['14080101', 'VILLAGE', 'ភូមិកំពង់លាវ', 'Kampong Leav'],
  ['02', 'PROVINCE', 'ខេត្តបាត់ដំបង', 'Battambang'],
  ['0203', 'KRONG', 'ក្រុងបាត់ដំបង', 'Krong Battambang'],
  ['020301', 'SANGKAT', 'សង្កាត់រតនៈ', 'Rottanak'],
  ['02030101', 'VILLAGE', 'ភូមិរំចេក', 'Rumchek'],
]);

const DATA_DIR = path.resolve(__dirname, '../../../data/admin');
export const ADMIN_CSV = { villages: path.join(DATA_DIR, 'villages_2023.csv'), communes: path.join(DATA_DIR, 'communes_2023.csv') };

/** The areas to seed, and where they came from. */
export function loadAdminAreas(log: (msg: string) => void = console.warn): { areas: AdminAreaRow[]; source: string } {
  if (existsSync(ADMIN_CSV.villages) && existsSync(ADMIN_CSV.communes)) {
    // TODO(admin-areas): parse the Ministry of Planning 2023 CSVs once their headers have been inspected.
    log('admin areas: data/admin CSVs found but the loader is not written yet — using the SAMPLE list');
  } else {
    log('admin areas: data/admin/villages_2023.csv + communes_2023.csv not found — using the SAMPLE list');
  }
  return { areas: SAMPLE_ADMIN_AREAS, source: 'sample' };
}

/**
 * With the CamDX sandbox on (SANDBOX_ENABLED + team token), add its MoP geo-areas (Phnom Penh: 7 khans, 14 sangkats,
 * 8 villages) to the list: same-named areas keep our codes, new ones get the next free code under their parent
 * (see mergeSandboxAreas). Off, or the sandbox does not answer → the list unchanged (logged), so the seed never fails.
 */
export async function withSandboxAreas(areas: AdminAreaRow[], log: (msg: string) => void = console.warn): Promise<{ areas: AdminAreaRow[]; source: string }> {
  if (!features().camdxSandbox) return { areas, source: 'sample' };
  const base = optionalEnv('SANDBOX_API_URL', 'https://sbh-api.tsc.gov.kh').replace(/\/+$/, '');
  const token = optionalEnv('SANDBOX_API_TOKEN', '').trim();
  try {
    const sandbox: SbxGeoArea[] = [];
    for (let offset = 0; ; offset += 100) {
      const res = await fetch(`${base}/mop/open-api/v1/geo-areas?limit=100&offset=${offset}`, {
        headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}${res.status === 401 || res.status === 403 ? ' (check SANDBOX_API_TOKEN: the team token)' : ''}`);
      const page = (await res.json()) as SbxList<SbxGeoArea>;
      sandbox.push(...page.items);
      if (!page.items.length || sandbox.length >= page.total) break;
    }
    const merge = mergeSandboxAreas(areas, sandbox);
    log(
      `admin areas: CamDX sandbox MoP geo-areas: ${sandbox.length} read, ${merge.mapped.size - merge.added.length + merge.illustrativeVillages.length} already in the list, ` +
        `${merge.added.length - merge.illustrativeVillages.length} added` +
        (merge.illustrativeVillages.length ? `, ${merge.illustrativeVillages.length} illustrative "Phum 1" villages for communes the sandbox gives none for` : '') +
        (merge.skipped.length ? `, ${merge.skipped.length} left out (parent not found)` : ''),
    );
    return { areas: [...areas, ...merge.added], source: 'sample + CamDX sandbox' };
  } catch (e) {
    log(`admin areas: CamDX sandbox not read (${(e as Error).message}) — sample list only`);
    return { areas, source: 'sample' };
  }
}
