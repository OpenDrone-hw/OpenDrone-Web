// Scroll-step hitch hunter: steps through a hero with the wheel while Chrome
// traces the renderer, GPU and compositor, then reports the frame-interval
// p50/p99/max and, for every frame over the budget, the longest trace events
// on each thread in that window (what the frame was actually doing).
//
//   node scripts/hero-assets/hero-steps.mjs [--url http://localhost:5214] [--path /] [--build 5]
//        [--steps 10] [--gap 1700] [--budget 25] [--trace out.json] [--json out.json]
//
// Needs the page's own test hook only to know it is ready (?herotest).
import {chromium} from 'playwright';
import {writeFileSync} from 'node:fs';

const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i < 0 ? d : process.argv[i + 1];
};
const BASE = arg('url', 'http://localhost:5214');
const PATH = arg('path', '/');
const BUILD = arg('build', '5');
const STEPS = Number(arg('steps', '10'));
const GAP = Number(arg('gap', '1700'));
const BUDGET = Number(arg('budget', '25'));
const sep = PATH.includes('?') ? '&' : '?';
const url = `${BASE}${PATH}${sep}herotest&forcegl&build=${BUILD}`;

const browser = await chromium.launch({headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist']});
const ctx = await browser.newContext({viewport: {width: 1512, height: 945}, deviceScaleFactor: 2});
await ctx.addInitScript(() => {
  const f = (window.__steps = {frames: [], on: false});
  let last = 0;
  const tick = (now) => {
    if (f.on && last) f.frames.push([last, now - last]);
    last = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
});
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(url, {waitUntil: 'load', timeout: 120000});
await page.waitForFunction(() => performance.getEntriesByType('measure').filter((m) => m.name.startsWith('hero:parse')).length >= 6, null, {timeout: 60000}).catch(() => {});
await page.waitForTimeout(4000);
await page.mouse.move(756, 470);

const cdp = await ctx.newCDPSession(page);
const events = [];
cdp.on('Tracing.dataCollected', (e) => events.push(...e.value));
const done = new Promise((r) => cdp.once('Tracing.tracingComplete', r));
await cdp.send('Tracing.start', {
  transferMode: 'ReportEvents',
  traceConfig: {
    includedCategories: [
      'devtools.timeline', 'disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.frame',
      'gpu', 'disabled-by-default-gpu.service', 'gpu.capture', 'viz', 'cc', 'blink', 'blink.user_timing', 'v8', 'v8.gc', 'toplevel', 'benchmark',
    ],
  },
});
const t0 = await page.evaluate(() => {
  window.__steps.on = true;
  return performance.timeOrigin + performance.now();
});
const stepAt = [];
for (let i = 0; i < STEPS; i++) {
  stepAt.push(await page.evaluate(() => performance.now()));
  await page.mouse.wheel(0, 120);
  await page.waitForTimeout(GAP);
}
const res = await page.evaluate(() => {
  window.__steps.on = false;
  return {frames: window.__steps.frames, origin: performance.timeOrigin};
});
await cdp.send('Tracing.end');
await done;
await browser.close();

// Frames that drew anything are the ones that matter, but rAF ticks either way;
// an idle page ticks at the display rate, so long intervals are hitches.
const iv = res.frames.map(([, d]) => d);
const sorted = [...iv].sort((a, b) => a - b);
const q = (p) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0;
const long = res.frames.filter(([, d]) => d > BUDGET);

// Trace timestamps are microseconds on the trace clock; anchor them with the
// first rAF-ish event: map via the page's timeOrigin using TimeStamp events is
// fragile, so align on the 'FireAnimationFrame' events instead.
const threads = new Map();
for (const e of events) if (e.ph === 'M' && e.name === 'thread_name') threads.set(`${e.pid}:${e.tid}`, e.args.name);
const fire = events.filter((e) => e.name === 'FireAnimationFrame' && e.ph === 'X').map((e) => e.ts / 1000).sort((a, b) => a - b);
// Offset between trace ms and page performance.now(): match the first rAF frame start.
const firstFrame = res.frames[0]?.[0] ?? 0;
const off = fire.length ? fire.find((t) => t > 0) - firstFrame : 0;
const report = [];
for (const [start, d] of long) {
  const a = (start + off) * 1000;
  const b = (start + d + off) * 1000;
  const GENERIC = /^(RunTask|ThreadControllerImpl::RunTask|Scheduler::RunTask|ProxyMain::BeginMainFrame|WebFrameWidgetImpl::BeginMainFrame|ThreadPool_RunTask|SequenceManager|TaskGraphRunner::RunTask|PageAnimator::serviceScriptedAnimations|LocalFrameView::RunPostLifecycleSteps|ProxyImpl::.*|Graphics.Pipeline|CommandBufferStub::OnAsyncFlush|GpuChannel::ExecuteDeferredRequest)$/;
  const inWin = events.filter((e) => e.ph === 'X' && e.dur && e.ts < b && e.ts + e.dur > a && e.dur > 1000 && !GENERIC.test(e.name));
  const byThread = new Map();
  for (const e of inWin) {
    const th = threads.get(`${e.pid}:${e.tid}`) ?? `${e.pid}:${e.tid}`;
    if (!byThread.has(th)) byThread.set(th, []);
    byThread.get(th).push(e);
  }
  const lines = [];
  for (const [th, es] of byThread) {
    if (!/CrRendererMain|CrGpuMain|VizCompositor|Compositor|ThreadPool|GpuMemory|DedicatedWorker/.test(th)) continue;
    es.sort((x, y) => y.dur - x.dur);
    lines.push(`${th}: ${es.slice(0, 8).map((e) => `${e.name}${e.args?.data?.type ? `(${e.args.data.type})` : ''}${e.args?.data?.functionName ? `(${e.args.data.functionName})` : ''} ${Math.round(e.dur / 1000)}`).join(', ')}`);
  }
  let step = 0;
  while (step < stepAt.length && stepAt[step] <= start) step++;
  report.push({at: Math.round(start), step, after: Math.round(start - (stepAt[step - 1] ?? 0)), ms: Math.round(d), lines});
}
const r1 = (x) => Math.round(x * 10) / 10;
console.log(`${url}: ${iv.length} frames over ${STEPS} steps; p50 ${r1(q(0.5))} p95 ${r1(q(0.95))} p99 ${r1(q(0.99))} max ${r1(sorted.at(-1) ?? 0)} ms; ${long.length} over ${BUDGET} ms`);
for (const r of report) {
  console.log(`  ${r.ms} ms, step ${r.step} + ${r.after} ms`);
  for (const l of r.lines) console.log(`     ${l}`);
}
if (errors.length) console.log('errors', errors.slice(0, 3));
const J = arg('json', '');
if (J) writeFileSync(J, JSON.stringify({url, p50: q(0.5), p95: q(0.95), p99: q(0.99), max: sorted.at(-1), over: long.length, report}, null, 2));
const T = arg('trace', '');
if (T) writeFileSync(T, JSON.stringify({traceEvents: events}));
