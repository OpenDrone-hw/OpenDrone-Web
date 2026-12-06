import {useEffect, useRef, type RefObject} from 'react';
import {Engine, type EngineHooks} from './engine';

/*
 * The React mount for the film's engine (this file and everything it imports
 * is one lazy chunk: three.js never loads for phones, reduced motion or
 * no-GPU visitors). Hooks are read through a ref so a re-render never
 * rebuilds the scene; a new drone does.
 */
export function Scene({model, section, hooks, test}: {model: string; section: RefObject<HTMLElement | null>; hooks: EngineHooks & {onEngine?: (e: Engine | null) => void}; test?: boolean}) {
  const host = useRef<HTMLDivElement>(null);
  const hooksRef = useRef(hooks);
  hooksRef.current = hooks;

  useEffect(() => {
    const el = host.current;
    const sec = section.current;
    if (!el || !sec) return;
    const proxy: EngineHooks = {
      onStop: (i) => hooksRef.current.onStop?.(i),
      onFailed: () => hooksRef.current.onFailed?.(),
      onReady: () => hooksRef.current.onReady?.(),
      imu: (...a) => hooksRef.current.imu?.(...a),
      commutation: (...a) => hooksRef.current.commutation?.(...a),
      parallax: (...a) => hooksRef.current.parallax?.(...a),
      labels: (a) => hooksRef.current.labels?.(a),
    };
    const engine = new Engine(el, sec, model, proxy);
    hooksRef.current.onEngine?.(engine);
    if (test) (window as unknown as {__hf: Engine}).__hf = engine;
    return () => {
      hooksRef.current.onEngine?.(null);
      engine.dispose();
    };
  }, [model, section, test]);

  return <div ref={host} aria-hidden="true" className="hf-canvas" />;
}
