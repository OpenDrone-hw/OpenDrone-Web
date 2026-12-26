#!/usr/bin/env node
/**
 * Copy the OpenESC thermal tables and board models from OpenDrone-Tools.
 *
 *   node scripts/sync-esc-thermal.mjs [--ref <commit>] [tools dir]
 *   node scripts/sync-esc-thermal.mjs --check [--ref <commit>] [tools dir]
 *
 * OpenDrone-Tools owns the thermal model: demo/widget/build_data.py writes
 * the tables and build_models.sh the GLBs. This script reads those files
 * from a commit of that repository (git show, never the working tree, so an
 * uncommitted edit cannot reach the site) and writes
 *
 *   app/data/esc-thermal/OpenESC-<size>.json   the tables, bundled with the
 *                                              lazy thermal chunk
 *   app/data/esc-thermal/source.json           repository, commit, sha256 of
 *                                              every copied file
 *   public/models/esc-thermal/OpenESC-<size>.glb  the board models
 *   public/models/esc-thermal/CERN-OHL-S-2.0.txt  their licence
 *
 * The ref defaults to the checkout's HEAD. --check writes nothing and exits 1
 * when a copied file differs from what a sync from that ref would write.
 * The tools directory defaults to OPENDRONE_TOOLS, then ../tools (the
 * sibling checkout in the OpenDrone folder).
 */
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdirSync, readFileSync, writeFileSync, existsSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

export const REPOSITORY = 'OpenDrone-hw/OpenDrone-Tools';
const WEB = resolve(import.meta.dirname, '..');
export const DATA_DIR = join(WEB, 'app', 'data', 'esc-thermal');
export const MODEL_DIR = join(WEB, 'public', 'models', 'esc-thermal');
export const MANIFEST = join(DATA_DIR, 'source.json');

/** Source path in OpenDrone-Tools, destination in this repository. */
export const FILES = [
  ['demo/widget/data/OpenESC-20x20.json', join(DATA_DIR, 'OpenESC-20x20.json')],
  ['demo/widget/data/OpenESC-30x30.json', join(DATA_DIR, 'OpenESC-30x30.json')],
  ['demo/widget/models/OpenESC-20x20.glb', join(MODEL_DIR, 'OpenESC-20x20.glb')],
  ['demo/widget/models/OpenESC-30x30.glb', join(MODEL_DIR, 'OpenESC-30x30.glb')],
  ['demo/widget/models/CERN-OHL-S-2.0.txt', join(MODEL_DIR, 'CERN-OHL-S-2.0.txt')],
];

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const git = (dir, args, encoding) =>
  execFileSync('git', ['-C', dir, ...args], {encoding, maxBuffer: 64 * 1024 * 1024});

export function defaultToolsDir() {
  return resolve(process.env.OPENDRONE_TOOLS ?? join(WEB, '..', 'tools'));
}

/** What a sync from `ref` writes: destination path to bytes. */
export function build(tools, ref = 'HEAD') {
  const commit = git(tools, ['rev-parse', '--verify', `${ref}^{commit}`], 'utf8').trim();
  const out = new Map();
  const files = {};
  for (const [src, dest] of FILES) {
    const bytes = git(tools, ['show', `${commit}:${src}`]);
    out.set(dest, bytes);
    files[src] = sha256(bytes);
  }
  const manifest = {repository: REPOSITORY, commit, files};
  out.set(MANIFEST, Buffer.from(JSON.stringify(manifest, null, 2) + '\n'));
  return out;
}

/** Destinations whose bytes differ from the fresh build. */
export function drift(expected) {
  return [...expected].filter(([dest, bytes]) => !existsSync(dest) || !readFileSync(dest).equals(bytes))
    .map(([dest]) => dest);
}

function main() {
  const args = process.argv.slice(2);
  const check = args.includes('--check');
  const r = args.indexOf('--ref');
  const ref = r >= 0 ? args[r + 1] : 'HEAD';
  const rest = args.filter((a, i) => a !== '--check' && (r < 0 || (i !== r && i !== r + 1)));
  if (rest.some((a) => a.startsWith('-')) || rest.length > 1 || (r >= 0 && !ref)) {
    console.error('usage: sync-esc-thermal.mjs [--check] [--ref <commit>] [tools dir]');
    process.exit(2);
  }
  const tools = resolve(rest[0] ?? defaultToolsDir());
  const expected = build(tools, ref);
  const stale = drift(expected);
  if (check) {
    for (const dest of stale) console.error(`differs from ${REPOSITORY}@${ref}: ${dest.slice(WEB.length + 1)}`);
    process.exit(stale.length ? 1 : 0);
  }
  for (const [dest, bytes] of expected) {
    mkdirSync(resolve(dest, '..'), {recursive: true});
    writeFileSync(dest, bytes);
  }
  const {commit} = JSON.parse(expected.get(MANIFEST).toString());
  console.log(`${stale.length} of ${expected.size} files changed, ${REPOSITORY}@${commit.slice(0, 12)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
