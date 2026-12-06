import {forwardRef, useEffect, useImperativeHandle, useRef} from 'react';
import {drawPlacements, loadSheet, type LineSheet} from './lines';
import type {Backdrop as BackdropDef} from '../story';
import {manifest} from '../drones';

/*
 * The flare behind the drone: the real KiCad drawing of the board the story is
 * on, in faint gold hairlines, and at the flight controller its six copper
 * layers fanning apart. Both sit behind the transparent WebGL canvas.
 *
 * Cheap by construction: a sheet is parsed in idle time before it is needed,
 * drawn once with a pen front (about a second and a half of canvas work) and
 * then left as a bitmap; parallax is a CSS transform the scene writes, so the
 * drawing never repaints while the camera moves. The copper is six masked
 * divs in CSS 3D: compositor work only.
 */

export type BackdropHandle = {
  /** Shows the drawing of a stop (null hides it). */
  show(def: BackdropDef | undefined, key: string): void;
  /** Parallax offset in pixels, written by the scene each frame it renders. */
  parallax(x: number, y: number): void;
  /** Parses the sheets a drone will need, in idle time. */
  prefetch(model: string): void;
};

const SHEET_ALPHA = 0.15;
const DRAW_MS = 1500;
const MAX_DPR = 1.5;
const SETTLE_MS = 1000;

const idle = (fn: () => void) =>
  'requestIdleCallback' in window ? requestIdleCallback(fn, {timeout: 4000}) : (setTimeout(fn, 400) as unknown as number);

// encodeURI keeps the '+' in sheet names literal: an encoded %2B is not found by the static server.
const sheetUrl = (path: string) => encodeURI(`/schematics/${path}.svg`);

export const Backdrop = forwardRef<BackdropHandle, {model: string; reduced?: boolean}>(function Backdrop({model, reduced}, ref) {
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const copper = useRef<HTMLDivElement>(null);
  const state = useRef({key: '', raf: 0, token: 0});

  useImperativeHandle(
    ref,
    () => ({
      prefetch(m: string) {
        for (const path of Object.values(manifest(m).sheets)) idle(() => void loadSheet(sheetUrl(path)).catch(() => {}));
      },
      parallax(x: number, y: number) {
        const el = root.current;
        if (el) el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
      },
      show(def: BackdropDef | undefined, key: string) {
        const st = state.current;
        const cv = canvas.current;
        const cu = copper.current;
        if (!cv || !cu) return;
        if (def?.copper && !cu.dataset.loaded) {
          // The layer images load the first time the copper is asked for.
          cu.dataset.loaded = '1';
          const art = manifest(model).boards.fc.art;
          cu.querySelectorAll<HTMLElement>('[data-layer]').forEach((el) => {
            const url = `url(/boards/${art}/layer-${el.dataset.layer}-w1024.webp)`;
            el.style.maskImage = url;
            el.style.setProperty('-webkit-mask-image', url);
          });
        }
        cu.toggleAttribute('data-on', Boolean(def?.copper));
        const path = def?.sheet ? manifest(model).sheets[def.sheet] : null;
        const k = path ? `${model}:${path}` : '';
        if (k === st.key) return;
        st.key = k;
        const token = ++st.token;
        cancelAnimationFrame(st.raf);
        cv.style.opacity = '0';
        if (!path) return;
        void loadSheet(sheetUrl(path))
          .then((sheet) => {
            if (token !== st.token) return;
            // Drawn once the camera has settled: canvas work never overlaps a move.
            setTimeout(() => token === st.token && draw(cv, sheet, token), SETTLE_MS);
          })
          .catch(() => {});
        void key;
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [model],
  );

  function draw(cv: HTMLCanvasElement, sheet: LineSheet, token: number) {
    const st = state.current;
    const W = cv.clientWidth;
    const H = cv.clientHeight;
    if (!W || !H) return;
    const dpr = Math.min(devicePixelRatio || 1, MAX_DPR);
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    // The drawing fills the right of the screen, behind the subject, a little
    // larger than the viewport so parallax never shows an edge.
    const cell = {x: W * 0.3, y: H * 0.02, w: W * 0.78, h: H * 0.96};
    const scale = Math.min(cell.w / sheet.box.w, cell.h / sheet.box.h);
    const place = {sheet, cx: cell.x + cell.w / 2, cy: cell.y + cell.h / 2, scale, alpha: 1, width: 0.8};
    cv.style.opacity = String(SHEET_ALPHA);
    const t0 = performance.now();
    const step = () => {
      if (token !== st.token) return;
      const k = reduced ? 1.2 : Math.min(1.2, (performance.now() - t0) / DRAW_MS);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      drawPlacements(ctx, [{...place, progress: k}]);
      if (k < 1.2) st.raf = requestAnimationFrame(step);
    };
    step();
  }

  useEffect(() => {
    const st = state.current;
    return () => {
      st.token++;
      cancelAnimationFrame(st.raf);
    };
  }, []);

  const layers = ['b', 'in4', 'in3', 'in2', 'in1', 'f'];
  return (
    <div className="hf-backdrop" ref={root} aria-hidden="true">
      <canvas className="hf-backdrop__sheet" ref={canvas} />
      <div className="hf-copper" ref={copper} key={model}>
        {layers.map((l, i) => (
          <div key={l} className="hf-copper__layer" data-layer={l} style={{'--i': i} as React.CSSProperties} />
        ))}
      </div>
    </div>
  );
});
