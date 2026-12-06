// Medians of hero-perf.mjs JSON runs, before against after, as markdown rows.
//   node scripts/hero-assets/perf-summary.mjs <dir with home-<side>-od<N>-x<T>-r<k>.json>
import {readdirSync, readFileSync} from 'node:fs';
import {join} from 'node:path';

const dir = process.argv[2];
const runs = new Map();
for (const f of readdirSync(dir).filter((x) => /^home-.*\.json$/.test(x))) {
  const [, side, build, cpu] = f.match(/^home-(\w+)-(od\d)-x(\d)-r\d\.json$/) ?? [];
  if (!side) continue;
  const key = `${build} cpu x${cpu}`;
  const j = JSON.parse(readFileSync(join(dir, f), 'utf8'));
  if (!runs.has(key)) runs.set(key, {before: [], after: []});
  runs.get(key)[side].push(j);
}
const med = (a) => {
  const b = a.filter(Number.isFinite).sort((x, y) => x - y);
  return b.length ? b[Math.floor((b.length - 1) / 2)] : NaN;
};
const metrics = [
  ['FCP ms', (j) => j.load.fcp],
  ['first drone draw ms', (j) => j.load.firstDraw],
  ['last chunk parsed ms', (j) => j.load.lastParsed],
  ['TBT ms (FCP to last chunk)', (j) => j.load.tbt],
  ['long tasks ms', (j) => j.load.longTaskMs],
  ['GLB KB (this drone, gzip)', (j) => (j.load.glbBytes ?? j.load.by?.glb?.bytes ?? 0) / 1024],
  ['GLB parse ms (sum)', (j) => j.load.parseMs],
  ['tris/frame, open', (j) => j.shots.find((s) => s.id === 'open')?.tris],
  ['tris/frame, fc', (j) => j.shots.find((s) => s.id === 'fc')?.tris],
  ['tris/frame, motor', (j) => j.shots.find((s) => s.id === 'motor')?.tris],
  ['calls/frame, open', (j) => j.shots.find((s) => s.id === 'open')?.calls],
  ['calls/frame, motor', (j) => j.shots.find((s) => s.id === 'motor')?.calls],
  ['step frames avg ms', (j) => j.steps.avgMs],
  ['step frames worst ms', (j) => j.steps.worstMs],
  ['step frames > 33 ms', (j) => j.steps.over33],
  ['draw calls while idle (3 s)', (j) => j.idleCallsPer3s ?? j.idleCallsPer2s],
];
for (const [key, {before, after}] of [...runs].sort()) {
  console.log(`\n### ${key} (median of ${before.length} / ${after.length} runs)\n`);
  console.log('| Metric | Before | After |\n| --- | ---: | ---: |');
  for (const [name, f] of metrics) {
    const b = med(before.map(f));
    const a = med(after.map(f));
    const fmt = (x) => (Number.isFinite(x) ? (Math.abs(x) >= 100 ? Math.round(x).toLocaleString('en') : Math.round(x * 10) / 10) : 'n/a');
    console.log(`| ${name} | ${fmt(b)} | ${fmt(a)} |`);
  }
}
