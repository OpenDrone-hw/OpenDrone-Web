// Boards: drop the faces of the copper pads and silkscreen that nobody can see.
//
// Pads (padgold) and ink (silk) are thin slabs on the board faces: 35 um of
// copper, a few um of ink. Their side walls are thinner than a pixel in every
// shot, and the face that lies on the soldermask is covered by it. Only the
// face pointing away from the board is ever seen, so only it is kept (plus
// the barrels of plated holes, which run through the board): about three
// quarters of the pad and ink triangles, and most of a board's.
//
// A board lies flat in the assembly (CAD z up). The board's mid plane comes
// from its fr4 primitive; a triangle is kept when its normal is within 60
// degrees of the board normal on its own side of that plane.
//
//   import {dropHiddenBoardFaces} from './board-faces.mjs'   (compress-explode.mjs, board chunks)
//   node board-faces.mjs <board.glb> [...]                   re-encode shipped chunks in place
import {makeIO} from './io.mjs';
import {reorder, meshopt, prune} from '@gltf-transform/functions';
import {MeshoptEncoder} from 'meshoptimizer';
import {statSync} from 'node:fs';

const THIN = /^(padgold|silk)\|/;
// A face taller than this (metres) is not a slab wall: a plated hole's barrel.
const TALL = 0.00015;

const xf = (m, p) => [0, 1, 2].map((r) => m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r]);

function positions(prim, m) {
  const a = prim.getAttribute('POSITION');
  const n = a.getCount();
  const out = new Float64Array(n * 3);
  const e = [];
  const norm = a.getNormalized();
  const k = norm ? ({5120: 127, 5121: 255, 5122: 32767, 5123: 65535}[a.getComponentType()] ?? 1) : 1;
  for (let i = 0; i < n; i++) {
    a.getElement(i, e);
    const w = xf(m, norm && Math.abs(e[0]) > 1.0001 ? [e[0] / k, e[1] / k, e[2] / k] : e);
    out[i * 3] = w[0];
    out[i * 3 + 1] = w[1];
    out[i * 3 + 2] = w[2];
  }
  return out;
}

export function dropHiddenBoardFaces(doc, log = console.log) {
  let before = 0;
  let after = 0;
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const prims = mesh.listPrimitives();
    const fr4 = prims.find((p) => /^fr4\|/.test(p.getMaterial()?.getName() ?? ''));
    if (!fr4 || !prims.some((p) => THIN.test(p.getMaterial()?.getName() ?? ''))) continue;
    const m = node.getWorldMatrix();
    const fp = positions(fr4, m);
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 2; i < fp.length; i += 3) {
      lo = Math.min(lo, fp[i]);
      hi = Math.max(hi, fp[i]);
    }
    const mid = (lo + hi) / 2;
    for (const p of prims) {
      if (!THIN.test(p.getMaterial()?.getName() ?? '')) continue;
      const P = positions(p, m);
      const idx = p.getIndices();
      const src = idx.getArray();
      const keep = [];
      for (let t = 0; t < src.length; t += 3) {
        const [a, b, c] = [src[t] * 3, src[t + 1] * 3, src[t + 2] * 3];
        const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
        const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const len = Math.hypot(nx, ny, nz) || 1;
        const side = (P[a + 2] + P[b + 2] + P[c + 2]) / 3 - mid;
        // Plated holes: their barrel spans the board, far taller than a slab wall.
        const tall = Math.max(P[a + 2], P[b + 2], P[c + 2]) - Math.min(P[a + 2], P[b + 2], P[c + 2]) > TALL;
        if (tall || (Math.abs(nz / len) > 0.5 && Math.sign(nz) === Math.sign(side))) keep.push(src[t], src[t + 1], src[t + 2]);
      }
      before += src.length / 3;
      after += keep.length / 3;
      idx.setArray(new src.constructor(keep));
    }
  }
  log(`  hidden pad and ink faces: ${before} -> ${after} triangles`);
  return {before, after};
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await MeshoptEncoder.ready;
  const io = await makeIO();
  for (const f of process.argv.slice(2)) {
    const b0 = statSync(f).size;
    const doc = await io.read(f);
    dropHiddenBoardFaces(doc);
    // Already quantized by compress-explode: reorder drops the unused
    // vertices, then the same meshopt encoding (16-bit positions on boards).
    await doc.transform(prune({keepAttributes: true}), reorder({encoder: MeshoptEncoder}));
    await doc.transform(meshopt({encoder: MeshoptEncoder, level: 'high', quantizePosition: 16}));
    await io.write(f, doc);
    console.log(`${f}: ${(b0 / 1024).toFixed(0)} KB -> ${(statSync(f).size / 1024).toFixed(0)} KB`);
  }
}
