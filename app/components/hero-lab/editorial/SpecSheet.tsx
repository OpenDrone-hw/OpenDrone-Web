import type {HeroBuild} from '~/lib/hero-build';
import type {Sheet} from './types';
export function SpecSheet({sheets}: {sheets: Sheet[]; heroBuilds: HeroBuild[]; stackOffer: boolean}) {
  return <pre style={{paddingTop: 120}}>{JSON.stringify(sheets, null, 1)}</pre>;
}
