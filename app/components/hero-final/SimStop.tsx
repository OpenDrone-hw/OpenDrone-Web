import {useEffect, useRef, useState} from 'react';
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

/** Idle-time warm-up: the chunk, then the build's model and shaders. */
export function warmSim(buildId: string) {
  const go = () =>
    void loadSim()
      .then((m) => m.preloadSim(buildId))
      .catch(() => {});
  if ('requestIdleCallback' in window) requestIdleCallback(go, {timeout: 6000});
  else setTimeout(go, 1500);
}

export function SimStop({model, label, active, reduced, onExit}: {model: string; label: string; active: boolean; reduced: boolean; onExit: () => void}) {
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
        await m.preloadSim(model);
        handle.current?.dispose();
        handle.current = m.mountSim(el, {
          buildId: model,
          reducedMotion: reduced,
          onExit: () => {
            handle.current?.dispose();
            handle.current = null;
            setState('idle');
            onExit();
          },
        });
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
          <p className="hf-osd__warn">DISARMED</p>
          <button type="button" className="hf-osd__arm" onClick={fly} disabled={state === 'loading'}>
            {state === 'loading' ? SIM_COPY.loading : state === 'failed' ? 'The simulator did not load. Try again' : SIM_COPY.start}
          </button>
          <p className="hf-osd__line">{SIM_COPY.intro}</p>
          <ul className="hf-osd__keys">
            {SIM_COPY.controls.map((c) => (
              <li key={c.action}>
                <span>{c.action}</span> {c.keys}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
