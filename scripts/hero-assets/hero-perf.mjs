// Hero performance probe: loads a hero page cold in Chromium with the GPU on
// and reports load metrics, bytes, GLB parse time, shader programs and link
// time, draw calls and triangles per shot, frame cadence while stepping
// through the film with the wheel, and whether anything renders while idle.
//
//   npm run build && npx vite preview --port 5214 &
//   node scripts/hero-assets/hero-perf.mjs [--url http://localhost:5214] [--path /] [--build 5]
//        [--throttle 4] [--json out.json]
//
// WebGL calls are counted by wrapping WebGL2RenderingContext before the page
// runs, so it works on any hero (the film at /, the lab concepts). Numbers are
// from headless Chromium on ANGLE Metal: compare runs on one machine, not
// against field data.
import {chromium} from 'playwright';
import {writeFileSync} from 'node:fs';

const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i < 0 ? d : process.argv[i + 1];
};
const BASE = arg('url', 'http://localhost:5214');
const PATH = arg('path', '/');
const BUILD = arg('build', '5');
const THROTTLE = Number(arg('throttle', '1'));
const STEPS = Number(arg('steps', '8'));
// --quick: load metrics only (no shots, idle check or wheel steps).
const QUICK = process.argv.includes('--quick');
// --network desktop: Lighthouse's desktop link, 10 Mbit/s and 40 ms round trips.
const NETWORK = {desktop: {latency: 40, downloadThroughput: (10 * 1024 * 1024) / 8, uploadThroughput: (10 * 1024 * 1024) / 8}}[arg('network', '')];
const sep = PATH.includes('?') ? '&' : '?';
const url = `${BASE}${PATH}${sep}herotest&forcegl&build=${BUILD}`;

const probe = () => {
  const P = WebGL2RenderingContext.prototype;
  const s = (window.__glp = {calls: 0, tris: 0, frameCalls: 0, frameTris: 0, programs: 0, linkMs: 0, compileMs: 0, texBytes: 0, frames: []});
  const wrap = (name, f) => {
    const o = P[name];
    P[name] = function (...a) {
      return f.call(this, o, a);
    };
  };
  const tri = (mode, n) => (mode === 4 ? n / 3 : mode === 5 || mode === 6 ? n - 2 : 0);
  wrap('drawElements', function (o, a) {
    if (!s.firstDraw) s.firstDraw = performance.now();
    s.calls++;
    s.tris += tri(a[0], a[1]);
    return o.apply(this, a);
  });
  wrap('drawArrays', function (o, a) {
    s.calls++;
    s.tris += tri(a[0], a[2]);
    return o.apply(this, a);
  });
  wrap('drawElementsInstanced', function (o, a) {
    s.calls++;
    s.tris += tri(a[0], a[1]) * a[4];
    return o.apply(this, a);
  });
  wrap('linkProgram', function (o, a) {
    s.programs++;
    return o.apply(this, a);
  });
  // The driver finishes compiling when the status is first read: time that.
  wrap('getProgramParameter', function (o, a) {
    const t = performance.now();
    const r = o.apply(this, a);
    s.linkMs += performance.now() - t;
    return r;
  });
  wrap('getShaderParameter', function (o, a) {
    const t = performance.now();
    const r = o.apply(this, a);
    s.compileMs += performance.now() - t;
    return r;
  });
  // Per-rAF tally: draws in the frame and the interval since the last.
  let last = performance.now();
  let c0 = 0;
  let t0 = 0;
  const tick = (now) => {
    s.frames.push([now - last, s.calls - c0, s.tris - t0]);
    if (s.frames.length > 4000) s.frames.splice(0, 2000);
    last = now;
    c0 = s.calls;
    t0 = s.tris;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  s.longTasks = [];
  s.loaf = [];
  new PerformanceObserver((l) => l.getEntries().forEach((e) => s.longTasks.push([e.startTime, e.duration]))).observe({type: 'longtask', buffered: true});
  try {
    new PerformanceObserver((l) =>
      l.getEntries().forEach((e) =>
        s.loaf.push([e.startTime, e.duration, e.blockingDuration, [...(e.scripts || [])].sort((a, b) => b.duration - a.duration).slice(0, 2).map((x) => `${x.sourceFunctionName || x.invoker}@${(x.sourceURL || '').split('/').pop()}:${Math.round(x.duration)}`).join(' ')]),
      ),
    ).observe({type: 'long-animation-frame', buffered: true});
  } catch {
    // Long animation frames are Chromium 123+.
  }
  s.lcp = 0;
  new PerformanceObserver((l) => l.getEntries().forEach((e) => (s.lcp = e.startTime))).observe({type: 'largest-contentful-paint', buffered: true});
  s.cls = 0;
  new PerformanceObserver((l) => l.getEntries().forEach((e) => !e.hadRecentInput && (s.cls += e.value))).observe({type: 'layout-shift', buffered: true});
};

const pct = (a, q) => {
  if (!a.length) return 0;
  const b = [...a].sort((x, y) => x - y);
  return b[Math.min(b.length - 1, Math.floor(q * b.length))];
};
const r1 = (x) => Math.round(x * 10) / 10;

const browser = await chromium.launch({headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist']});
const ctx = await browser.newContext({viewport: {width: 1512, height: 945}, deviceScaleFactor: 2});
await ctx.addInitScript(probe);
const page = await ctx.newPage();
const cdp = await ctx.newCDPSession(page);
await cdp.send('Network.setCacheDisabled', {cacheDisabled: true});
if (THROTTLE > 1) await cdp.send('Emulation.setCPUThrottlingRate', {rate: THROTTLE});
if (NETWORK) await cdp.send('Network.emulateNetworkConditions', {offline: false, ...NETWORK});
const errors = [];
page.on('pageerror', (e) => errors.push(e.stack?.slice(0, 400) ?? e.message));
const t0 = Date.now();
await page.goto(url, {waitUntil: 'load', timeout: 120000});
// Wait for the hero's last model chunk to be parsed (or 40 s).
await page.waitForFunction(() => performance.getEntriesByType('resource').filter((e) => /\.glb/.test(e.name)).length >= 6 && performance.getEntriesByType('measure').filter((m) => m.name.startsWith('hero:parse')).length >= 6, null, {timeout: 40000}).catch(() => {});
await page.waitForTimeout(2500);
const load = await page.evaluate(() => {
  const s = window.__glp;
  const nav = performance.getEntriesByType('navigation')[0];
  const fcp = performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0;
  const res = performance.getEntriesByType('resource');
  const by = {};
  for (const e of res) {
    const ext = (new URL(e.name).pathname.match(/\.(js|css|glb|json|png|webp|svg|woff2|jpg|avif)$/) || ['', 'other'])[1];
    by[ext] = by[ext] || {n: 0, bytes: 0, raw: 0};
    by[ext].n++;
    by[ext].bytes += e.transferSize || e.encodedBodySize;
    by[ext].raw += e.decodedBodySize;
  }
  const glbAll = res.filter((e) => /\.glb/.test(e.name));
  // The drone on screen; a preload of another size counts separately.
  const folder = new URL(location.href).searchParams.get('build');
  const glb = glbAll.filter((e) => e.name.includes(`/od${folder}/`));
  const glbOther = glbAll.filter((e) => !glb.includes(e));
  const parse = performance.getEntriesByType('measure').filter((m) => m.name.startsWith('hero:parse'));
  // TBT between FCP and the moment the last chunk is parsed.
  const end = Math.max(...parse.map((m) => m.startTime + m.duration), fcp);
  const tbt = s.longTasks.filter(([st]) => st >= fcp && st <= end).reduce((a, [, d]) => a + Math.max(0, d - 50), 0);
  return {
    ttfb: nav.responseStart,
    fcp,
    lcp: s.lcp,
    cls: s.cls,
    domInteractive: nav.domInteractive,
    tbt,
    longTasks: s.longTasks.length,
    longTaskMs: s.longTasks.reduce((a, [, d]) => a + d, 0),
    worstTask: Math.max(0, ...s.longTasks.map(([, d]) => d)),
    by,
    firstGlbStart: glb.length ? Math.min(...glb.map((e) => e.startTime)) : 0,
    firstGlbEnd: glb.length ? Math.min(...glb.map((e) => e.responseEnd)) : 0,
    lastGlbEnd: glb.length ? Math.max(...glb.map((e) => e.responseEnd)) : 0,
    lastParsed: end,
    firstParsed: parse.length ? Math.min(...parse.map((m) => m.startTime + m.duration)) : 0,
    parseMs: parse.reduce((a, m) => a + m.duration, 0),
    parseMax: Math.max(0, ...parse.map((m) => m.duration)),
    firstDraw: s.firstDraw || 0,
    glbBytes: glb.reduce((a, e) => a + (e.transferSize || e.encodedBodySize), 0),
    glbOtherBytes: glbOther.reduce((a, e) => a + (e.transferSize || e.encodedBodySize), 0),
    programs: s.programs,
    linkMs: s.linkMs,
    compileMs: s.compileMs,
    jsHeapMB: performance.memory ? performance.memory.usedJSHeapSize / 1048576 : 0,
  };
});

// Idle: nothing should draw once the film has settled. The test hook keeps
// the film rendering, so this is a second, plain load.
const idlePage = QUICK ? null : await ctx.newPage();
let idleCalls = -1;
if (idlePage) {
await idlePage.goto(url.replace('herotest&', ''), {waitUntil: 'load', timeout: 120000});
await idlePage.waitForTimeout(9000);
const c0 = await idlePage.evaluate(() => window.__glp.calls);
await idlePage.waitForTimeout(3000);
idleCalls = (await idlePage.evaluate(() => window.__glp.calls)) - c0;
await idlePage.close();
}

// Per shot: draw calls and triangles of one frame at each stop, via the test hook.
const shots = await page.evaluate(async (quick) => {
  const f = window.__film;
  if (!f || quick) return [];
  const out = [];
  for (const sh of f.shots) {
    f.shot(sh.id);
    await new Promise((r) => setTimeout(r, 1800));
    const i = f.renderer.info;
    out.push({id: sh.id, calls: i.render.calls, tris: i.render.triangles, geometries: i.memory.geometries, textures: i.memory.textures, programs: i.programs.length});
  }
  f.shot(f.shots[0].id);
  return out;
}, QUICK);
await page.evaluate(() => scrollTo(0, 0));
await page.waitForTimeout(1500);

// Cadence: step through the film with wheel gestures, as a visitor does.
await page.mouse.move(756, 470);
await page.evaluate(() => {
  window.__glp.frames.length = 0;
  window.__glp.stepT0 = performance.now();
});
const lt0 = await page.evaluate(() => window.__glp.longTasks.length);
for (let i = 0; i < (QUICK ? 0 : STEPS); i++) {
  await page.mouse.wheel(0, 120);
  await page.waitForTimeout(1700);
}
const cadence = await page.evaluate((lt0) => {
  const s = window.__glp;
  const fr = s.frames.filter(([, c]) => c > 0);
  return {programs: s.programs, linkMs: s.linkMs, frames: fr.map(([d]) => d), calls: fr.map(([, c]) => c), tris: fr.map(([, , t]) => t), longTasks: s.longTasks.slice(lt0), loaf: s.loaf.filter(([st]) => st >= s.stepT0).sort((a, b) => b[1] - a[1]).slice(0, 4)};
}, lt0);
const iv = cadence.frames.slice(1);
const out = {
  url,
  throttle: THROTTLE,
  wallMs: Date.now() - t0,
  load,
  idleCallsPer3s: idleCalls,
  shots,
  steps: {
    renderedFrames: cadence.frames.length,
    avgMs: r1(iv.reduce((a, b) => a + b, 0) / Math.max(1, iv.length)),
    p95Ms: r1(pct(iv, 0.95)),
    worstMs: r1(Math.max(0, ...iv)),
    over33: iv.filter((d) => d > 33.4).length,
    callsAvg: Math.round(cadence.calls.reduce((a, b) => a + b, 0) / Math.max(1, cadence.calls.length)),
    trisMax: Math.max(0, ...cadence.tris),
    longTasks: cadence.longTasks.length,
    programsLinkedBy: cadence.programs,
    linkWaitMsBy: Math.round(cadence.linkMs),
    worstFrames: cadence.loaf.map(([, d, b, w]) => `${Math.round(d)}ms(block ${Math.round(b)}) ${w}`),
  },
  errors,
};
await browser.close();
const kb = (b) => `${Math.round(b / 1024)} KB`;
console.log(`\n${url}  (cpu x${THROTTLE})`);
console.log(`FCP ${r1(load.fcp)} ms  LCP ${r1(load.lcp)} ms  CLS ${load.cls.toFixed(3)}  TBT ${Math.round(load.tbt)} ms  long tasks ${load.longTasks} (${Math.round(load.longTaskMs)} ms, worst ${Math.round(load.worstTask)})`);
console.log(`GLB this drone ${kb(load.glbBytes)}, preloaded others ${kb(load.glbOtherBytes)}`);
console.log(`GLB first byte..done ${Math.round(load.firstGlbStart)}..${Math.round(load.firstGlbEnd)} ms, all ${Math.round(load.lastGlbEnd)} ms, first chunk parsed ${Math.round(load.firstParsed)} ms, last ${Math.round(load.lastParsed)} ms, parse ${Math.round(load.parseMs)} ms (max ${Math.round(load.parseMax)})`);
console.log(`programs ${load.programs}, link wait ${Math.round(load.linkMs)} ms, compile wait ${Math.round(load.compileMs)} ms, heap ${r1(load.jsHeapMB)} MB`);
console.log('bytes', Object.entries(load.by).map(([k, v]) => `${k} ${v.n}x ${kb(v.bytes)} (${kb(v.raw)} raw)`).join(', '));
console.log(`first draw ${Math.round(load.firstDraw)} ms; idle draw calls in 3 s (settled, no test hook): ${idleCalls}`);
for (const s of shots) console.log(`  shot ${s.id.padEnd(7)} calls ${String(s.calls).padStart(4)}  tris ${String(s.tris).padStart(8)}  programs ${s.programs}  textures ${s.textures}`);
console.log(`steps: ${out.steps.renderedFrames} frames, avg ${out.steps.avgMs} ms, p95 ${out.steps.p95Ms}, worst ${out.steps.worstMs}, >33ms ${out.steps.over33}, calls/frame ${out.steps.callsAvg}, long tasks ${out.steps.longTasks}`);
console.log(`programs linked by the end of the steps: ${cadence.programs} (link wait ${Math.round(cadence.linkMs)} ms)`);
for (const w of out.steps.worstFrames) console.log(`  long frame ${w}`);
if (errors.length) console.log('errors', errors);
const J = arg('json', '');
if (J) writeFileSync(J, JSON.stringify(out, null, 2));
