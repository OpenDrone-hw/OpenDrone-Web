#!/usr/bin/env node
/*
 * Bakes the spec sheet's stills from the drone GLBs: for every drone in
 * public/models/od*, the cover (with its drawing geometry) and one still per
 * part, into public/lab/editorial/<model>/. Run against a dev server:
 *
 *   node app/components/hero-lab/editorial/render-stills.mjs http://localhost:5195 [od5:cover ...]
 *
 * A new drone needs only its model folder; rerun this and its sheet has art.
 */
import {chromium} from 'playwright';
import {mkdirSync, readdirSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const base = process.argv[2] ?? 'http://localhost:5195';
const subjects = ['cover', 'fc', 'esc', 'rx', 'motor', 'frame'];
const models = readdirSync(join(root, 'public/models')).filter((d) => /^od\d+$/.test(d));
const jobs = process.argv.length > 3 ? process.argv.slice(3) : models.flatMap((m) => subjects.map((s) => `${m}:${s}`));

const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROME_PATH || undefined,
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({viewport: {width: 1200, height: 800}});
for (const job of jobs) {
  const [model, subject] = job.split(':');
  await page.goto(`${base}/lab/hero/editorial?still=${job}`, {waitUntil: 'load'});
  await page.waitForFunction(() => window.__still, null, {timeout: 120_000});
  const out = await page.evaluate(() => window.__still);
  if (!out.ok) {
    console.error(job, out.error);
    continue;
  }
  const dir = join(root, 'public/lab/editorial', model);
  mkdirSync(dir, {recursive: true});
  const save = (name, url) => writeFileSync(join(dir, name), Buffer.from(url.split(',')[1], 'base64'));
  save(`${subject}.webp`, out.full);
  save(`${subject}-half.webp`, out.half);
  if (out.drawing) writeFileSync(join(dir, `${subject}.json`), `${JSON.stringify(out.drawing)}\n`);
  console.warn('baked', job);
}
await browser.close();
