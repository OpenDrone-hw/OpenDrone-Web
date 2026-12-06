import {chromium} from 'playwright';
const OUT = process.env.HOME + '/Downloads/hero-lab/final-boss/rounds/round-04/critic/';
const browser = await chromium.launch({headless: true, args: ['--use-angle=metal','--enable-gpu','--ignore-gpu-blocklist']});
const out = {};
async function open(drone, W, H, opts={}) {
  const ctx = await browser.newContext({viewport: {width: W, height: H}, ...opts});
  const page = await ctx.newPage();
  await page.goto(`http://localhost:5201/lab/hero/final/${drone}?forcegl`, {waitUntil: 'networkidle'});
  await page.waitForTimeout(5000);
  await page.mouse.move(W*0.6, H*0.5);
  return {ctx, page};
}
const stopId = (p) => p.evaluate(() => document.querySelector('[data-stop]')?.getAttribute('data-stop'));
// 1. inertia bursts
{
  const {ctx, page} = await open('od5', 1512, 945);
  const seq = [await stopId(page)];
  async function burst(sign=1){
    const cdp = await ctx.newCDPSession(page);
    for (let i=0;i<60;i++){ const dy = sign*(2 + 118*Math.pow(1-i/59, 2)); await cdp.send('Input.dispatchMouseEvent',{type:'mouseWheel',x:900,y:470,deltaX:0,deltaY:dy}); await page.waitForTimeout(16.7); }
    await page.waitForTimeout(1600);
    return stopId(page);
  }
  for (let k=0;k<5;k++) seq.push(await burst(1));
  for (let k=0;k<2;k++) seq.push(await burst(-1));
  // two bursts 400ms apart (fresh flick on tail)
  out.inertia = seq;
  // rapid flicks: second burst 250 ms after first ends
  await ctx.close();
}
// 2. viewports screenshots (cover, gyro, phase, kit) for od5 and od3
for (const [W,H] of [[1440,900],[1920,1080]]) for (const d of ['od5','od3']) {
  const {ctx, page} = await open(d, W, H);
  await page.screenshot({path: `${OUT}${d}-${W}x${H}-00-cover.png`});
  const want = {gyro:1, phase:1, kit:1, link:1};
  for (let i=0;i<8;i++){ await page.mouse.wheel(0,100); await page.waitForTimeout(2600); const s = await stopId(page); if (want[s]) await page.screenshot({path: `${OUT}${d}-${W}x${H}-${s}.png`}); }
  await ctx.close();
}
console.log(JSON.stringify(out));
await browser.close();
