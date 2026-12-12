#!/usr/bin/env node
/**
 * Mirror the public hardware repos' CHANGELIST.md into content/changes.json
 * for the /changes page. The repos are the source; this file is a copy.
 *
 *   node scripts/sync-changes.mjs --write   regenerate content/changes.json
 *   node scripts/sync-changes.mjs --check   exit 1 on drift
 *
 * Reads local checkouts under OPENDRONE_HARDWARE (default ../hardware).
 * Only the repos listed below are read; OpenFC-Core is never read.
 */
import fs from 'node:fs';
import path from 'node:path';
import {parseChangelist} from '../app/lib/changelist.ts';

const REPOS = [
  {repo: 'OpenFrame-5F', name: 'OpenFrame 5″', href: '/products/openframe'},
  {repo: 'OpenFrame-3F', name: 'OpenFrame 3″', href: '/products/openframe'},
  {repo: 'OpenFC-Lite', name: 'OpenFC Lite 30×30', href: '/products/openfc-lite'},
  {repo: 'OpenFC-Lite-Mini', name: 'OpenFC Lite 20×20', href: '/products/openfc-lite'},
  {repo: 'OpenESC-30x30', name: 'OpenESC 30×30', href: '/products/openesc'},
  {repo: 'OpenESC-20x20', name: 'OpenESC 20×20', href: '/products/openesc'},
  {repo: 'OpenRX-Mono', name: 'OpenRX Mono', href: '/products/openrx'},
  {repo: 'OpenRX-Gemini', name: 'OpenRX Gemini', href: '/products/openrx'},
  {repo: 'OpenRX-Lite', name: 'OpenRX Lite', href: '/products/openrx'},
  {repo: 'OpenRX-Lite-UFL', name: 'OpenRX Lite U.FL', href: '/products/openrx'},
];
if (REPOS.some((r) => /core/i.test(r.repo))) throw new Error('OpenFC-Core is private');

const web = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const root = path.resolve(web, process.env.OPENDRONE_HARDWARE || '../hardware');
const out = path.join(web, 'content/changes.json');

const products = REPOS.map(({repo, name, href}) => {
  const file = path.join(root, repo, 'CHANGELIST.md');
  if (!fs.existsSync(file)) throw new Error(`missing ${file}`);
  return {repo, name, href, github: `https://github.com/OpenDrone-hw/${repo}/blob/main/CHANGELIST.md`, ...parseChangelist(fs.readFileSync(file, 'utf8'))};
});
const json = JSON.stringify({products}, null, 2) + '\n';

if (process.argv.includes('--write')) {
  fs.writeFileSync(out, json);
  console.warn(`wrote ${path.relative(web, out)}: ${products.length} products, ${products.reduce((n, p) => n + p.rows.length, 0)} changes`);
} else {
  const now = fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : '';
  if (now !== json) { console.error('content/changes.json is out of date: run npm run sync:changes'); process.exit(1); }
  console.warn("content/changes.json up to date");
}
