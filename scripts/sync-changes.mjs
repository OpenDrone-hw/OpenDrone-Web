#!/usr/bin/env node
/**
 * Snapshot of the issues labelled next-revision per product repo, the fallback
 * /changes shows when the live GitHub request fails (app/lib/changes-data.ts).
 *
 *   GITHUB_TOKEN=... node --experimental-strip-types scripts/sync-changes.mjs
 *
 * Writes content/changes-snapshot.json. Public repos only; OpenFC-Core is not listed.
 */
import fs from 'node:fs';
import path from 'node:path';
import {CHANGE_LABEL, CHANGE_REPOS} from '../app/lib/changes-data.ts';

const out = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../content/changes-snapshot.json');
const token = process.env.GITHUB_TOKEN;
const snapshot = {};
for (const {repo} of CHANGE_REPOS) {
  const res = await fetch(`https://api.github.com/repos/OpenDrone-hw/${repo}/issues?labels=${CHANGE_LABEL}&state=all&per_page=100`, {
    headers: {'User-Agent': 'opendrone-changes-snapshot', Accept: 'application/vnd.github+json', ...(token ? {Authorization: `Bearer ${token}`} : {})},
  });
  if (!res.ok) throw new Error(`${repo}: HTTP ${res.status}`);
  snapshot[repo] = (await res.json())
    .filter((i) => !i.pull_request)
    .map(({number, title, html_url, state, labels}) => ({number, title, html_url, state, labels: labels.map((l) => ({name: l.name}))}))
    .sort((a, b) => a.number - b.number);
}
fs.writeFileSync(out, JSON.stringify(snapshot, null, 2) + '\n');
console.warn(`wrote ${path.basename(out)}: ${Object.values(snapshot).flat().length} issues`);
