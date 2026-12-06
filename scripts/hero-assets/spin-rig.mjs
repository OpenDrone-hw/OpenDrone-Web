// Motor rotors: which bodies of each motor turn with the prop.
//
// A motor node (build_explode.py) has its shaft along local +Y, its origin on
// the shaft at the base plane, and one child per CAD body. The vendor models
// split differently (5": bell, magnets and shaft are one body; 3": bell, shaft
// and magnets are three), so the split is geometric, in the motor's own frame:
//
//   rotor  = every body that starts at or above the bell's lowest point (the
//            gold anodised body), plus a thin body (r < 4 mm) that reaches
//            above the bell top: the shaft.
//   stator = the rest: base plate, stator core, windings.
//
// The result is written as `extras.rotor` (body node names) on the motor node;
// the hero loader (app/components/hero/assets.ts) groups those bodies into one
// `bell` node that spins about the shaft together with the prop, its nut or
// screws. The node tree itself is unchanged, so the product page's motor
// viewer keeps exploding body by body.
//
//   node spin-rig.mjs <drive.glb> [...]     annotate shipped chunks in place
//   import {rigMotors} from './spin-rig.mjs' (compress-explode.mjs, drive chunk)
import {readFileSync, writeFileSync} from 'node:fs';
import {makeIO} from './io.mjs';

const GOLD = '0.984,0.714,0.000';
const MM = 0.001;

// Column-major 4x4 multiply (gltf-transform matrices are glTF column-major arrays).
const mul = (a, b) => {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
};
const xf = (m, p) => [0, 1, 2].map((r) => m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r]);

/** Box of a body in its motor's frame: y range and the largest radius from the shaft. */
function bodyBox(body) {
  let lo = Infinity, hi = -Infinity, rad = 0;
  let gold = false;
  const walk = (n, m) => {
    const mm = mul(m, n.getMatrix());
    for (const p of n.getMesh()?.listPrimitives() ?? []) {
      if ((p.getMaterial()?.getName() ?? '').endsWith(GOLD)) gold = true;
      const pos = p.getAttribute('POSITION');
      const a = pos.getMinNormalized([]), b = pos.getMaxNormalized([]);
      for (let i = 0; i < 8; i++) {
        const q = xf(mm, [i & 1 ? b[0] : a[0], i & 2 ? b[1] : a[1], i & 4 ? b[2] : a[2]]);
        lo = Math.min(lo, q[1]);
        hi = Math.max(hi, q[1]);
        rad = Math.max(rad, Math.hypot(q[0], q[2]));
      }
    }
    for (const c of n.listChildren()) walk(c, mm);
  };
  walk(body, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  return {lo, hi, rad, gold};
}

export function rigMotors(doc, log = console.log) {
  let n = 0;
  for (const node of doc.getRoot().listNodes()) {
    const ex = node.getExtras() ?? {};
    if (ex.kind !== 'motor') continue;
    const bodies = node.listChildren().map((b) => ({b, ...bodyBox(b)}));
    // The bell: the gold body; if a model has none, the widest one.
    const bell = bodies.find((x) => x.gold) ?? bodies.reduce((a, x) => (x.rad > a.rad ? x : a));
    const rotor = bodies.filter((x) => x === bell || x.lo >= bell.lo - 0.3 * MM || (x.rad < 4 * MM && x.hi > bell.hi));
    if (rotor.length === bodies.length) throw new Error(`${node.getName()}: no stator left, check the split`);
    node.setExtras({...ex, rotor: rotor.map((x) => x.b.getName())});
    n++;
    log(`${node.getName()}: rotor ${rotor.map((x) => x.b.getName().replace(/^.*-body-/, 'body-')).join(' ')} | stator ${bodies.filter((x) => !rotor.includes(x)).map((x) => x.b.getName().replace(/^.*-body-/, 'body-')).join(' ')}`);
  }
  return n;
}

// Patch only the GLB's JSON chunk: re-encoding the meshopt buffers through
// gltf-transform would grow them (it does not repeat compress-explode's filters).
function patchGlbJson(file, edit) {
  const b = readFileSync(file);
  if (b.toString('latin1', 0, 4) !== 'glTF') throw new Error(`${file}: not a GLB`);
  const jsonLen = b.readUInt32LE(12);
  const json = JSON.parse(b.toString('utf8', 20, 20 + jsonLen));
  const rest = b.subarray(20 + jsonLen);
  edit(json);
  let text = Buffer.from(JSON.stringify(json), 'utf8');
  const pad = (4 - (text.length % 4)) % 4;
  text = Buffer.concat([text, Buffer.alloc(pad, 0x20)]);
  const head = Buffer.alloc(20);
  head.write('glTF', 0, 'latin1');
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(20 + text.length + rest.length, 8);
  head.writeUInt32LE(text.length, 12);
  head.write('JSON', 16, 'latin1');
  writeFileSync(file, Buffer.concat([head, text, rest]));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const io = await makeIO();
  for (const f of process.argv.slice(2)) {
    const doc = await io.read(f);
    const n = rigMotors(doc);
    const rig = new Map(doc.getRoot().listNodes().filter((x) => x.getExtras()?.rotor).map((x) => [x.getName(), x.getExtras().rotor]));
    patchGlbJson(f, (json) => {
      for (const node of json.nodes ?? []) if (rig.has(node.name)) node.extras = {...node.extras, rotor: rig.get(node.name)};
    });
    console.log(`${f}: ${n} motors rigged`);
  }
}
