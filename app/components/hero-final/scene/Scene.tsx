import {useEffect, useRef, type RefObject} from 'react';
import {Engine, type EngineHooks} from './engine';

/*
 * The React mount for the film (this file and what it imports is one lazy
 * chunk: three.js never loads for phones, reduced motion or no-GPU visitors).
 *
 * Drones stay warm: each drone the visitor has seen keeps its engine, paused
 * when off screen. Switching drones never goes dark: the new drone loads
 * behind the current one, and only when it is fully dressed and compiled do
 * the two crossfade; the page keeps its scroll, so the stop is kept. Hooks
 * are forwarded from the engine on screen only.
 */

type Entry = {engine: Engine; host: HTMLDivElement; ready: boolean};
const FADE_MS = 700;

export function Scene({model, section, hooks, test}: {model: string; section: RefObject<HTMLElement | null>; hooks: EngineHooks & {onEngine?: (e: Engine | null) => void}; test?: boolean}) {
  const root = useRef<HTMLDivElement>(null);
  const hooksRef = useRef(hooks);
  hooksRef.current = hooks;
  const pool = useRef(new Map<string, Entry>());
  const shown = useRef<string | null>(null);
  const wanted = useRef(model);

  useEffect(() => {
    const el = root.current;
    const sec = section.current;
    if (!el || !sec) return;
    wanted.current = model;

    const show = (m: string) => {
      const e = pool.current.get(m);
      if (!e || shown.current === m) return;
      const prevId = shown.current;
      const prev = prevId ? pool.current.get(prevId) : null;
      shown.current = m;
      e.engine.pause(false);
      e.engine.setActive(true);
      // Hidden until complete: the poster under the canvas holds the cover meanwhile.
      e.host.style.opacity = e.ready ? '1' : '0';
      hooksRef.current.onEngine?.(e.engine);
      if (test) (window as unknown as {__hf: Engine}).__hf = e.engine;
      if (prev) {
        prev.engine.setActive(false);
        prev.host.style.opacity = '0';
        setTimeout(() => {
          if (shown.current !== prevId) prev.engine.pause(true);
        }, FADE_MS + 50);
      }
    };

    const existing = pool.current.get(model);
    if (existing) {
      if (existing.ready) show(model);
      return;
    }
    const host = document.createElement('div');
    host.className = 'hf-canvas__layer';
    // Hidden from its first style: appended visible, the layer's opacity
    // transition faded the half-streamed drone out over the poster.
    host.style.opacity = '0';
    el.append(host);
    const first = shown.current === null;
    const on = () => shown.current === model;
    const proxy: EngineHooks = {
      onStop: (i) => on() && hooksRef.current.onStop?.(i),
      onFailed: () => (on() || shown.current === null) && hooksRef.current.onFailed?.(),
      onReady: () => {
        const e = pool.current.get(model);
        if (!e) return;
        e.ready = true;
        if (wanted.current === model) show(model);
        if (shown.current === model) e.host.style.opacity = '1';
        if (on()) hooksRef.current.onReady?.();
      },
      imu: (...a) => on() && hooksRef.current.imu?.(...a),
      commutation: (...a) => on() && hooksRef.current.commutation?.(...a),
      parallax: (...a) => on() && hooksRef.current.parallax?.(...a),
      labels: (a) => on() && hooksRef.current.labels?.(a),
    };
    const engine = new Engine(host, sec, model, proxy);
    // Only the page's first drone makes an entrance; a picked one crossfades in.
    engine.intro = first;
    pool.current.set(model, {engine, host, ready: false});
    if (first) {
      // The first drone renders as it streams in, faded in over the poster once complete.
      show(model);
    } else {
      // A later drone loads behind the one on screen: no input, no page writes.
      engine.setActive(false);
      host.style.opacity = '0';
    }
  }, [model, section, test]);

  useEffect(() => {
    const p = pool.current;
    return () => {
      hooksRef.current.onEngine?.(null);
      for (const e of p.values()) {
        e.engine.dispose();
        e.host.remove();
      }
      p.clear();
      shown.current = null;
    };
  }, []);

  return <div ref={root} aria-hidden="true" className="hf-canvas" />;
}
