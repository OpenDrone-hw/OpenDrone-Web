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
  const slow: boolean[] = [];
  let skip = 0;
  return {
    get ratio() {
      return ratio;
    },
    reset() {
      skip = 3;
      slow.length = 0;
    },
    tick(dt: number) {
      if (skip > 0) {
        skip--;
        return false;
      }
      slow.push(dt > 1 / 45);
      if (slow.length > WINDOW) slow.shift();
      if (slow.length < WINDOW || ratio <= min) return false;
      let n = 0;
      for (const x of slow) if (x) n++;
      if (n <= WINDOW * 0.6) return false;
      ratio = Math.max(min, ratio - 0.25);
      slow.length = 0;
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
