import {useEffect, useRef} from 'react';
import * as THREE from 'three';
import {frame, loadSubject, makeStage, toImage} from './scene';
import {COVER_POSE, POSES, SPINS, STILL_SIZE, type Subject} from './poses';
import type {CoverDrawing} from './types';

/*
 * Dev-only bake page (`/lab/hero/editorial?still=od5:cover`): renders one
 * subject at still size and leaves the webp and, for the cover, the drawing
 * geometry (dimension line, prop circle, callout anchors) on window.__still,
 * where render-stills.mjs collects them. Never linked; the route only renders
 * it in dev.
 */

declare global {
  interface Window {
    __still?: {ok: boolean; error?: string; full?: string; half?: string; drawing?: CoverDrawing};
  }
}

const round = (x: number) => Math.round(x * 10000) / 10000;

export function StillStage({spec}: {spec: string}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const [model, subject] = spec.split(':') as [string, Subject];
    const [W, H] = STILL_SIZE[subject] ?? [1200, 1200];
    const c = canvas.current!;
    c.width = W;
    c.height = H;
    const stage = makeStage(c, {preserve: true});
    stage.renderer.setPixelRatio(1);
    stage.renderer.setSize(W, H, false);
    const ac = new AbortController();
    void loadSubject(model, subject, stage.renderer, ac.signal)
      .then((loaded) => {
        if (ac.signal.aborted) return;
        stage.scene.add(loaded.pivot);
        const pose = subject === 'cover' ? COVER_POSE : POSES[subject];
        frame(stage.camera, loaded, pose, W / H, subject === 'cover' ? [0] : SPINS);
        stage.renderer.render(stage.scene, stage.camera);
        const full = c.toDataURL('image/webp', 0.9);
        const half = document.createElement('canvas');
        half.width = W / 2;
        half.height = H / 2;
        const ctx = half.getContext('2d')!;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(c, 0, 0, W / 2, H / 2);
        const out: NonNullable<Window['__still']> = {ok: true, full, half: half.toDataURL('image/webp', 0.88)};
        if (subject === 'cover') out.drawing = coverDrawing(stage.camera, loaded, Number(model.replace(/\D/g, '')) || 5, W / H);
        window.__still = out;
      })
      .catch((e: unknown) => {
        // A StrictMode remount aborts the first run: not a failure.
        if (!ac.signal.aborted) window.__still = {ok: false, error: String(e)};
      });
    return () => {
      ac.abort();
      stage.dispose();
    };
  }, [spec]);
  return <canvas ref={canvas} style={{display: 'block', width: '100vw', height: 'auto', background: '#0b0a09'}} />;
}

function coverDrawing(camera: THREE.PerspectiveCamera, loaded: Awaited<ReturnType<typeof loadSubject>>, inches: number, aspect: number): CoverDrawing {
  const img = (p: THREE.Vector3) => toImage(camera, p);
  const units = [...loaded.centres.entries()];
  const of = (kind: string) => units.filter(([, u]) => u.kind === kind);
  const motors = of('motor').map(([id, u]) => ({id, c: u.c, p: img(u.c)}));
  // Silhouette in image space (aspect-corrected x so distances are true).
  const sil = loaded.samples.filter((_, i) => i % 3 === 0).map((s) => img(s));
  const X = (p: [number, number]) => p[0] * aspect;

  // Wheelbase: the motor diagonal that reads most horizontal, drawn offset
  // below the drone with extension lines, like a drawing.
  let best: {a: (typeof motors)[0]; b: (typeof motors)[0]; score: number} | null = null;
  for (let i = 0; i < motors.length; i++)
    for (let j = i + 1; j < motors.length; j++) {
      const a = motors[i];
      const b = motors[j];
      const d3 = a.c.distanceTo(b.c);
      const dx = X(b.p) - X(a.p);
      const dy = b.p[1] - a.p[1];
      const flat = Math.abs(dx) / Math.hypot(dx, dy);
      const score = d3 * 10 + flat;
      if (!best || score > best.score) best = {a, b, score};
    }
  let wheelbase: CoverDrawing['wheelbase'] = null;
  if (best) {
    let {a, b} = best;
    if (X(a.p) > X(b.p)) [a, b] = [b, a];
    const dx = X(b.p) - X(a.p);
    const dy = b.p[1] - a.p[1];
    const len = Math.hypot(dx, dy);
    // Unit normal pointing down the screen.
    let nx = -dy / len;
    let ny = dx / len;
    if (ny < 0) {
      nx = -nx;
      ny = -ny;
    }
    let off = 0;
    for (const s of sil) off = Math.max(off, (X(s) - X(a.p)) * nx + (s[1] - a.p[1]) * ny);
    off += 0.03;
    const shift = (p: [number, number]): [number, number] => [round(p[0] + (nx * off) / aspect), round(p[1] + ny * off)];
    wheelbase = {
      a: [round(a.p[0]), round(a.p[1])],
      b: [round(b.p[0]), round(b.p[1])],
      a2: shift(a.p),
      b2: shift(b.p),
      mm: Math.round(a.c.distanceTo(b.c) * 1000),
    };
  }

  // The prop circle on the motor nearest the lens (lowest on screen).
  const near = [...motors].sort((m, n) => n.p[1] - m.p[1])[0];
  let prop: CoverDrawing['prop'] = null;
  if (near) {
    const props = of('prop');
    const pp = props.sort(([, u], [, w]) => u.c.distanceTo(near.c) - w.c.distanceTo(near.c))[0]?.[1];
    // The sweep is measured from the blades: the farthest vertex from the shaft.
    let r = (inches * 0.0254) / 2;
    let y = near.c.y;
    if (pp?.pts?.length) {
      r = 0;
      let ys = 0;
      for (const q of pp.pts) {
        r = Math.max(r, Math.hypot(q.x - near.c.x, q.z - near.c.z));
        ys += q.y;
      }
      y = ys / pp.pts.length;
    }
    const pts: Array<[number, number]> = [];
    for (let k = 0; k < 64; k++) {
      const t = (k / 64) * Math.PI * 2;
      pts.push(img(new THREE.Vector3(near.c.x + Math.cos(t) * r, y, near.c.z + Math.sin(t) * r)).map(round) as [number, number]);
    }
    prop = {mm: Math.round(r * 2000), points: pts, label: img(new THREE.Vector3(near.c.x, y, near.c.z)).map(round) as [number, number]};
  }

  // Callout anchors: the boards, the near motor, the nearest arm.
  const at = (id: string | undefined) => (id ? loaded.centres.get(id)?.c : undefined);
  const arm = of('arm')
    .filter(([, u]) => !near || u.c.distanceTo(near.c) > 0.03)
    .sort(([, u], [, w]) => img(w.c)[1] - img(u.c)[1])[0]?.[0];
  const anchors: CoverDrawing['callouts'] = [];
  const want: Array<[CoverDrawing['callouts'][0]['key'], THREE.Vector3 | undefined]> = [
    ['fc', at(of('fc')[0]?.[0])],
    ['esc', at(of('esc')[0]?.[0])],
    ['rx', at(of('rx')[0]?.[0])],
    ['motor', near?.c],
    ['frame', at(arm)],
  ];
  // Each label sits a fixed reach from its anchor, in the direction that keeps
  // it farthest from every other label and anchor.
  const placed: Array<[number, number]> = [];
  const allAnchors = want.filter(([, p]) => p).map(([, p]) => img(p!));
  for (const [key, p] of want) {
    if (!p) continue;
    const ap = img(p);
    let bestL: [number, number] = [ap[0], ap[1] - 0.08];
    let bestS = -Infinity;
    for (let k = 0; k < 16; k++) {
      const t = (k / 16) * Math.PI * 2;
      const l: [number, number] = [ap[0] + (Math.cos(t) * 0.085) / aspect, ap[1] + Math.sin(t) * 0.085];
      if (l[0] < 0.04 || l[0] > 0.9 || l[1] < 0.05 || l[1] > 0.95) continue;
      let s = Infinity;
      for (const o of [...placed, ...allAnchors.filter((x) => x !== ap)]) s = Math.min(s, Math.hypot((o[0] - l[0]) * aspect, o[1] - l[1]));
      // Prefer labels above their anchors: they read like a drawing's balloons.
      s += Math.sin(t) < 0 ? 0.02 : 0;
      if (s > bestS) {
        bestS = s;
        bestL = l;
      }
    }
    placed.push(bestL);
    anchors.push({key, at: [round(ap[0]), round(ap[1])], label: [round(bestL[0]), round(bestL[1])]});
  }
  return {wheelbase, prop, callouts: anchors};
}
