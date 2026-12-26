import {describe, it} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {existsSync, readFileSync} from 'node:fs';
import {join, relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {
  FILES,
  MANIFEST,
  build,
  defaultToolsDir,
  drift,
} from '../../scripts/sync-esc-thermal.mjs';
import {
  cellChoices,
  connectionAllows3d,
  estimate,
  findCase,
  heatRgb,
  initialAmps,
  ratedAmps,
  ratedMaxCells,
  thermalBoard,
  type ThermalTable,
} from './esc-thermal.ts';

// Run with:
//   node --experimental-strip-types --test app/lib/esc-thermal.test.ts
//
// The copied tables and models are OpenDrone-Tools' (scripts/sync-esc-thermal.mjs):
// they must hash to the manifest, and when that repository is checked out
// next to this one (or at OPENDRONE_TOOLS) they must equal a fresh sync from
// the recorded commit.

const WEB = fileURLToPath(new URL('../..', import.meta.url));
const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8')) as {
  repository: string;
  commit: string;
  files: Record<string, string>;
};
const table = (board: string) =>
  JSON.parse(readFileSync(join(WEB, 'app/data/esc-thermal', `${board}.json`), 'utf8')) as ThermalTable;

describe('esc thermal sync', () => {
  it('records the source commit and a hash for every copied file', () => {
    assert.equal(manifest.repository, 'OpenDrone-hw/OpenDrone-Tools');
    assert.match(manifest.commit, /^[0-9a-f]{40}$/);
    assert.deepEqual(Object.keys(manifest.files).sort(), FILES.map(([src]) => src).sort());
    for (const [src, dest] of FILES) {
      const sha = createHash('sha256').update(readFileSync(dest)).digest('hex');
      assert.equal(sha, manifest.files[src], `${relative(WEB, dest)} was edited; run npm run sync:esc-thermal`);
    }
  });

  const tools = defaultToolsDir();
  const hasCommit = (() => {
    try {
      execFileSync('git', ['-C', tools, 'cat-file', '-e', `${manifest.commit}^{commit}`], {stdio: 'ignore'});
      return true;
    } catch {
      return false;
    }
  })();
  it('equals a fresh sync from the recorded commit', {skip: hasCommit ? false : `no OpenDrone-Tools checkout with ${manifest.commit.slice(0, 12)} at ${tools}`}, () => {
    const stale = drift(build(tools, manifest.commit)).map((d: string) => relative(WEB, d));
    assert.deepEqual(stale, []);
  });

  it('copies a model for every table', () => {
    for (const board of ['OpenESC-20x20', 'OpenESC-30x30']) {
      assert.ok(existsSync(join(WEB, 'public/models/esc-thermal', `${board}.glb`)));
      assert.equal(table(board).board, board);
    }
  });
});

describe('esc thermal arithmetic', () => {
  it('maps the Model option to a table', () => {
    assert.equal(thermalBoard('20×20'), 'OpenESC-20x20');
    assert.equal(thermalBoard('30x30'), 'OpenESC-30x30');
    assert.equal(thermalBoard('Mono'), null);
  });

  it('reads the rating from the spec rows', () => {
    assert.equal(ratedMaxCells('2–6S LiPo (6.0–25.2 V)'), 6);
    assert.equal(ratedMaxCells('2–8S'), 8);
    assert.equal(ratedMaxCells('6S'), 6);
    assert.equal(ratedMaxCells(undefined), null);
    assert.equal(ratedAmps('60 A / channel'), 60);
  });

  it('offers only the cell counts the board is rated for', () => {
    const t = table('OpenESC-30x30');
    assert.deepEqual(cellChoices(t, 8), [4, 6, 8]);
    assert.deepEqual(cellChoices(t, 6), [4, 6]);
    assert.deepEqual(cellChoices(table('OpenESC-20x20'), 6), [4, 6]);
    assert.deepEqual(cellChoices(t, null), t.cells);
  });

  it('opens at 45 A or the rating when lower', () => {
    assert.equal(initialAmps(table('OpenESC-20x20'), 40), 40);
    assert.equal(initialAmps(table('OpenESC-30x30'), 60), 45);
  });

  it('reads the table row by row, and saturates at the limit beyond the model', () => {
    const t = table('OpenESC-30x30');
    const row = findCase(t, 6, 'flight')!;
    const i = t.current_a.indexOf(45);
    const e = estimate(t, row, 45)!;
    assert.equal(e.junction, row.steady_junction_c[i]);
    assert.equal(e.seconds, row.seconds_to_limit[i]);
    assert.ok(e.heat >= 0 && e.heat <= 1);
    const bench = findCase(t, 8, 'bench')!;
    const j = bench.beyond_model.indexOf(true);
    if (j >= 0) assert.equal(estimate(t, bench, t.current_a[j])!.heat, 1);
    assert.equal(estimate(t, row, 4.5), null);
  });

  it('colours the ends of the scale with the widget spectrum', () => {
    assert.deepEqual(heatRgb(0), [0x36, 0x7b, 0xff]);
    assert.deepEqual(heatRgb(1), [0xff, 0x39, 0x2b]);
  });

  it('keeps 3D off on Save-Data and slow connections', () => {
    assert.equal(connectionAllows3d(undefined), true);
    assert.equal(connectionAllows3d({effectiveType: '4g'}), true);
    assert.equal(connectionAllows3d({effectiveType: '3g'}), false);
    assert.equal(connectionAllows3d({effectiveType: 'slow-2g'}), false);
    assert.equal(connectionAllows3d({effectiveType: '4g', saveData: true}), false);
  });
});
