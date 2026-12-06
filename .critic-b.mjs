import {chromium} from 'playwright';
const OUT = process.env.HOME + '/Downloads/hero-lab/final-boss/rounds/round-04/critic/';
const browser = await chromium.launch({headless: true, args: ['--use-angle=metal','--enable-gpu','--ignore-gpu-blocklist']});
const ctx = await browser.newContext({viewport: {width: 1512, height: 945}});
await ctx.addInitScript(() => {
  window.__draws = 0;
  for (const C of [WebGL2RenderingContext, WebGLRenderingContext]) for (const f of ['drawElements','drawArrays']) { const o=C.prototype[f]; C.prototype[f]=function(...a){window.__draws++; return o.apply(this,a);} }
});
const page = await ctx.newPage();
const bad=[]; page.on('response', r => { if (r.status()>=400) bad.push(r.status()+' '+r.url()); });
page.on('console', m => { if (m.type()==='error' && m.text().includes('hydrat')) bad.push('HYDRATION: '+m.text().slice(0,1500)); });
await page.goto('http://localhost:5201/lab/hero/final/od5?forcegl', {waitUntil: 'networkidle'});
await page.waitForTimeout(5000);
await page.mouse.move(900, 470);
const dr = () => page.evaluate(()=>window.__draws);
const out = {};
// idle over time at cover without pointer moves
for (const t of [0,5,10,20]) { const a=await dr(); await page.waitForTimeout(1000); out['cover+'+t+'s']=(await dr())-a; if(t<20) await page.waitForTimeout(4000); }
await page.screenshot({path: OUT+'idle-a.png'}); await page.waitForTimeout(500); await page.screenshot({path: OUT+'idle-b.png'});
// go to gyro (3 notches with pauses)
for (let i=0;i<3;i++){ await page.mouse.wheel(0,100); await page.waitForTimeout(1500);} 
for (const t of [0,5,10]) { const a=await dr(); await page.waitForTimeout(1000); out['gyro+'+t+'s']=(await dr())-a; await page.waitForTimeout(4000); }
// to phase
for (let i=0;i<2;i++){ await page.mouse.wheel(0,100); await page.waitForTimeout(1500);} 
const labels=[];
for (let s=0;s<20;s++){ labels.push(await page.evaluate(()=>document.querySelector('[data-step]')?.textContent + (document.querySelector('[data-slow]')?.hasAttribute('hidden')?'':' +SLOW'))); if(s===16){const a=await dr(); await page.waitForTimeout(1000); out['phase+17s']=(await dr())-a;} else await page.waitForTimeout(1000);} 
out.phaseLabels=labels;
await page.screenshot({path: OUT+'od5-phase-after-20s.png'});
out.bad=bad;
console.log(JSON.stringify(out,null,1));
await browser.close();
