/*
 * The sim's DOM: Betaflight-style OSD, the controls card, the on-screen
 * buttons, touch sticks and the gamepad setup panel. Plain DOM, styles
 * injected once. The OSD is written a few times a second, and only the values
 * that changed.
 */

const CSS = /* css */ `
.sim{position:absolute;inset:0;overflow:hidden;background:#0b0a09;color:#f6f3ec;font-family:var(--font-mono,ui-monospace,monospace);
  -webkit-user-select:none;user-select:none;touch-action:none;-webkit-tap-highlight-color:transparent}
.sim canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
.sim-osd{position:absolute;inset:0;pointer-events:none;font-size:clamp(.72rem,.55rem + .4vw,1rem);font-weight:600;letter-spacing:.06em;
  text-transform:uppercase;line-height:1.35;text-shadow:1px 0 0 #000,-1px 0 0 #000,0 1px 0 #000,0 -1px 0 #000,0 0 6px rgb(0 0 0/.5)}
.sim-osd p{margin:0}
.sim-osd__c{position:absolute}
.sim-tl{left:clamp(.9rem,3.5vw,3rem);top:clamp(.9rem,3vh,2rem)}
.sim-tr{right:clamp(3.6rem,6vw,5.5rem);top:clamp(.9rem,3vh,2rem);text-align:right}
.sim-bl{left:clamp(.9rem,3.5vw,3rem);bottom:clamp(.9rem,3.5vh,2.2rem)}
.sim-br{right:clamp(.9rem,3.5vw,3rem);bottom:clamp(.9rem,3.5vh,2.2rem);text-align:right}
.sim-bc{left:50%;bottom:clamp(.9rem,3.5vh,2.2rem);transform:translateX(-50%);text-align:center}
.sim-tc{left:50%;top:clamp(.9rem,3vh,2rem);transform:translateX(-50%);text-align:center}
.sim-batt{font-size:1.35em}
.sim-tag{font-size:.62em;color:var(--color-gold,#fbb600);margin-left:.35em;vertical-align:.5em}
.sim-dim{color:rgb(246 243 236/.62)}
.sim-warn{position:absolute;left:50%;top:26%;transform:translateX(-50%);font-size:1.3em;letter-spacing:.14em;white-space:nowrap}
.sim-warn[data-blink]{animation:sim-blink 1s steps(2,start) infinite}
@keyframes sim-blink{to{visibility:hidden}}
.sim-cross{position:absolute;left:50%;top:50%;width:26px;height:26px;margin:-13px 0 0 -13px;opacity:.75}
.sim-cross::before,.sim-cross::after{content:"";position:absolute;background:#f6f3ec;box-shadow:0 0 0 1px #000}
.sim-cross::before{left:0;right:0;top:12px;height:2px}.sim-cross::after{top:0;bottom:0;left:12px;width:2px}
.sim-arrow{display:inline-block;width:1.1em;transition:none}
.sim-lap{font-size:1.25em}
.sim-btn{pointer-events:auto;font:inherit;font-size:.82rem;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#f6f3ec;
  background:rgb(11 10 9/.55);border:1px solid rgb(246 243 236/.28);border-radius:999px;padding:.5em 1em;cursor:pointer;backdrop-filter:blur(6px)}
.sim-btn:hover{border-color:rgb(246 243 236/.6)}
.sim-btn:focus-visible{outline:2px solid var(--color-gold,#fbb600);outline-offset:2px}
.sim-btn--gold{background:var(--color-gold,#fbb600);border-color:var(--color-gold,#fbb600);color:#0b0a09}
.sim-close{z-index:4;position:absolute;right:clamp(.7rem,2vw,1.4rem);top:clamp(.7rem,2vh,1.4rem);width:2.6rem;height:2.6rem;padding:0;font-size:1.2rem;line-height:1}
.sim-help{z-index:3;position:absolute;left:clamp(.9rem,3.5vw,3rem);bottom:clamp(5.2rem,13vh,7.5rem);width:2.4rem;height:2.4rem;padding:0;font-size:1rem}
.sim-help[hidden]{display:none}
.sim-bar{z-index:3;position:absolute;left:50%;bottom:clamp(3.6rem,10vh,6rem);transform:translateX(-50%);display:flex;gap:.5rem;pointer-events:none}
.sim-arm{font-size:1rem;padding:.75em 1.8em}
.sim-card{z-index:3;position:absolute;left:clamp(.9rem,3.5vw,3rem);bottom:clamp(4.5rem,13vh,7.5rem);max-width:min(23rem,calc(100% - 2rem));
  background:rgb(11 10 9/.62);backdrop-filter:blur(8px);border:1px solid rgb(246 243 236/.14);border-radius:12px;padding:.9rem 1rem;
  font-size:.78rem;line-height:1.5;letter-spacing:.02em;text-transform:none;text-shadow:none;transition:opacity .6s ease;pointer-events:auto}
.sim-card[data-hidden]{opacity:0;pointer-events:none}
.sim-card h3{margin:0 0 .4rem;font-size:.72rem;letter-spacing:.12em;text-transform:uppercase;color:var(--color-gold,#fbb600)}
.sim-card dl{display:grid;grid-template-columns:auto 1fr;gap:.15rem .8rem;margin:0}
.sim-card dt{font-weight:700;white-space:nowrap}.sim-card dd{margin:0;color:rgb(246 243 236/.75)}
.sim-card p{margin:.5rem 0 0;font-size:.72rem;line-height:1.45;color:rgb(246 243 236/.6)}
.sim-card .sim-btn{margin-top:.6rem;font-size:.7rem}
.sim-pad{z-index:5;position:absolute;inset:0;display:grid;place-items:center;background:rgb(11 10 9/.55);pointer-events:auto}
.sim-pad[hidden]{display:none}
.sim-pad__box{width:min(26rem,calc(100% - 2rem));background:#141210;border:1px solid rgb(246 243 236/.16);border-radius:14px;padding:1.1rem 1.2rem;
  font-size:.8rem;text-transform:none;letter-spacing:.02em;text-shadow:none}
.sim-pad__box h3{margin:0 0 .2rem;font-size:.75rem;letter-spacing:.12em;text-transform:uppercase;color:var(--color-gold,#fbb600)}
.sim-pad__id{margin:0 0 .8rem;color:rgb(246 243 236/.55);font-size:.7rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sim-pad__prompt{margin:.2rem 0 .8rem;font-size:.95rem;font-weight:700;min-height:1.4em}
.sim-pad__axes{display:grid;grid-template-columns:4.5rem 1fr auto;gap:.35rem .6rem;align-items:center}
.sim-pad__track{position:relative;height:.5rem;border-radius:99px;background:rgb(246 243 236/.12);overflow:hidden}
.sim-pad__fill{position:absolute;top:0;bottom:0;left:50%;width:2px;background:var(--color-gold,#fbb600)}
.sim-pad__axes label{display:flex;gap:.3rem;align-items:center;font-size:.7rem;color:rgb(246 243 236/.7)}
.sim-pad__row{display:flex;flex-wrap:wrap;gap:.5rem;margin-top:.9rem;align-items:center}
.sim-pad__row label{display:flex;gap:.35rem;align-items:center}
.sim-touch{position:absolute;bottom:0;width:50%;height:58%;pointer-events:auto}
.sim-touch--l{left:0}.sim-touch--r{right:0}
.sim-stick{position:absolute;width:8.5rem;height:8.5rem;margin:-4.25rem 0 0 -4.25rem;border-radius:50%;border:1.5px solid rgb(246 243 236/.35);
  background:rgb(11 10 9/.18);pointer-events:none}
.sim-stick i{position:absolute;left:50%;top:50%;width:3rem;height:3rem;margin:-1.5rem 0 0 -1.5rem;border-radius:50%;background:rgb(246 243 236/.32)}
.sim-still{position:absolute;inset:0;background:#0b0a09 center/cover no-repeat;display:grid;place-items:center;text-align:center}
.sim-still p{max-width:28rem;margin:0 1.5rem;padding:1rem 1.2rem;background:rgb(11 10 9/.7);border-radius:12px;font-size:.9rem;line-height:1.5;
  text-transform:none;letter-spacing:.01em}
.sim-paused{position:absolute;inset:0;display:grid;place-items:center;background:rgb(11 10 9/.45);font-size:1.1rem;letter-spacing:.14em;pointer-events:none}
.sim-paused[hidden]{display:none}
@media (pointer:coarse){.sim-card .sim-kb{display:none}.sim-tr{right:4rem}.sim-help{bottom:auto;top:5.2rem}}
@media (pointer:coarse) and (orientation:portrait){.sim-card{bottom:auto;top:9.4rem;left:50%;transform:translateX(-50%);width:max-content}.sim-bar{bottom:auto;top:6.4rem}.sim-tc{top:4.2rem}}
@media (pointer:coarse) and (orientation:landscape){.sim-card{bottom:auto;top:3.6rem;left:50%;transform:translateX(-50%);max-width:20rem;padding:.6rem .8rem;font-size:.7rem}
  .sim-card p{display:none}.sim-bar{bottom:.8rem}.sim-arm{padding:.6em 1.4em}.sim-osd{font-size:.72rem}.sim-bl,.sim-br,.sim-bc{display:none}.sim-touch{height:70%}}
.sim-rotate{display:none;position:absolute;left:50%;top:52%;transform:translateX(-50%);z-index:3;padding:.55rem .9rem;border-radius:999px;
  background:rgb(11 10 9/.7);font-size:.75rem;letter-spacing:.04em;max-width:calc(100% - 2rem);text-align:center;pointer-events:none}
@media (pointer:coarse) and (orientation:portrait){.sim[data-phase="idle"] .sim-rotate{display:block}}
.sim-stick--thr::before{content:"";position:absolute;left:12%;right:12%;top:50%;height:1px;background:rgb(246 243 236/.3)}
@media (pointer:fine){.sim-touch{display:none}}
`;

let styled = false;
export function injectStyles() {
  if (styled || typeof document === 'undefined') return;
  styled = true;
  const s = document.createElement('style');
  s.dataset.sim = '';
  s.textContent = CSS;
  document.head.append(s);
}

export const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '', parent?: HTMLElement) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  parent?.append(e);
  return e;
};

/** A text slot that only touches the DOM when its value changes. */
export class Slot {
  private v = '';
  constructor(public node: HTMLElement) {}
  set(v: string) {
    if (v !== this.v) {
      this.v = v;
      this.node.textContent = v;
    }
  }
}

export const fmtTime = (s: number) => {
  const m = Math.floor(s / 60);
  const r = Math.floor(s % 60);
  return `${m.toString().padStart(2, '0')}:${r.toString().padStart(2, '0')}`;
};
export const fmtLap = (s: number) => {
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return m > 0 ? `${m}:${r.toFixed(2).padStart(5, '0')}` : r.toFixed(2);
};
