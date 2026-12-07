import {useEffect, useRef, useState} from 'react';
import {frame, loadSubject, makeStage} from './scene';
import {POSES, SPINS, type PartKey} from './poses';

/*
 * The live part in an open parts-index row. It loads only the part's own GLB,
 * fades in exactly over the baked still (same pose, same framing), makes one
 * slow eased turn so you see every side, then stops. Drag (or arrow keys) turns
 * it with weight; it renders only while it is moving or being dragged.
 */

const easeInOut = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);

export function Turntable({model, part, active, label}: {model: string; part: PartKey; active: boolean; label: string}) {
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);
  const [deg, setDeg] = useState(0);
  const api = useRef<{nudge: (rad: number) => void} | null>(null);

  useEffect(() => {
    const c = canvas.current;
    const h = host.current;
    if (!c || !h) return;
    const stage = makeStage(c);
    const ac = new AbortController();
    let raf = 0;
    let disposed = false;
    let angle = 0;
    let vel = 0;
    let dragging = false;
    // The one intro turn, then an optional eased nudge target.
    let tween: {from: number; to: number; t0: number; dur: number} | null = null;
    let last = 0;
    let loaded: Awaited<ReturnType<typeof loadSubject>> | null = null;

    const size = () => {
      const r = h.getBoundingClientRect();
      const dpr = Math.min(devicePixelRatio, 2);
      stage.renderer.setPixelRatio(dpr);
      stage.renderer.setSize(r.width, r.height, false);
      if (loaded) frame(stage.camera, loaded, POSES[part], r.width / Math.max(1, r.height), SPINS);
    };
    const draw = () => {
      if (!loaded) return;
      loaded.pivot.rotation.y = angle;
      stage.renderer.render(stage.scene, stage.camera);
    };
    const loop = (t: number) => {
      raf = 0;
      const dt = last ? Math.min(0.05, (t - last) / 1000) : 1 / 60;
      last = t;
      let moving = false;
      if (tween) {
        const k = Math.min(1, (t - tween.t0) / tween.dur);
        angle = tween.from + (tween.to - tween.from) * easeInOut(k);
        if (k >= 1) tween = null;
        else moving = true;
      } else if (!dragging && Math.abs(vel) > 0.0004) {
        angle += vel;
        vel *= Math.pow(0.92, dt * 60);
        moving = true;
      } else if (dragging) moving = true;
      draw();
      if (moving && !disposed) raf = requestAnimationFrame(loop);
      else last = 0;
    };
    const kick = () => {
      if (!raf && !disposed) raf = requestAnimationFrame(loop);
    };
    api.current = {
      nudge(rad) {
        tween = {from: angle, to: angle + rad, t0: performance.now(), dur: 650};
        vel = 0;
        kick();
      },
    };

    void loadSubject(model, part, stage.renderer, ac.signal)
      .then((l) => {
        if (disposed) {
          l.dispose();
          return;
        }
        loaded = l;
        stage.scene.add(l.pivot);
        size();
        draw();
        setReady(true);
        // The intro turn starts after the crossfade has landed.
        setTimeout(() => {
          if (disposed || dragging) return;
          tween = {from: 0, to: Math.PI * 2, t0: performance.now(), dur: 3600};
          kick();
        }, 450);
      })
      .catch(() => {});

    const ro = new ResizeObserver(() => {
      size();
      draw();
    });
    ro.observe(h);

    let px = 0;
    let lastMove = 0;
    const down = (e: PointerEvent) => {
      dragging = true;
      tween = null;
      vel = 0;
      px = e.clientX;
      lastMove = performance.now();
      h.setPointerCapture(e.pointerId);
      kick();
    };
    const move = (e: PointerEvent) => {
      if (!dragging) return;
      const dx = e.clientX - px;
      px = e.clientX;
      const d = (dx / h.clientWidth) * Math.PI * 1.6;
      angle += d;
      const now = performance.now();
      vel = d * Math.min(1, 16 / Math.max(1, now - lastMove));
      lastMove = now;
    };
    const up = () => {
      dragging = false;
      if (performance.now() - lastMove > 80) vel = 0;
      kick();
    };
    h.addEventListener('pointerdown', down);
    h.addEventListener('pointermove', move);
    h.addEventListener('pointerup', up);
    h.addEventListener('pointercancel', up);

    return () => {
      disposed = true;
      ac.abort();
      cancelAnimationFrame(raf);
      ro.disconnect();
      h.removeEventListener('pointerdown', down);
      h.removeEventListener('pointermove', move);
      h.removeEventListener('pointerup', up);
      h.removeEventListener('pointercancel', up);
      loaded?.dispose();
      stage.dispose();
      api.current = null;
    };
  }, [model, part]);

  return (
    <div
      ref={host}
      className={`ed-turn${ready ? ' is-ready' : ''}`}
      tabIndex={active && ready ? 0 : -1}
      role="slider"
      aria-label={`${label}, 3D view: turn it with the arrow keys or by dragging`}
      aria-valuemin={0}
      aria-valuemax={330}
      aria-valuenow={deg}
      aria-valuetext={`${deg} degrees`}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          const step = e.key === 'ArrowLeft' ? -30 : 30;
          setDeg((d) => (((d + step) % 360) + 360) % 360);
          api.current?.nudge((step * Math.PI) / 180);
        }
      }}
    >
      <canvas ref={canvas} />
    </div>
  );
}
