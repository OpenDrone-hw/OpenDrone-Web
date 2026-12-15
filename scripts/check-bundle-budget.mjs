#!/usr/bin/env node
// npm run check:budget, after npm run build: the client JS and CSS a first
// visit downloads on the busiest pages stays under a byte budget, so a change
// that ships every page's strings or data to every page again fails CI.
//
// Bytes are decoded (what the browser parses), read from dist/client: the
// React Router manifest names each route's module and imports, the files are
// what it preloads. Raise a budget on purpose, in the same PR as the growth.
import {readFileSync, readdirSync} from 'node:fs';
import {join} from 'node:path';

const KB = 1000;
// route ids (root first) -> budget for the route's JS in total, for its largest
// file and for the stylesheets the routes add to the ones in ROOT_CSS
const PAGES = {
  '/': {routes: ['root', 'routes/_index'], js: 900 * KB, chunk: 230 * KB, css: 15 * KB},
  '/products/:handle': {routes: ['root', 'routes/products.$handle'], js: 1110 * KB, chunk: 230 * KB, css: 40 * KB},
  '/cart': {routes: ['root', 'routes/cart.$'], js: 850 * KB, chunk: 230 * KB, css: 15 * KB},
};
// The stylesheets root.tsx links on every page.
const ROOT_CSS = {reset: 5 * KB, app: 290 * KB, 'site-ui': 95 * KB};

const dir = process.argv[2] ?? 'dist/client';
const assets = join(dir, 'assets');
const files = readdirSync(assets);
const manifestFile = files.find((f) => /^manifest-[\w-]+\.js$/.test(f));
if (!manifestFile) {
  console.error(`check:budget: no React Router manifest in ${assets}; run npm run build first.`);
  process.exit(1);
}
const manifest = JSON.parse(
  readFileSync(join(assets, manifestFile), 'utf8').replace(/^window\.__reactRouterManifest=/, '').replace(/;\s*$/, ''),
);
// Shared route stylesheets can carry a fragment (`x.css#`) in the manifest.
const size = (url) => readFileSync(join(dir, url.split(/[?#]/, 1)[0])).length;
const kb = (n) => `${(n / KB).toFixed(1)} kB`;

let failed = false;
const report = (ok, line) => {
  if (!ok) failed = true;
  console.log(`${ok ? 'ok  ' : 'OVER'} ${line}`);
};

for (const [page, budget] of Object.entries(PAGES)) {
  const js = new Set([manifest.entry.module, ...manifest.entry.imports]);
  const css = new Set();
  for (const id of budget.routes) {
    const route = manifest.routes[id];
    if (!route) throw new Error(`check:budget: no route ${id} in the manifest`);
    js.add(route.module);
    for (const f of route.imports ?? []) js.add(f);
    for (const f of route.css ?? []) css.add(f);
  }
  const sizes = [...js].map((f) => [f, size(f)]).sort((a, b) => b[1] - a[1]);
  const total = sizes.reduce((sum, [, n]) => sum + n, 0);
  const [bigName, big] = sizes[0];
  report(total <= budget.js, `${page}: ${js.size} JS files, ${kb(total)} of ${kb(budget.js)}`);
  report(big <= budget.chunk, `${page}: largest ${bigName.replace('/assets/', '')} ${kb(big)} of ${kb(budget.chunk)}`);
  const cssTotal = [...css].reduce((sum, f) => sum + size(f), 0);
  report(cssTotal <= budget.css, `${page}: ${css.size} route CSS files, ${kb(cssTotal)} of ${kb(budget.css)}`);
}
for (const [name, limit] of Object.entries(ROOT_CSS)) {
  const file = files.find((f) => f.startsWith(`${name}-`) && f.endsWith('.css'));
  if (!file) throw new Error(`check:budget: no ${name}-*.css in ${assets}`);
  const n = size(`/assets/${file}`);
  report(n <= limit, `${name}.css: ${kb(n)} of ${kb(limit)}`);
}
if (failed) {
  console.error('check:budget: over budget. Ship less to every page, or raise the budget in scripts/check-bundle-budget.mjs on purpose.');
  process.exit(1);
}
