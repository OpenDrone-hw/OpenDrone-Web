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
  return {solid};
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
  // The diagonal that reads most horizontal, lifted straight up just far
  // enough that each end clears its own motor's prop: short extension lines.
  type Dim = {a: THREE.Vector3; b: THREE.Vector3; dir: THREE.Vector3; s: number};
  let best: Dim | null = null;
  let flattest = -1;
  for (let i = 0; i < motors.length; i++)
    for (let j = i + 1; j < motors.length; j++) {
      const a = motors[i].c;
      const b = motors[j].c;
      const far = motors.filter((m) => m !== motors[i]).sort((m, o) => o.c.distanceTo(a) - m.c.distanceTo(a))[0];
      if (far !== motors[j]) continue;
      const pa = px(a);
      const pb = px(b);
      const flat = Math.abs(pb[0] - pa[0]) / Math.hypot(pb[0] - pa[0], pb[1] - pa[1]);
      if (flat <= flattest) continue;
      flattest = flat;
      for (let s = 0.006; s < 0.3; s += 0.002) {
        const a2 = a.clone().addScaledVector(up, s);
        const b2 = b.clone().addScaledVector(up, s);
        let clear = true;
        for (const k of [0, 0.04, 0.08, 0.12, 0.88, 0.92, 0.96, 1]) {
          const p = px(a2.clone().lerp(b2, k));
          if (solid(p[0], p[1], 6)) clear = false;
        }
        if (clear) {
          best = {a, b, dir: up.clone(), s: s + 0.006};
          break;
        }
      }
    }

  // 2. Frame the craft as large as round one, with the dimension in frame.
  const extra: THREE.Vector3[] = [];
  if (best) extra.push(best.a.clone().addScaledVector(best.dir, best.s * 1.12), best.b.clone().addScaledVector(best.dir, best.s * 1.12));
  frame(camera, {...loaded, samples: [...loaded.samples, ...extra]}, {...COVER_POSE, fill: 0.92}, aspect);
  renderer.render(scene, camera);
  const mask = readMask(stage, W, H);
  solid = mask.solid;
  const n = (p: [number, number]): [number, number] => [round(p[0] / W), round(p[1] / H)];

  let wheelbase: CoverDrawing['wheelbase'] = null;
  const keepOut: Array<{p: [number, number]; r: number}> = [];
  const segs: Array<[[number, number], [number, number]]> = [];
  const exts: Array<[[number, number], [number, number]]> = [];
  if (best) {
    const a = px(best.a);
    const b = px(best.b);
    const a2 = px(best.a.clone().addScaledVector(best.dir, best.s));
    const b2 = px(best.b.clone().addScaledVector(best.dir, best.s));
    const [l, r] = a2[0] <= b2[0] ? [[a, a2], [b, b2]] : [[b, b2], [a, a2]];
    wheelbase = {a: n(l[0]), b: n(r[0]), a2: n(l[1]), b2: n(r[1]), mm: Math.round(best.a.distanceTo(best.b) * 1000)};
    keepOut.push({p: [(a2[0] + b2[0]) / 2, (a2[1] + b2[1]) / 2], r: 150});
    segs.push([a2, b2]);
    exts.push([a, a2], [b, b2]);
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

  // 3. Balloons, like an assembly drawing: from each part the shortest way
  // out of the silhouette, a straight run, then a short horizontal shelf to
  // the balloon. Short leaders, spaced balloons, nothing crossing.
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
  // Image px per CSS px at the desktop plate (~1000 px wide for 2400).
  const CSS = W / 1000;
  const GAP = 52 * CSS;
  const MAX = 160 * CSS;
  const SHELF = 18 * CSS;
  const BALLOON = {rx: 22 * CSS, ry: 15 * CSS};
  type P = [number, number];
  const distSeg = (p: P, [a, b]: [P, P]) => {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t);
  };
  const cross = (p1: P, p2: P, p3: P, p4: P) => {
    const d = (a: P, b: P, c: P) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    return d(p1, p2, p3) * d(p1, p2, p4) < 0 && d(p3, p4, p1) * d(p3, p4, p2) < 0;
  };
  // A balloon's box is free when no drone pixel is under it (dark gaps count).
  const boxFree = (c: P) => {
    for (let y = -BALLOON.ry; y <= BALLOON.ry; y += BALLOON.ry / 2)
      for (let x = -BALLOON.rx; x <= BALLOON.rx; x += BALLOON.rx / 3) if (solid(c[0] + x, c[1] + y, 3 * CSS)) return false;
    return true;
  };
  const placed: P[] = [];
  const lines: Array<[P, P]> = [...segs, ...exts];
  const callouts: CoverDrawing['callouts'] = [];
  for (const [key, p] of want) {
    if (!p) continue;
    const ap = px(p);
    let pick: {elbow: P; label: P; len: number} | null = null;
    for (let k = 0; k < 48; k++) {
      const t = (k / 48) * Math.PI * 2;
      for (let r = 20 * CSS; r <= MAX; r += 4 * CSS) {
        const elbow: P = [ap[0] + Math.cos(t) * r, ap[1] + Math.sin(t) * r];
        const side = Math.cos(t) >= 0 ? 1 : -1;
        const label: P = [elbow[0] + side * (SHELF + BALLOON.rx), elbow[1]];
        const len = r + SHELF;
        if (pick && len >= pick.len) break;
        if (label[0] < BALLOON.rx + 8 || label[0] > W - BALLOON.rx - 8 || label[1] < BALLOON.ry + 8 || label[1] > H - BALLOON.ry - 8) continue;
        if (!boxFree(label)) continue;
        if (placed.some((o) => Math.hypot(o[0] - label[0], o[1] - label[1]) < GAP)) continue;
        if (keepOut.some((o) => Math.hypot(o.p[0] - label[0], o.p[1] - label[1]) < o.r * 0.6)) continue;
        if (segs.some((sg) => distSeg(label, sg) < BALLOON.ry + 10)) continue;
        const legs: Array<[P, P]> = [[ap, elbow], [elbow, label]];
        if (legs.some(([u, v]) => lines.some(([q, w]) => cross(u, v, q, w)))) continue;
        if (placed.some((o) => legs.some((lg) => distSeg(o, lg) < BALLOON.ry + 4))) continue;
        pick = {elbow, label, len};
        break;
      }
    }
    if (!pick) continue;
    placed.push(pick.label);
    lines.push([ap, pick.elbow], [pick.elbow, pick.label]);
    callouts.push({key, at: n(ap), elbow: n(pick.elbow), label: n(pick.label)});
  }
  return {wheelbase, prop, callouts};
}
