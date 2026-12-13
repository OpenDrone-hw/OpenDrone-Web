import {forwardRef, useImperativeHandle, useRef} from 'react';

/*
 * How the BMI270's gyro senses rotation, as a small schematic inset: three
 * MEMS cells, one per axis. Each proof mass is driven back and forth along x
 * (the real drive runs at kHz; here it is slowed down to be seen). While the
 * package rotates about the cell's axis, the Coriolis force deflects the
 * moving mass along y, in proportion to the rotation rate and in step with the
 * drive velocity; the bar under each cell is the rate the MCU reads. Rotation
 * stops, deflection stops, whatever the angle: the gyro measures rate.
 *
 * Driven imperatively by the scene (no React renders per frame).
 */

export type ImuHandle = {
  /** t: seconds; rates: normalised -1..1 about x (roll), y (pitch), z (yaw); on: 0..1 visibility. */
  update(t: number, rx: number, ry: number, rz: number): void;
  setOn(on: boolean): void;
};

const CELL = 76;
const MASS = 26;
const DRIVE = 7;
const SENSE = 13;
const AXES = ['Roll', 'Pitch', 'Yaw'] as const;

type Parts = {mass: SVGRectElement; springs: SVGLineElement[]; bar: SVGRectElement};

export const ImuInset = forwardRef<ImuHandle, {label: string}>(function ImuInset({label}, ref) {
  const root = useRef<HTMLDivElement>(null);
  const parts = useRef<Parts[]>([]);

  useImperativeHandle(ref, () => ({
    setOn(on: boolean) {
      root.current?.toggleAttribute('data-on', on);
    },
    update(t: number, rx: number, ry: number, rz: number) {
      const rates = [rx, ry, rz];
      const w = Math.PI * 2 * 1.4;
      const drive = Math.sin(w * t);
      const vel = Math.cos(w * t);
      for (let i = 0; i < 3; i++) {
        const p = parts.current[i];
        if (!p) continue;
        const dx = drive * DRIVE;
        const dy = -rates[i] * vel * SENSE;
        const x = CELL / 2 - MASS / 2 + dx;
        const y = CELL / 2 - MASS / 2 + dy;
        p.mass.setAttribute('x', x.toFixed(2));
        p.mass.setAttribute('y', y.toFixed(2));
        // Four folded springs from the anchors to the mass corners.
        const corners = [
          [x, y],
          [x + MASS, y],
          [x, y + MASS],
          [x + MASS, y + MASS],
        ];
        p.springs.forEach((s, k) => {
          s.setAttribute('x2', corners[k][0].toFixed(2));
          s.setAttribute('y2', corners[k][1].toFixed(2));
        });
        const r = Math.max(-1, Math.min(1, rates[i]));
        const bw = Math.abs(r) * (CELL / 2 - 4);
        p.bar.setAttribute('x', (r >= 0 ? CELL / 2 : CELL / 2 - bw).toFixed(2));
        p.bar.setAttribute('width', bw.toFixed(2));
      }
    },
  }));

  const anchors = [
    [6, 6],
    [CELL - 6, 6],
    [6, CELL - 6],
    [CELL - 6, CELL - 6],
  ];
  return (
    <div className="hf-inset hf-imu" ref={root} aria-hidden="true">
      <p className="hf-inset__title">{label}</p>
      <div className="hf-imu__cells">
        {AXES.map((axis, i) => (
          <figure key={axis} className="hf-imu__cell">
            <svg viewBox={`0 0 ${CELL} ${CELL + 14}`} width={CELL} height={CELL + 14}>
              <rect className="hf-imu__frame" x={1} y={1} width={CELL - 2} height={CELL - 2} rx={3} />
              {anchors.map(([ax, ay], k) => (
                <rect key={`a${ax}-${ay}`} className="hf-imu__anchor" x={ax - 3} y={ay - 3} width={6} height={6} />
              ))}
              {/* drive combs: fixed fingers left and right */}
              {[0, 1, 2, 3].map((k) => (
                <g key={k}>
                  <line className="hf-imu__comb" x1={4} x2={14} y1={28 + k * 6} y2={28 + k * 6} />
                  <line className="hf-imu__comb" x1={CELL - 4} x2={CELL - 14} y1={28 + k * 6} y2={28 + k * 6} />
                </g>
              ))}
              {anchors.map(([ax, ay], k) => (
                <line
                  key={`s${ax}-${ay}`}
                  className="hf-imu__spring"
                  x1={ax}
                  y1={ay}
                  x2={ax}
                  y2={ay}
                  ref={(n) => {
                    if (!n) return;
                    (parts.current[i] ??= {mass: null!, springs: [], bar: null!}).springs[k] = n;
                  }}
                />
              ))}
              <rect
                className="hf-imu__mass"
                x={CELL / 2 - MASS / 2}
                y={CELL / 2 - MASS / 2}
                width={MASS}
                height={MASS}
                rx={2}
                ref={(n) => {
                  if (n) (parts.current[i] ??= {mass: null!, springs: [], bar: null!}).mass = n;
                }}
              />
              <line className="hf-imu__zero" x1={CELL / 2} x2={CELL / 2} y1={CELL + 4} y2={CELL + 12} />
              <rect
                className="hf-imu__bar"
                x={CELL / 2}
                y={CELL + 6}
                width={0}
                height={4}
                ref={(n) => {
                  if (n) (parts.current[i] ??= {mass: null!, springs: [], bar: null!}).bar = n;
                }}
              />
            </svg>
            <figcaption>{axis}</figcaption>
          </figure>
        ))}
      </div>
      <p className="hf-inset__note">Drive slowed down. The mass deflects only while the quad rotates: the gyro measures rate, not angle.</p>
    </div>
  );
});
