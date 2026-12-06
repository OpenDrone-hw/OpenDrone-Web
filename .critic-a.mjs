import {chromium} from 'playwright';
const OUT = process.env.HOME + '/Downloads/hero-lab/final-boss/rounds/round-04/critic/';
const drone = process.argv[2] || 'od5';
const W = +(process.argv[3]||1512), H = +(process.argv[4]||945);
const browser = await chromium.launch({headless: true, args: ['--use-angle=metal','--enable-gpu','--ignore-gpu-blocklist']});
const ctx = await browser.newContext({viewport: {width: W, height: H}, deviceScaleFactor: 1});
await ctx.addInitScript(() => {
  window.__draws = 0;
  for (const C of [WebGL2RenderingContext, WebGLRenderingContext]) {
    for (const f of ['drawElements','drawArrays','drawElementsInstanced','drawArraysInstanced']) {
      const o = C.prototype[f]; if (!o) continue;
      C.prototype[f] = function(...a){ window.__draws++; return o.apply(this,a); };
    }
  }
  window.__cls = 0;
  new PerformanceObserver((l)=>{for(const e of l.getEntries()) if(!e.hadRecentInput) window.__cls+=e.value;}).observe({type:'layout-shift', buffered:true});
});
const page = await ctx.newPage();
const errs = [];
page.on('console', m => { if (m.type()==='error' || m.type()==='warning') errs.push(m.type()+': '+m.text().slice(0,300)); });
page.on('pageerror', e => errs.push('pageerror: '+e.message));
await page.goto(`http://localhost:5201/lab/hero/final/${drone}?forcegl`, {waitUntil: 'networkidle'});
await page.waitForTimeout(6000);
const stopId = () => page.evaluate(() => document.querySelector('[data-stop]')?.getAttribute('data-stop'));
const draws = () => page.evaluate(() => window.__draws);
await page.mouse.move(W*0.6, H*0.5);
const res = {drone, W, H, stops: [], frames: []};
// idle check at cover
let d0 = await draws(); await page.waitForTimeout(2000); res.idleCoverDraws = (await draws()) - d0;
async function frameTimes(ms) {
  return page.evaluate((ms) => new Promise(r => { const ts=[]; const t0=performance.now(); function f(t){ts.push(t); if(t-t0<ms) requestAnimationFrame(f); else r(ts);} requestAnimationFrame(f); }), ms);
}
function stats(ts){ const d=[]; for(let i=1;i<ts.length;i++) d.push(ts[i]-ts[i-1]); d.sort((a,b)=>a-b); const p=q=>d[Math.min(d.length-1,Math.floor(q*d.length))]; return {n:d.length, p50:+p(0.5).toFixed(1), p95:+p(0.95).toFixed(1), p99:+p(0.99).toFixed(1), max:+d[d.length-1].toFixed(1)}; }
// step through with single notch
for (let i=0;i<9;i++){
  const before = await stopId();
  const ftP = frameTimes(1800);
  await page.mouse.wheel(0, 100);
  const ft = await ftP;
  await page.waitForTimeout(1700);
  const after = await stopId();
  const dA = await draws(); await page.waitForTimeout(1500); const idle = (await draws()) - dA;
  res.stops.push({from: before, to: after, ft: stats(ft), drawsIn1500msAfterSettle: idle, scrollY: await page.evaluate(()=>scrollY)});
  await page.screenshot({path: `${OUT}${drone}-${W}x${H}-${String(i+1).padStart(2,'0')}-${after}.png`});
}
res.cls = await page.evaluate(()=>window.__cls);
res.errs = errs;
console.log(JSON.stringify(res, null, 1));
await browser.close();
