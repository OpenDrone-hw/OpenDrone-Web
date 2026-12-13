// Decode a meshopt GLB: dump per-primitive vertices (assembly frame, metres) as JSON.
import {readFileSync, writeFileSync} from 'node:fs';
import {MeshoptDecoder} from 'meshoptimizer';
await MeshoptDecoder.ready;
const [,, path, out] = process.argv;
const b = readFileSync(path);
const jl = b.readUInt32LE(12); const j = JSON.parse(b.subarray(20, 20 + jl).toString());
const binStart = 20 + jl + 8; const bin = b.subarray(binStart, binStart + b.readUInt32LE(20 + jl));
const views = j.bufferViews.map((v) => {
  const e = v.extensions?.EXT_meshopt_compression;
  if (!e) return null;
  const src = bin.subarray(e.byteOffset, e.byteOffset + e.byteLength);
  const dst = new Uint8Array(e.count * e.byteStride);
  MeshoptDecoder.decodeGltfBuffer(dst, e.count, e.byteStride, src, e.mode, e.filter);
  return dst;
});
const node = j.nodes.find((n) => n.mesh !== undefined);
const s = node.scale ?? [1, 1, 1], t = node.translation ?? [0, 0, 0];
const prims = [];
for (const pr of j.meshes[node.mesh].primitives) {
  const a = j.accessors[pr.attributes.POSITION];
  const v = views[a.bufferView]; const bv = j.bufferViews[a.bufferView];
  const stride = bv.byteStride || 6; const dv = new DataView(v.buffer, v.byteOffset + (a.byteOffset || 0));
  const pts = [];
  for (let i = 0; i < a.count; i++) {
    const p = [0, 1, 2].map((k) => { const q = dv.getInt16(i * stride + k * 2, true); return (a.normalized ? Math.max(q / 32767, -1) : q) * s[k] + t[k]; });
    pts.push(p);
  }
  prims.push({mat: j.materials[pr.material]?.name, pts});
}
writeFileSync(out, JSON.stringify({node: node.name, prims}));
let mn=[1e9,1e9,1e9],mx=[-1e9,-1e9,-1e9];for(const p of prims)for(const q of p.pts)for(let k=0;k<3;k++){mn[k]=Math.min(mn[k],q[k]);mx[k]=Math.max(mx[k],q[k]);}

console.log(node.name, 'min', mn.map((v) => (v * 1000).toFixed(2)), 'max', mx.map((v) => (v * 1000).toFixed(2)), 'size mm', mx.map((v, k) => ((v - mn[k]) * 1000).toFixed(2)));
