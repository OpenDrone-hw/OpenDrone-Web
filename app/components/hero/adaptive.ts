import type * as THREE from 'three';

/**
 * Adaptive resolution for a render-on-demand scene: when most recent frames
 * come in slower than about 45 fps, the pixel ratio steps down by 0.25 (never
 * below `min`) and stays there for the session. One slow frame (a shader, an
 * upload) does not count: it takes a sustained run of them.
 *
 * Feed `tick(dt)` the interval (seconds) of every frame actually rendered
 * while animating, and call `reset()` when the loop wakes from idle (the
 * first intervals after a pause are not frame times). `ratio` is the pixel
 * ratio to render at; `tick` returns true when it changed (apply it with
 * `applyPixelRatio`).
 */
export function adaptiveResolution(opts: {max: number; min?: number}) {
  const max = Math.min(typeof devicePixelRatio === 'number' ? devicePixelRatio : 1, opts.max);
  const min = Math.min(max, opts.min ?? 1);
  let ratio = max;
  const WINDOW = 40;
  // A ring of the last WINDOW frames (1 = slow) and its running count: no
  // allocation per frame.
  const ring = new Uint8Array(WINDOW);
  let filled = 0;
  let head = 0;
  let count = 0;
  let skip = 0;
  const clear = () => {
    ring.fill(0);
    filled = head = count = 0;
  };
  return {
    get ratio() {
      return ratio;
    },
    reset() {
      skip = 3;
      clear();
    },
    tick(dt: number) {
      if (skip > 0) {
        skip--;
        return false;
      }
      const s = dt > 1 / 45 ? 1 : 0;
      count += s - ring[head];
      ring[head] = s;
      head = (head + 1) % WINDOW;
      if (filled < WINDOW) filled++;
      if (filled < WINDOW || ratio <= min || count <= WINDOW * 0.6) return false;
      ratio = Math.max(min, ratio - 0.25);
      clear();
      return true;
    },
  };
}

/** Apply a pixel ratio to a renderer without changing its CSS size. */
export function applyPixelRatio(renderer: THREE.WebGLRenderer, ratio: number, w: number, h: number) {
  if (Math.abs(renderer.getPixelRatio() - ratio) < 1e-3) return;
  renderer.setPixelRatio(ratio);
  renderer.setSize(w, h, false);
}
