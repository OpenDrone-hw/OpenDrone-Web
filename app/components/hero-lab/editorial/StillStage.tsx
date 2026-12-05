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
        let drawing: CoverDrawing | undefined;
        if (subject === 'cover') {
          drawing = bakeCover(stage, loaded, Number(model.replace(/\D/g, '')) || 5, W, H);
        } else {
          frame(stage.camera, loaded, POSES[subject], W / H, SPINS);
          stage.renderer.render(stage.scene, stage.camera);
        }
        const full = c.toDataURL('image/webp', 0.9);
        const half = document.createElement('canvas');
        half.width = W / 2;
        half.height = H / 2;
        const ctx = half.getContext('2d')!;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(c, 0, 0, W / 2, H / 2);
        window.__still = {ok: true, full, half: half.toDataURL('image/webp', 0.88), drawing};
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

type Stage = ReturnType<typeof makeStage>;
type Loaded = Awaited<ReturnType<typeof loadSubject>>;

/** The rendered alpha as a lookup: is there drone within r pixels of (x, y)? */
function readMask(stage: Stage, W: number, H: number) {
  const gl = stage.renderer.getContext();
  const buf = new Uint8Array(W * H * 4);
  gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, buf);
  const at = (x: number, y: number) => {
    const px = Math.round(x);
    const py = Math.round(y);
    if (px < 0 || py < 0 || px >= W || py >= H) return false;
    return buf[((H - 1 - py) * W + px) * 4 + 3] > 8;
  };
  const solid = (x: number, y: number, r: number) => {
    if (at(x, y)) return true;
    for (const k of [0.34, 0.67, 1])
      for (let i = 0; i < 16; i++) {
        const t = (i / 16) * Math.PI * 2;
        if (at(x + Math.cos(t) * r * k, y + Math.sin(t) * r * k)) return true;
      }
    return false;
  };
  // The craft's convex hull: "outside the silhouette" the way the eye reads it,
  // so a balloon never sits in a gap between arms.
  const pts: Array<[number, number]> = [];
  for (let y = 0; y < H; y += 6) for (let x = 0; x < W; x += 6) if (at(x, y)) pts.push([x, y]);
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const crossZ = (o: [number, number], a: [number, number], b: [number, number]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: Array<[number, number]> = [];
  for (const p of pts) {
    while (lower.length >= 2 && crossZ(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: Array<[number, number]> = [];
  for (const p of [...pts].reverse()) {
    while (upper.length >= 2 && crossZ(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  const hull = [...lower.slice(0, -1), ...upper.slice(0, -1)];
  /** Signed distance to the hull: negative inside. */
  const hullDist = (x: number, y: number) => {
    let inside = true;
    let d = Infinity;
    for (let i = 0; i < hull.length; i++) {
      const a = hull[i];
      const b = hull[(i + 1) % hull.length];
      if (crossZ(a, b, [x, y]) < 0) inside = false;
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
      d = Math.min(d, Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t));
    }
    return inside ? -d : d;
  };
  return {solid, hullDist};
}

/*
 * The cover and its drawing, done like a drawing: the wheelbase dimension is
 * the motor-axis diagonal moved straight up or down off the craft (so its
 * extension lines are true verticals), far enough that it clears the silhouette; the
 * cover is then framed to hold the craft and its dimension. Balloons go on the
 * nearest free paper, never on the craft, never closer than a set spacing.
 */
function bakeCover(stage: Stage, loaded: Loaded, inches: number, W: number, H: number): CoverDrawing {
  const {camera, renderer, scene} = stage;
  const aspect = W / H;
  const units = [...loaded.centres.entries()];
  const of = (kind: string) => units.filter(([, u]) => u.kind === kind);
  const motors = of('motor').map(([id, u]) => ({id, c: u.c}));
  const px = (p: THREE.Vector3): [number, number] => {
    const q = toImage(camera, p);
    return [q[0] * W, q[1] * H];
  };

  // 1. A loose framing to search for room around the craft.
  frame(camera, loaded, {...COVER_POSE, fill: 0.5}, aspect);
  renderer.render(scene, camera);
  let {solid} = readMask(stage, W, H);
  const up = new THREE.Vector3(0, 1, 0);
  type Dim = {a: THREE.Vector3; b: THREE.Vector3; dir: THREE.Vector3; s: number; cost: number};
  let best: Dim | null = null;
  for (let i = 0; i < motors.length; i++)
    for (let j = i + 1; j < motors.length; j++) {
      const a = motors[i].c;
      const b = motors[j].c;
      // Diagonals only: the pair farthest apart through each motor.
      const far = motors.filter((m) => m !== motors[i]).sort((m, n) => n.c.distanceTo(a) - m.c.distanceTo(a))[0];
      if (far !== motors[j]) continue;
      for (const [dir, bias] of [
        [up.clone().negate(), 1],
        [up.clone(), 1.15],
      ] as Array<[THREE.Vector3, number]>) {
        for (let s = 0.02; s < 0.4; s += 0.004) {
          const a2 = a.clone().addScaledVector(dir, s);
          const b2 = b.clone().addScaledVector(dir, s);
          let clear = true;
          for (let k = 0; k <= 40 && clear; k++) {
            const p = px(a2.clone().lerp(b2, k / 40));
            if (p[0] < 0 || p[1] < 0 || p[0] > W || p[1] > H || solid(p[0], p[1], 14)) clear = false;
          }
          if (clear) {
            const cost = s * bias;
            if (!best || cost < best.cost) best = {a, b, dir, s: s + 0.012, cost};
            break;
          }
        }
      }
    }

  // 2. Frame the craft together with its dimension, then render the still.
  const extra: THREE.Vector3[] = [];
  if (best) {
    extra.push(best.a.clone().addScaledVector(best.dir, best.s * 1.15), best.b.clone().addScaledVector(best.dir, best.s * 1.15));
  }
  frame(camera, {...loaded, samples: [...loaded.samples, ...extra]}, {...COVER_POSE, fill: 0.86}, aspect);
  renderer.render(scene, camera);
  const mask = readMask(stage, W, H);
  solid = mask.solid;
  const {hullDist} = mask;
  const n = (p: [number, number]): [number, number] => [round(p[0] / W), round(p[1] / H)];

  let wheelbase: CoverDrawing['wheelbase'] = null;
  const keepOut: Array<{p: [number, number]; r: number}> = [];
  const segs: Array<[[number, number], [number, number]]> = [];
  if (best) {
    const a = px(best.a);
    const b = px(best.b);
    const a2 = px(best.a.clone().addScaledVector(best.dir, best.s));
    const b2 = px(best.b.clone().addScaledVector(best.dir, best.s));
    const [l, r] = a2[0] <= b2[0] ? [[a, a2], [b, b2]] : [[b, b2], [a, a2]];
    wheelbase = {a: n(l[0]), b: n(r[0]), a2: n(l[1]), b2: n(r[1]), mm: Math.round(best.a.distanceTo(best.b) * 1000)};
    keepOut.push({p: [(a2[0] + b2[0]) / 2, (a2[1] + b2[1]) / 2], r: 150});
    segs.push([a2, b2]);
  }

  // The prop circle on the motor nearest the lens, at the measured sweep.
  const near = [...motors].sort((m, o) => px(o.c)[1] - px(m.c)[1])[0];
  let prop: CoverDrawing['prop'] = null;
  if (near) {
    const pp = of('prop').sort(([, u], [, w]) => u.c.distanceTo(near.c) - w.c.distanceTo(near.c))[0]?.[1];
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
    const ring: Array<[number, number]> = [];
    for (let k = 0; k < 64; k++) {
      const t = (k / 64) * Math.PI * 2;
      ring.push(px(new THREE.Vector3(near.c.x + Math.cos(t) * r, y, near.c.z + Math.sin(t) * r)));
    }
    // Its note sits on free paper beside the ring's outer edge.
    const right = ring.reduce((m, p) => (p[0] > m[0] ? p : m), ring[0]);
    let label: [number, number] = [right[0] + 24, right[1]];
    for (let dy = 0; dy < 400; dy += 12) {
      const cand = [[right[0] + 24, right[1] + dy], [right[0] + 24, right[1] - dy]] as Array<[number, number]>;
      const ok = cand.find((c) => !solid(c[0] + 90, c[1], 40) && !solid(c[0], c[1], 20) && c[0] + 230 < W);
      if (ok) {
        label = ok;
        break;
      }
    }
    keepOut.push({p: [label[0] + 110, label[1]], r: 130});
    prop = {mm: Math.round(r * 2000), points: ring.map(n), label: n(label)};
  }

  // 3. Balloons: nearest free paper to each part, spaced, off the dimension.
  const at = (id: string | undefined) => (id ? loaded.centres.get(id)?.c : undefined);
  const arm = of('arm')
    .filter(([, u]) => !near || u.c.distanceTo(near.c) > 0.03)
    .sort(([, u], [, w]) => px(w.c)[1] - px(u.c)[1])[0]?.[0];
  const want: Array<[CoverDrawing['callouts'][0]['key'], THREE.Vector3 | undefined]> = [
    ['fc', at(of('fc')[0]?.[0])],
    ['esc', at(of('esc')[0]?.[0])],
    ['rx', at(of('rx')[0]?.[0])],
    ['motor', near?.c],
    ['frame', at(arm)],
  ];
  // About 48 CSS px apart at the desktop plate width (~1000 px for 2400).
  const GAP = 130;
  const BALLOON_R = 66;
  const distSeg = (p: [number, number], [a, b]: [[number, number], [number, number]]) => {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t);
  };
  const cross = (p1: [number, number], p2: [number, number], p3: [number, number], p4: [number, number]) => {
    const d = (a: [number, number], b: [number, number], c: [number, number]) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    return d(p1, p2, p3) * d(p1, p2, p4) < 0 && d(p3, p4, p1) * d(p3, p4, p2) < 0;
  };
  const placed: Array<[number, number]> = [];
  const leaders: Array<[[number, number], [number, number]]> = [];
  const callouts: CoverDrawing['callouts'] = [];
  const centre = px(new THREE.Vector3(0, 0, 0));
  for (const [key, p] of want) {
    if (!p) continue;
    const ap = px(p);
    let pick: [number, number] | null = null;
    let pickScore = Infinity;
    for (let r = 90; r < 1600; r += 18) {
      for (let k = 0; k < 36; k++) {
        const t = (k / 36) * Math.PI * 2;
        const c: [number, number] = [ap[0] + Math.cos(t) * r, ap[1] + Math.sin(t) * r];
        if (c[0] < 70 || c[0] > W - 70 || c[1] < 50 || c[1] > H - 50) continue;
        if (hullDist(c[0], c[1]) < BALLOON_R) continue;
        if (placed.some((o) => Math.hypot(o[0] - c[0], o[1] - c[1]) < GAP)) continue;
        if (keepOut.some((o) => Math.hypot(o.p[0] - c[0], o.p[1] - c[1]) < o.r)) continue;
        if (segs.some((sg) => distSeg(c, sg) < 60)) continue;
        if (leaders.some(([a, b]) => cross(a, b, ap, c))) continue;
        if (segs.some(([a, b]) => cross(a, b, ap, c))) continue;
        // Short leaders first; between equals, pointing away from the craft.
        const out = (c[0] - centre[0]) * Math.cos(t) + (c[1] - centre[1]) * Math.sin(t) > 0 ? 0 : 40;
        const score = r + out;
        if (score < pickScore) {
          pickScore = score;
          pick = c;
        }
      }
      if (pick && r > pickScore + 60) break;
    }
    if (!pick) continue;
    placed.push(pick);
    leaders.push([ap, pick]);
    callouts.push({key, at: n(ap), label: n(pick)});
  }
  return {wheelbase, prop, callouts};
}
