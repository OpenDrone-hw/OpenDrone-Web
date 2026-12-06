import {useEffect, useRef, useState} from 'react';
import type * as THREE from 'three';
import type {Assembly} from '~/components/hero/assets';
import {SIM_COPY} from './data/copy';

/*
 * The last stop: the film hands over to the simulator. The bridge is the
 * goggles' OSD (craft name, DISARMED, the one action); "Fly it" mounts the
 * simulator in place. The sim module and its assets were fetched and
 * compiled from idle time during the story (preloadSim), so mounting is
 * instant on a warm page; on a cold one the button says it is loading.
 */

type SimModule = typeof import('./sim');
let simModule: Promise<SimModule> | null = null;
const loadSim = () => (simModule ??= import('./sim'));

/** What the sim borrows from the film: its WebGL renderer and the loaded drone. */
export type SimHost = {renderer: THREE.WebGLRenderer; assembly: Assembly | null; busy: boolean; pause(on: boolean): void; wake(): void};

/**
 * Idle-time warm-up: the chunk, then the sim's world and shaders on the
 * film's own renderer and model, then the poster for the last stop (the sim's
 * first frame), rendered only while the film is at rest.
 */
const posterSize = () => {
  const k = Math.min(2, devicePixelRatio || 1);
  const w = Math.min(2560, Math.round(innerWidth * k));
  return {width: w, height: Math.round((w * innerHeight) / innerWidth)};
};

export function warmSim(buildId: string, host: SimHost | null, onPoster?: (url: string) => void, posterOk: () => boolean = () => true) {
  const idle = (fn: () => void, t = 6000) => ('requestIdleCallback' in window ? requestIdleCallback(fn, {timeout: t}) : setTimeout(fn, 1500));
  const share = () => (host ? {renderer: host.renderer, assets: host.assembly ?? undefined} : {});
  const poster = (m: SimModule, tries = 0) => {
    // The sim clones the film's model as it is dressed: the poster waits for a
    // stop where the drone is solid (the kit), and for the film to be at rest.
    if (!posterOk()) {
      setTimeout(() => poster(m, tries), 500);
      return;
    }
    if (host?.busy && tries < 40) {
      setTimeout(() => idle(() => poster(m, tries + 1), 2000), 500);
      return;
    }
    void m
      // At the display's real pixel size (up to 2x), so the backdrop is never upscaled.
      .simPoster(buildId, {...share(), ...posterSize()})
      .then((url) => {
        // The poster drew on the film's canvas: the film draws its own frame back.
        host?.wake();
        if (url) onPoster?.(url);
      })
      .catch(() => {});
  };
  // The chunk, the sim's own preload and the poster each run in their own idle
  // callback: none of them shares a task with another.
  const go = () =>
    void loadSim()
      .then((m) =>
        idle(() =>
          void m
            .preloadSim(buildId, share())
            .then(() => idle(() => poster(m)))
            .catch(() => {}),
        ),
      )
      .catch(() => {});
  if ('requestIdleCallback' in window) requestIdleCallback(go, {timeout: 6000});
  else setTimeout(go, 1500);
}

/** The film's renderer is going away: let the sim drop what it built on it. */
export function releaseSimIfLoaded() {
  void simModule?.then((m) => m.releaseSim()).catch(() => {});
}

export function SimStop({model, label, active, reduced, onExit, host}: {model: string; label: string; active: boolean; reduced: boolean; onExit: () => void; host: () => SimHost | null}) {
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'flying' | 'failed'>('idle');
  const handle = useRef<{dispose(): void} | null>(null);

  // Leaving the stop or switching drones ends the flight.
  useEffect(() => {
    if (active) return;
    handle.current?.dispose();
    handle.current = null;
    setState('idle');
  }, [active, model]);
  useEffect(() => () => handle.current?.dispose(), []);

  const fly = () => {
    const el = box.current;
    if (!el || state === 'loading') return;
    setState('loading');
    loadSim()
      .then(async (m) => {
        const h = host();
        const share = h ? {renderer: h.renderer, assets: h.assembly ?? undefined} : {};
        await m.preloadSim(model, share);
        handle.current?.dispose();
        // The film stops drawing while the sim has its renderer; it resumes on hand-back.
        h?.pause(true);
        const sim = m.mountSim(el, {
          buildId: model,
          reducedMotion: reduced,
          ...share,
          onExit: () => {
            handle.current?.dispose();
            handle.current = null;
            setState('idle');
            onExit();
          },
        });
        handle.current = {
          dispose() {
            sim.dispose();
            h?.pause(false);
          },
        };
        setState('flying');
      })
      .catch(() => setState('failed'));
  };

  return (
    <div className={`hf-fly${active ? ' is-on' : ''}`} data-state={state} inert={!active} aria-hidden={!active}>
      <div className="hf-fly__sim" ref={box} data-own-wheel="" />
      {state !== 'flying' ? (
        <div className="hf-osd">
          <p className="hf-osd__craft">{label}</p>
          {/* The action first: the simulator's own DISARMED state shows small once it runs. */}
          <h2 className="hf-caption__title hf-osd__title" tabIndex={-1}>
            Fly it
          </h2>
          <button type="button" className="hf-osd__arm" onClick={fly} disabled={state === 'loading'}>
            {state === 'loading' ? SIM_COPY.loading : state === 'failed' ? 'The simulator did not load. Try again' : 'Start the simulator'}
          </button>
          <p className="hf-osd__line">Space or a gamepad button arms it, Esc leaves. The flight physics are an approximation, not a measurement of these parts.</p>
        </div>
      ) : null}
    </div>
  );
}
