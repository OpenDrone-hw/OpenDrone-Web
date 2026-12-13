import json
G=json.load(open('chips.gen.json')); OR=json.load(open('orient.json'))
UNIT={'fc':'board-fc','rx':'board-rx','esc':'board-esc'}
GLBF={'OpenFC-Lite':'od5/board-OpenFC-Lite.glb','OpenRX-Mono':'od5/board-OpenRX-Mono.glb','OpenESC-30x30':'od5/board-OpenESC-30x30-4in1.glb',
 'OpenFC-Lite-Mini':'od3/board-OpenFC-Lite-Mini.glb','OpenRX-Lite-UFL':'od3/board-OpenRX-Lite-UFL.glb','OpenESC-20x20':'od3/board-OpenESC-20x20-4in1-mini.glb'}
P=json.load(open('OpenFC-Lite.json'))
def r(v,n=4): return round(v,n)
L=[]
L.append("""// Chip-level positions for the hero signal path. Generated from the KiCad
// boards (read-only S-expression parse) and checked against the board GLBs.
// Regenerate, do not hand-edit numbers: see README.md in this folder.
//
// Coordinates: xMm, yMm are KiCad board millimetres (absolute page coordinates,
// y grows downward), the footprint centre. wMm, hMm are the package body extent
// along the board X and Y axes after the footprint rotation. side is the copper
// side the part is soldered on ('top' = F.Cu). rotDeg is the KiCad rotation.

export type BuildId = 'od5' | 'od3';
export type BoardRole = 'rx' | 'fc' | 'esc';
export type Side = 'top' | 'bottom';

export type ChipGroup =
  | 'radio' | 'mcu' | 'clock' | 'rf' | 'power' | 'imu' | 'storage' | 'sense'
  | 'gate-driver' | 'fet' | 'motor-pad' | 'rx-link' | 'fc-link' | 'esc-link';

export type Chip = {
  ref: string;
  part: string;
  role: string;
  group: ChipGroup;
  board: string;
  xMm: number;
  yMm: number;
  side: Side;
  wMm: number;
  hMm: number;
  rotDeg: number;
  /** File the position and part came from, relative to OpenDrone/hardware/. */
  source: string;
  /** ESC only: motor channel 1-4. */
  channel?: number;
  /** ESC FETs and motor pads: phase A, B or C. */
  phase?: 'A' | 'B' | 'C';
  /** ESC FETs: drain on +BATT (high side) or source on GND (low side). */
  highSide?: boolean;
  gateNet?: string;
  gateResistor?: string;
  drainNet?: string;
  sourceNet?: string;
  /** ESC MCUs: the DShot input net and pin. */
  dshotNet?: string;
  dshotPin?: string;
  /** Solder pads: the net on the pad. */
  net?: string;
};

/**
 * Where a board sits in the loaded assembly. The hero loader
 * (app/components/hero/assets.ts) puts every chunk under `parts` in the GLB
 * frame: Z up, metres (the `world` group then turns it Y up). Each board GLB is
 * one merged mesh, node name = explode unit id; chips are not separate meshes.
 *
 * Board mm to assembly metres, at the unit's base (unexploded) position:
 *   dx = xMm - kicadCentreMm[0], dy = yMm - kicadCentreMm[1]
 *   X = (glbCentreMm[0] + m[0][0]*dx + m[0][1]*dy) / 1000
 *   Y = (glbCentreMm[1] + m[1][0]*dx + m[1][1]*dy) / 1000
 *   Z = (side === 'top' ? topZMm : bottomZMm) / 1000
 * Add the unit's explode offset (unit.node.position - unit.base) to follow it.
 */
export type BoardPlacement = {
  role: BoardRole;
  board: string;
  label: string;
  unitId: string;
  glb: string;
  outlineMm: [number, number, number, number];
  kicadCentreMm: [number, number];
  glbCentreMm: [number, number];
  m: [[number, number], [number, number]];
  /** FR4 surface Z of the copper side that faces up in the GLB frame, and the other one. */
  topZMm: number;
  bottomZMm: number;
  /** Fraction of KiCad pads matched to copper in the GLB with this transform (best of 16 candidates), and the runner-up. */
  fit: number;
  fitRunnerUp: number;
};
""")
L.append('export const BOARDS: Record<BuildId, Record<BoardRole, BoardPlacement>> = {')
LABEL={'OpenFC-Lite':'OpenFC Lite 30x30','OpenFC-Lite-Mini':'OpenFC Lite Mini 20x20','OpenRX-Mono':'OpenRX Mono','OpenRX-Lite-UFL':'OpenRX Lite UFL','OpenESC-30x30':'OpenESC 30x30','OpenESC-20x20':'OpenESC 20x20'}
for b,roles in G['board'].items():
    L.append(f'  {b}: {{')
    for role,n in roles.items():
        o=OR[n]; d=json.load(open(n+'.json')); e=d['edge'] or d['fpEdge'][0]
        top,bot=(o['zTopMm'],o['zBotMm']) if o['fz']==1 else (o['zBotMm'],o['zTopMm'])
        L.append(f"    {role}: {{role: '{role}', board: '{n}', label: '{LABEL[n]}', unitId: '{UNIT[role]}', glb: 'public/models/{GLBF[n]}', "
                 f"outlineMm: [{', '.join(str(r(v,3)) for v in e)}], kicadCentreMm: [{r(o['kicadCentre'][0],3)}, {r(o['kicadCentre'][1],3)}], "
                 f"glbCentreMm: [{r(o['glbCentreMm'][0],3)}, {r(o['glbCentreMm'][1],3)}], m: [[{int(o['M'][0][0])}, {int(o['M'][0][1])}], [{int(o['M'][1][0])}, {int(o['M'][1][1])}]], "
                 f"topZMm: {r(top,3)}, bottomZMm: {r(bot,3)}, fit: {r(o['score'],3)}, fitRunnerUp: {r(o['second'],3)}}},")
    L.append('  },')
L.append('};\n')
def ts(c):
    parts=[]
    for k,v in c.items():
        if isinstance(v,bool): parts.append(f'{k}: {"true" if v else "false"}')
        elif isinstance(v,(int,float)): parts.append(f'{k}: {v}')
        else: parts.append(f'{k}: {json.dumps(v)}')
    return '{'+', '.join(parts)+'}'
L.append('const chipsOf = (list: Chip[]) => list;\n')
for n,lst in G['chips'].items():
    var=n.replace('-','_').upper()
    L.append(f'const {var}: Chip[] = chipsOf([')
    for c in lst: L.append('  '+ts(c)+',')
    L.append(']);\n')
L.append('/** The chips that matter, per build, per board in the signal path. */')
L.append('export const CHIPS: Record<BuildId, Record<BoardRole, Chip[]>> = {')
for b,roles in G['board'].items():
    L.append(f'  {b}: {{'+', '.join(f"{role}: {n.replace('-','_').upper()}" for role,n in roles.items())+'},')
L.append('};\n')
L.append("""/** Board mm to assembly metres (GLB frame, Z up) at the board's unexploded position. */
export function chipToAssembly(p: BoardPlacement, xMm: number, yMm: number, side: Side): [number, number, number] {
  const dx = xMm - p.kicadCentreMm[0];
  const dy = yMm - p.kicadCentreMm[1];
  return [
    (p.glbCentreMm[0] + p.m[0][0] * dx + p.m[0][1] * dy) / 1000,
    (p.glbCentreMm[1] + p.m[1][0] * dx + p.m[1][1] * dy) / 1000,
    (side === 'top' ? p.topZMm : p.bottomZMm) / 1000,
  ];
}

/** Chip body extent in assembly metres along X and Y (the transform may swap board axes). */
export function chipSizeAssembly(p: BoardPlacement, c: Chip): [number, number] {
  return p.m[0][0] !== 0 ? [c.wMm / 1000, c.hMm / 1000] : [c.hMm / 1000, c.wMm / 1000];
}

export const chipsBy = (build: BuildId, role: BoardRole, pred: (c: Chip) => boolean) => CHIPS[build][role].filter(pred);
export const chip = (build: BuildId, role: BoardRole, ref: string) => CHIPS[build][role].find((c) => c.ref === ref);
""")
open('chips.ts','w').write('\n'.join(L))
