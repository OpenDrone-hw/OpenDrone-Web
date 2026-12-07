import {forwardRef, useEffect, useImperativeHandle, useRef} from 'react';
import {drawPlacements, loadSheet, type LineSheet} from './lines';
import {STOPS, type Backdrop as BackdropDef} from '../story';
import {manifest} from '../drones';

/*
 * The flare behind the drone: the real KiCad drawing of the board the story is
 * on, in faint gold hairlines, and at the flight controller its six copper
 * layers fanning apart. Both sit behind the transparent WebGL canvas.
 *
 * Cheap by construction: a sheet is parsed in idle time before it is needed,
 * drawn complete into its own bitmap in idle time too, and on a stop copied in
 * while hidden and faded up with CSS; parallax is a CSS transform the scene writes, so the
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
const MAX_DPR = 1.5;
const SETTLE_MS = 1000;

const idle = (fn: () => void) =>
  'requestIdleCallback' in window ? requestIdleCallback(fn, {timeout: 4000}) : (setTimeout(fn, 400) as unknown as number);

// encodeURI keeps the '+' in sheet names literal: an encoded %2B is not found by the static server.
const sheetUrl = (path: string) => encodeURI(`/schematics/${path}.svg`);

export const Backdrop = forwardRef<BackdropHandle, {model: string; reduced?: boolean}>(function Backdrop({model}, ref) {
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const copper = useRef<HTMLDivElement>(null);
  const state = useRef({key: '', token: 0});
  const cache = useRef(new Map<string, {size: string; bmp: HTMLCanvasElement}>());

  useImperativeHandle(
    ref,
    () => ({
      prefetch(m: string) {
        // Only sheets a stop shows are parsed and drawn (each in its own idle
        // callback): none is wasted work that could land in a move.
        const used = new Set(STOPS.map((s) => s.backdrop?.sheet).filter(Boolean));
        for (const [key, path] of Object.entries(manifest(m).sheets))
          if (used.has(key as never))
            idle(() =>
              void loadSheet(sheetUrl(path))
                .then((sheet) => idle(() => bitmapFor(path, sheet)))
                .catch(() => {}),
            );
        // The copper masks decode ahead and are set while the layers are at
        // opacity 0, so their raster never lands in a step's frames.
        idle(() => setMasks(m));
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
        if (def?.copper) setMasks(model);
        cu.toggleAttribute('data-on', Boolean(def?.copper));
        const path = def?.sheet ? manifest(model).sheets[def.sheet] : null;
        const k = path ? `${model}:${path}` : '';
        if (k === st.key) return;
        st.key = k;
        const token = ++st.token;
        cv.style.opacity = '0';
        if (!path) return;
        void loadSheet(sheetUrl(path))
          .then((sheet) => {
            if (token !== st.token) return;
            const ready = cache.current.get(path);
            if (ready && ready.size === sizeKey()) {
              // Pre-drawn: one copy, at rest (a full-screen copy mid-move costs a frame).
              setTimeout(() => token === st.token && reveal(cv, ready.bmp), SETTLE_MS);
              return;
            }
            // Not drawn yet: draw once the camera has settled, never during a move.
            setTimeout(() => {
              if (token !== st.token) return;
              const b = bitmapFor(path, sheet);
              if (b) reveal(cv, b);
            }, SETTLE_MS);
          })
          .catch(() => {});
        void key;
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [model],
  );

  function setMasks(m: string) {
    const cu = copper.current;
    if (!cu || cu.dataset.loaded === m) return;
    cu.dataset.loaded = m;
    const art = manifest(m).boards.fc.art;
    cu.querySelectorAll<HTMLElement>('[data-layer]').forEach((el) => {
      const src = `/boards/${art}/layer-${el.dataset.layer}-w1024.webp`;
      const img = new Image();
      img.src = src;
      const apply = () => {
        if (cu.dataset.loaded !== m) return;
        el.style.maskImage = `url(${src})`;
        el.style.setProperty('-webkit-mask-image', `url(${src})`);
      };
      img.decode().then(apply, apply);
    });
  }

  /** Viewport size and pixel ratio the bitmaps were drawn for. */
  function sizeKey() {
    const cv = canvas.current;
    const dpr = Math.min(devicePixelRatio || 1, MAX_DPR);
    return cv ? `${cv.clientWidth}x${cv.clientHeight}@${dpr}` : '';
  }

  /** The complete drawing of a sheet at the current size, drawn once and kept. */
  function bitmapFor(path: string, sheet: LineSheet): HTMLCanvasElement | null {
    const key = sizeKey();
    const hit = cache.current.get(path);
    if (hit && hit.size === key) return hit.bmp;
    const cv = canvas.current;
    if (!cv) return null;
    const W = cv.clientWidth;
    const H = cv.clientHeight;
    if (!W || !H) return null;
    const dpr = Math.min(devicePixelRatio || 1, MAX_DPR);
    const bmp = hit?.bmp ?? document.createElement('canvas');
    bmp.width = Math.round(W * dpr);
    bmp.height = Math.round(H * dpr);
    const ctx = bmp.getContext('2d');
    if (!ctx) return null;
    // The drawing fills the right of the screen, behind the subject, a little
    // larger than the viewport so parallax never shows an edge.
    const cell = {x: W * 0.3, y: H * 0.02, w: W * 0.78, h: H * 0.96};
    const scale = Math.min(cell.w / sheet.box.w, cell.h / sheet.box.h);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    drawPlacements(ctx, [{sheet, cx: cell.x + cell.w / 2, cy: cell.y + cell.h / 2, scale, alpha: 1, width: 0.8, progress: 1.2}]);
    cache.current.set(path, {size: key, bmp});
    return bmp;
  }

  /** Copies a finished drawing in (the canvas is hidden) and fades it up. */
  function reveal(cv: HTMLCanvasElement, bmp: HTMLCanvasElement) {
    // A new 2D buffer only when the size changed (resize), not per stop.
    if (cv.width !== bmp.width) cv.width = bmp.width;
    if (cv.height !== bmp.height) cv.height = bmp.height;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.drawImage(bmp, 0, 0);
    cv.style.opacity = String(SHEET_ALPHA);
  }

  useEffect(() => {
    const st = state.current;
    return () => {
      st.token++;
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
