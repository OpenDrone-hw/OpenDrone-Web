#!/usr/bin/env node
/**
 * Dated snapshot of the issues labelled next-revision, the fallback /changes
 * shows, with its date, when it has no live list (app/lib/changes-data.ts).
 *
 *   GITHUB_TOKEN=... node --experimental-strip-types scripts/sync-changes.mjs
 *
 * Writes content/changes-snapshot.json. Public repos only; OpenFC-Core is not listed.
 */
import fs from 'node:fs';
import path from 'node:path';
import {readIssues} from '../app/lib/changes-data.ts';

const out = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../content/changes-snapshot.json');
const issues = await readIssues(process.env.GITHUB_TOKEN);
if (!issues) throw new Error('GitHub did not give the whole list; the snapshot is unchanged');
fs.writeFileSync(out, JSON.stringify({taken: new Date().toISOString(), issues}, null, 2) + '\n');
console.warn(`wrote ${path.basename(out)}: ${issues.length} issues`);
