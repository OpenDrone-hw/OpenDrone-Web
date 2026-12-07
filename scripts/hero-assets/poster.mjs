// The first-screen poster per drone: the film's opening frame (the drone
// only, transparent around it), rendered by the film itself, so the canvas can
// replace it without a visible jump. Written as PNG; poster.py makes the webp.
//
//   npm run build && npx vite preview --port 5214 &
//   node scripts/hero-assets/poster.mjs [--url http://localhost:5214] [--builds 5,3] [--out /tmp/posters]
//   python3 scripts/hero-assets/poster.py /tmp/posters public/models
//
// Rendered at 1512x945 (the 16:10 MacBook viewport the film is framed on) at
// pixel ratio 1; HomeFilm shows it with object-fit: cover, so other aspect
// ratios crop it the way the film crops its frame.
import {chromium} from 'playwright';
import {mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';

const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i < 0 ? d : process.argv[i + 1];
};
const BASE = arg('url', 'http://localhost:5214');
const OUT = arg('out', '/tmp/posters');
mkdirSync(OUT, {recursive: true});
const browser = await chromium.launch({headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist']});
for (const b of arg('builds', '5,3').split(',')) {
  const page = await browser.newPage({viewport: {width: 1512, height: 945}, deviceScaleFactor: 1});
  await page.goto(`${BASE}/?herotest&build=${b}`, {waitUntil: 'load', timeout: 120000});
  // The frame the canvas shows halfway through its fade over the poster: the
  // film reveals itself once the drone is complete (seated, no build-in), and
  // the opening hold's slow push-in has barely started.
  await page.waitForFunction(() => document.querySelector('.film-canvas canvas')?.style.opacity === '1', null, {timeout: 60000});
  await page.waitForTimeout(450);
  const url = await page.evaluate(() => {
    const f = window.__film;
    f.renderer.render(f.scene, f.camera);
    // Same task as the render: the drawing buffer is still there.
    return f.renderer.domElement.toDataURL('image/png');
  });
  writeFileSync(join(OUT, `od${b}.png`), Buffer.from(url.split(',')[1], 'base64'));
  console.log(`od${b}.png`);
  await page.close();
}
await browser.close();
