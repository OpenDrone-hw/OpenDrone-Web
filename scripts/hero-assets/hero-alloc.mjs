// Allocation sampling while stepping through a hero with the wheel: which
// functions allocate the garbage that becomes major GC pauses mid-scroll.
//   node scripts/hero-assets/hero-alloc.mjs [--url http://localhost:5214] [--path /] [--build 5] [--steps 10]
import {chromium} from 'playwright';

const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i < 0 ? d : process.argv[i + 1];
};
const PATH = arg('path', '/');
const url = `${arg('url', 'http://localhost:5214')}${PATH}${PATH.includes('?') ? '&' : '?'}herotest&forcegl&build=${arg('build', '5')}`;
const browser = await chromium.launch({headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist']});
const page = await (await browser.newContext({viewport: {width: 1512, height: 945}, deviceScaleFactor: 2})).newPage();
await page.goto(url, {waitUntil: 'load', timeout: 120000});
await page.waitForTimeout(9000);
await page.mouse.move(756, 470);
const cdp = await page.context().newCDPSession(page);
await cdp.send('HeapProfiler.enable');
await cdp.send('HeapProfiler.startSampling', {samplingInterval: 2048, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true});
const steps = Number(arg('steps', '10'));
for (let i = 0; i < steps; i++) {
  await page.mouse.wheel(0, 120);
  await page.waitForTimeout(1700);
}
const {profile} = await cdp.send('HeapProfiler.stopSampling');
await browser.close();
const by = new Map();
let total = 0;
const walk = (n, stack) => {
  const f = n.callFrame;
  const name = `${f.functionName || '(anon)'} ${f.url.split('/').pop().split('?')[0]}:${f.lineNumber + 1}:${f.columnNumber + 1}`;
  const self = n.selfSize;
  total += self;
  if (self) {
    const key = `${name}  <- ${stack.slice(-3).reverse().join(' <- ')}`;
    by.set(key, (by.get(key) ?? 0) + self);
  }
  for (const c of n.children) walk(c, [...stack, name]);
};
walk(profile.head, []);
console.log(`${url}: ${(total / 1048576).toFixed(1)} MB sampled over ${steps} steps`);
for (const [k, v] of [...by].sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(`${(v / 1024).toFixed(0).padStart(7)} KB  ${k}`);
