import {forwardRef, useImperativeHandle, useRef} from 'react';
import {STEPS} from '../scene/motion';

/*
 * One ESC channel as a schematic: the gate driver, three half bridges (a high
 * and a low MOSFET per phase) and the motor's three windings in star. The
 * current step is lit: battery + through the high MOSFET of one phase, through
 * two windings, out through the low MOSFET of another; the third phase floats
 * (AM32 reads the back-EMF there to time the next step). The steps shown
 * never run faster than 6 per second; when the motor runs faster, the
 * "Slowed down" note says so.
 *
 * Driven by the scene: update() touches the DOM only when the step changes.
 */

export type CommutationHandle = {
  update(step: number, slowed: boolean): void;
  setOn(on: boolean): void;
};

const PH = ['A', 'B', 'C'] as const;
const X = [70, 120, 170];
const MOTOR = {x: 252, y: 92};
const COIL = 30;
const ANG = [-90, 30, 150].map((d) => (d * Math.PI) / 180);

export const CommutationInset = forwardRef<CommutationHandle, {title: string; driver: string; mcu: string}>(function CommutationInset({title, driver, mcu}, ref) {
  const root = useRef<HTMLDivElement>(null);
  const last = useRef({step: -1, slowed: false});

  useImperativeHandle(ref, () => ({
    setOn(on: boolean) {
      root.current?.toggleAttribute('data-on', on);
    },
    update(step: number, slowed: boolean) {
      const el = root.current;
      if (!el) return;
      const s = ((step % 6) + 6) % 6;
      if (s === last.current.step && slowed === last.current.slowed) return;
      last.current = {step: s, slowed};
      // One step at a time, never a blend: every state flips in the same frame.
      const [hi, lo] = STEPS[s];
      for (let p = 0; p < 3; p++) {
        const st = p === hi ? 'hi' : p === lo ? 'lo' : 'float';
        el.querySelectorAll(`[data-ph="${p}"]`).forEach((n) => n.setAttribute('data-state', st));
      }
      const label = el.querySelector('[data-step]');
      if (label) label.textContent = `step ${s + 1} of 6 · ${PH[hi]} high, ${PH[lo]} low, ${PH[3 - hi - lo]} floats`;
      const slow = el.querySelector('[data-slow]');
      if (slow) slow.toggleAttribute('hidden', !slowed);
    },
  }));

  return (
    <div className="hf-inset hf-comm" ref={root} aria-hidden="true">
      <p className="hf-inset__title">{title}</p>
      <svg viewBox="0 0 300 184" width="300" height="184">
        {/* rails */}
        <line className="hf-comm__rail" x1={46} x2={194} y1={22} y2={22} />
        <text className="hf-comm__t" x={198} y={25}>
          +BATT
        </text>
        <line className="hf-comm__rail" x1={46} x2={194} y1={162} y2={162} />
        <text className="hf-comm__t" x={198} y={165}>
          GND
        </text>
        {/* MCU and gate driver */}
        <rect className="hf-comm__box" x={4} y={58} width={34} height={22} rx={2} />
        <text className="hf-comm__t hf-comm__t--c" x={21} y={72}>
          {mcu}
        </text>
        <rect className="hf-comm__box hf-comm__drv" x={4} y={104} width={34} height={22} rx={2} />
        <text className="hf-comm__t hf-comm__t--c" x={21} y={118}>
          {driver}
        </text>
        <line className="hf-comm__wire" x1={21} x2={21} y1={80} y2={104} />
        {X.map((x, p) => (
          <g key={PH[p]}>
            {/* gate lines from the driver */}
            <path className="hf-comm__gate" data-ph={p} d={`M38 ${110 + p * 3} H${x - 16} V52`} />
            <path className="hf-comm__gate hf-comm__gate--lo" data-ph={p} d={`M38 ${120 + p * 2} H${x - 16} V132`} />
            {/* half bridge */}
            <line className="hf-comm__wire" data-ph={p} data-leg="hi" x1={x} x2={x} y1={22} y2={40} />
            <rect className="hf-comm__fet" data-ph={p} data-side="hi" x={x - 10} y={40} width={20} height={24} rx={2} />
            <line className="hf-comm__wire" data-ph={p} x1={x} x2={x} y1={64} y2={120} />
            <rect className="hf-comm__fet" data-ph={p} data-side="lo" x={x - 10} y={120} width={20} height={24} rx={2} />
            <line className="hf-comm__wire" data-ph={p} data-leg="lo" x1={x} x2={x} y1={144} y2={162} />
            <text className="hf-comm__t hf-comm__t--c" x={x} y={56}>
              H
            </text>
            <text className="hf-comm__t hf-comm__t--c" x={x} y={136}>
              L
            </text>
            {/* phase out to the motor */}
            <path className="hf-comm__phase" data-ph={p} d={`M${x} 92 V${80 + p * 12} H${206 + p * 4} L${MOTOR.x + Math.cos(ANG[p]) * COIL} ${MOTOR.y + Math.sin(ANG[p]) * COIL}`} />
            <circle className="hf-comm__node" data-ph={p} cx={x} cy={92} r={2.6} />
            <text className="hf-comm__t hf-comm__ph" data-ph={p} x={x + 5} y={88}>
              {PH[p]}
            </text>
            {/* winding to the star point */}
            <line className="hf-comm__coil" data-ph={p} x1={MOTOR.x + Math.cos(ANG[p]) * COIL} y1={MOTOR.y + Math.sin(ANG[p]) * COIL} x2={MOTOR.x} y2={MOTOR.y} />
          </g>
        ))}
        <circle className="hf-comm__star" cx={MOTOR.x} cy={MOTOR.y} r={3} />
        <circle className="hf-comm__stator" cx={MOTOR.x} cy={MOTOR.y} r={COIL + 8} />
      </svg>
      <p className="hf-inset__note" data-step="">
        step 1 of 6
      </p>
      <p className="hf-inset__slow" data-slow="" hidden>
        Slowed down: the motor steps faster
      </p>
    </div>
  );
});
