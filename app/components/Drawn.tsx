import type {ReactNode} from 'react';
import fcArt from '~/assets/board-art/openfc-lite-front.svg?url';
import escArt from '~/assets/board-art/openesc-30x30-front.svg?url';
import rxArt from '~/assets/board-art/openrx-mono-front.svg?url';
import '~/styles/drawn.css';

/*
 * The site's drawings. One language, the one of the plug drawings on the
 * product pages:
 *  - gold ink on the page background, hairline frames, square corners;
 *  - our own FC and ESC as they really look, never a stock icon;
 *  - a gold triangle points at the one thing to look at;
 *  - filled gold means "now" or "yours", outline means "next", dashed "later";
 *  - red, grey, blue and green only for power, ground, signal and motor;
 *  - words in mono capitals, two or three at most.
 * Every drawing is decorative: the words beside it say the same.
 */

const W = 220;
const H = 130;

function Art({children, className = ''}: {children: ReactNode; className?: string}) {
  return (
    <svg className={`drawn-art ${className}`} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      {children}
    </svg>
  );
}

/** The pin-1 triangle of the plug drawings, pointing down at x, y. */
function Mark({x, y}: {x: number; y: number}) {
  return <path className="ink-fill" d={`M${x - 6} ${y - 9} h12 l-6 9 z`} />;
}

/** A small FC outline, 26 units wide: four ears and the processor. */
function MiniFc({x, y, filled = false}: {x: number; y: number; filled?: boolean}) {
  return (
    <g transform={`translate(${x} ${y})`} className={filled ? 'mini is-filled' : 'mini'}>
      <rect className="mini-body" x={0.5} y={0.5} width={25} height={25} rx={3} />
      {[4, 22].flatMap((cx) => [4, 22].map((cy) => <circle key={`${cx}${cy}`} className="mini-hole" cx={cx} cy={cy} r={2} />))}
      <rect className="mini-chip" x={9.5} y={9.5} width={7} height={7} />
    </g>
  );
}

/** We design: the FC with its measures, as on a drawing sheet. */
export function DesignArt() {
  return (
    <Art>
      <image href={fcArt} x={66} y={14} width={88} height={88} />
      <path className="ink thin" d="M66 112 v8 M154 112 v8 M66 116 h88 M168 14 h8 M168 102 h8 M172 14 v88" />
      <text className="ink-word" x={110} y={128} textAnchor="middle">37.9</text>
      <path className="ink thin dash" d="M52 58 h116 M110 4 v108" />
      <circle className="ink-fill" cx={26} cy={30} r={3.5} />
      <circle className="ink" cx={26} cy={58} r={3.5} />
      <circle className="ink" cx={26} cy={86} r={3.5} />
      <path className="ink" d="M26 34 v20 M26 62 v20 M29 32 C44 38 44 50 29 56" />
    </Art>
  );
}

/** You pre-order: a tray with the batch, one place is yours. */
export function PlaceArt() {
  const cells = Array.from({length: 15}, (_, i) => i);
  return (
    <Art>
      <rect className="ink" x={20} y={18} width={180} height={104} rx={2} />
      {cells.map((i) => {
        const x = 28 + (i % 5) * 34.5;
        const y = 25 + Math.floor(i / 5) * 32;
        return <MiniFc key={i} x={x} y={y} filled={i === 7} />;
      })}
      <Mark x={110} y={54} />
    </Art>
  );
}

/** We make: a panel under the pick and place head. */
export function MakeArt() {
  return (
    <Art>
      <path className="ink" d="M10 26 h200 M96 26 v14 h28 v-14 M104 40 v12 h12 v-12 M110 52 v7" />
      <rect className="ink-fill" x={106} y={60} width={8} height={5} />
      <path className="ink thin dash" d="M110 66 v14" />
      <rect className="ink" x={26} y={84} width={168} height={38} />
      {[0, 1, 2, 3].map((i) => (
        <MiniFc key={i} x={37 + i * 40} y={90} filled={i < 2} />
      ))}
      <path className="ink thin" d="M26 74 v6 M194 74 v6" />
    </Art>
  );
}

/** We test: four needles on the FC, and the signal it gives. */
export function TestArt() {
  return (
    <Art>
      <image href={escArt} x={22} y={52} width={72} height={72} />
      <rect className="ink" x={24} y={8} width={68} height={12} />
      {[34, 50, 66, 82].map((x) => (
        <path key={x} className="ink" d={`M${x} 20 v22 m-3 -8 l3 9 l3 -9`} />
      ))}
      <rect className="ink" x={116} y={24} width={90} height={66} rx={2} />
      <path className="ink thin dash" d="M116 57 h90" />
      <path className="ink-ok" d="M122 70 h12 v-28 h14 v28 h14 v-28 h14 v28 h14 v-28 h10" />
      <path className="ink-ok" d="M150 108 l8 8 l16 -16" />
    </Art>
  );
}

/** We ship: the parcel on its way. */
export function ShipArt() {
  return (
    <Art>
      <path className="ink" d="M30 56 l42 -20 l42 20 v42 l-42 22 l-42 -22 z M30 56 l42 21 l42 -21 M72 77 v43" />
      <path className="ink-fill" d="M51 46 l42 21 v14 l-8 4 v-14 l-42 -21 z" />
      <path className="ink thin dash" d="M122 82 C148 60 160 100 184 70" />
      <path className="ink" d="M188 60 c-9 -12 -13 -18 -13 -25 a13 13 0 0 1 26 0 c0 7 -4 13 -13 25 z" />
      <circle className="ink-fill" cx={188} cy={35} r={4.5} />
    </Art>
  );
}

/** What comes next: three machines and a motor, for the staircase. */
export function PlaceHeadArt() {
  return (
    <Art>
      <path className="ink" d="M20 30 h180 M20 24 v12 M200 24 v12 M92 30 v18 h36 v-18 M102 48 v16 h16 v-16 M110 64 v10" />
      <rect className="ink-fill" x={105} y={76} width={10} height={6} />
      <path className="ink" d="M28 104 h164 M40 104 v14 M180 104 v14" />
      <rect className="ink" x={64} y={92} width={92} height={12} />
    </Art>
  );
}

function CarbonShape() {
  return (
    <>
      <path className="ink" d="M110 34 L150 18 l12 12 l-34 34 l34 34 l-12 12 l-40 -34 l-40 34 l-12 -12 l34 -34 l-34 -34 l12 -12 z" />
      <circle className="ink" cx={110} cy={64} r={7} />
      {[[156, 24], [64, 24], [156, 104], [64, 104]].map(([cx, cy]) => <circle key={`${cx}${cy}`} className="ink thin" cx={cx} cy={cy} r={3} />)}
      <path className="ink thin dash" d="M110 6 v116 M36 64 h148" />
    </>
  );
}

export function CarbonArt() {
  return (
    <Art>
      <CarbonShape />
    </Art>
  );
}

export function AluminiumArt() {
  return (
    <Art>
      <path className="ink" d="M58 110 V44 a20 20 0 0 1 20 -20 h18 v18 h-10 a10 10 0 0 0 -10 10 v58 z M162 110 V44 a20 20 0 0 0 -20 -20 h-18 v18 h10 a10 10 0 0 1 10 10 v58 z" />
      {[[67, 92], [67, 70], [153, 92], [153, 70]].map(([cx, cy]) => <circle key={`${cx}${cy}`} className="ink thin" cx={cx} cy={cy} r={3.5} />)}
      <circle className="ink" cx={110} cy={74} r={17} />
      <circle className="ink thin" cx={110} cy={74} r={9} />
    </Art>
  );
}

function MotorShape() {
  const teeth = Array.from({length: 12}, (_, i) => (i * Math.PI) / 6);
  return (
    <>
      <circle className="ink" cx={110} cy={65} r={52} />
      <circle className="ink thin" cx={110} cy={65} r={45} />
      {teeth.map((a) => {
        const at = (r: number, d: number) => `${(110 + r * Math.cos(a + d)).toFixed(1)} ${(65 + r * Math.sin(a + d)).toFixed(1)}`;
        return <path key={a} className="ink thin" d={`M${at(18, 0)} L${at(34, 0)} M${at(38, -0.19)} L${at(38, 0.19)}`} />;
      })}
      <circle className="ink" cx={110} cy={65} r={17} />
      <circle className="ink-fill" cx={110} cy={65} r={4} />
    </>
  );
}

export function MotorArt() {
  return (
    <Art>
      <MotorShape />
    </Art>
  );
}

/** A drawing sheet with a small FC on it: one design file. */
function Sheet({x, y, filled = false}: {x: number; y: number; filled?: boolean}) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <path className="ink" d="M0 0 h30 l10 10 v42 h-40 z M30 0 v10 h10" />
      <MiniFc x={7} y={18} filled={filled} />
    </g>
  );
}

/** The community designs: branches that come together in one FC. */
export function BranchArt() {
  return (
    <Art>
      <path className="ink" d="M14 65 h92 M30 65 C44 65 40 28 58 28 h20 C96 28 90 65 104 65 M30 65 C44 65 40 102 58 102 h20 C96 102 90 65 104 65" />
      {[[22, 65], [58, 28], [80, 28], [68, 102], [60, 65]].map(([cx, cy]) => (
        <circle key={`${cx}-${cy}`} className="ink-fill" cx={cx} cy={cy} r={4} />
      ))}
      <image href={fcArt} x={116} y={20} width={90} height={90} />
    </Art>
  );
}

/** What you buy: the FC coming out of its open box. */
export function OpenBoxArt() {
  return (
    <Art>
      <image href={fcArt} x={82} y={4} width={56} height={56} />
      <path className="ink thin dash" d="M88 62 v14 M132 62 v14" />
      <path className="ink" d="M58 74 h104 v48 h-104 z M58 74 l-22 -16 M162 74 l22 -16" />
      <path className="ink-fill" d="M104 74 h12 v14 h-12 z" />
    </Art>
  );
}

/** A record that turns into traces: a label for hardware. */
export function RecordArt() {
  return (
    <Art>
      <circle className="ink" cx={92} cy={65} r={54} />
      {[44, 35, 26].map((r) => (
        <path key={r} className="ink thin" d={`M92 ${65 - r} a${r} ${r} 0 0 0 0 ${2 * r}`} />
      ))}
      <circle className="ink" cx={92} cy={65} r={14} />
      <circle className="ink-fill" cx={92} cy={65} r={3.5} />
      <path className="ink" d="M107 65 h78 M104 55 l18 -18 h50 M104 75 l18 18 h50" />
      {[[189, 65], [176, 37], [176, 93]].map(([cx, cy]) => (
        <circle key={cy} className="ink" cx={cx} cy={cy} r={4} />
      ))}
    </Art>
  );
}

/** Take the design files, or bring one (`up`). */
export function SheetArt({up = false}: {up?: boolean}) {
  return (
    <Art>
      <Sheet x={90} y={14} filled={up} />
      <path className="ink" d={`M110 78 v28 ${up ? 'm-9 -18 l9 -10 l9 10' : 'm-9 -10 l9 10 l9 -10'} M78 104 v14 h64 v-14`} />
    </Art>
  );
}

/** Change the design: the sheet and a pencil. */
export function EditArt() {
  return (
    <Art>
      <g transform="translate(66 12) scale(2)">
        <Sheet x={0} y={0} />
      </g>
      <path className="ink" d="M126 92 l50 -50 l12 12 l-50 50 l-17 5 z M168 50 l12 12" />
      <path className="ink-fill" d="M126 92 l12 12 l-17 5 z" />
    </Art>
  );
}

/** One design, two versions of it. */
export function ForkArt() {
  return (
    <Art>
      <Sheet x={24} y={38} />
      <path className="ink" d="M70 64 h22 C112 64 104 28 124 28 h14 m-7 -5 l7 5 l-7 5 M92 64 C112 64 104 102 124 102 h14 m-7 -5 l7 5 l-7 5" />
      <g transform="translate(148 6)">
        <rect className="ink" width={44} height={44} rx={4} />
        <rect className="ink-fill" x={15} y={15} width={14} height={14} />
      </g>
      <g transform="translate(156 88)">
        <rect className="ink" width={28} height={28} rx={3} />
        <rect className="ink-fill" x={9} y={9} width={10} height={10} />
      </g>
    </Art>
  );
}

/** Pass it on: the changed design with its files, to the next one. */
export function PassOnArt() {
  return (
    <Art>
      <Sheet x={18} y={38} />
      <path className="ink" d="M64 64 h18 m-7 -5 l7 5 l-7 5 M136 64 h18 m-7 -5 l7 5 l-7 5" />
      <Sheet x={90} y={38} filled />
      <Sheet x={162} y={38} />
      <path className="ink thin dash" d="M182 30 C170 6 50 6 38 30" />
    </Art>
  );
}

/** The files stay: many copies of the same sheet. */
export function CopiesArt() {
  return (
    <Art>
      {[0, 1, 2, 3].map((i) => (
        <Sheet key={i} x={18 + i * 48} y={i % 2 ? 24 : 52} filled={i === 2} />
      ))}
    </Art>
  );
}

/** A class: one design on the wall, one for everybody. */
export function ClassArt() {
  return (
    <Art>
      <rect className="ink" x={62} y={8} width={96} height={56} rx={2} />
      <image href={fcArt} x={88} y={14} width={44} height={44} />
      {[0, 1, 2, 3, 4].map((i) => (
        <MiniFc key={i} x={20 + i * 38.5} y={88} filled />
      ))}
    </Art>
  );
}

/** Before you connect anything: props off, battery, USB. */
export function PropsOffArt() {
  return (
    <Art>
      <circle className="ink" cx={110} cy={65} r={9} />
      <path className="ink" d="M104 58 C78 40 62 16 74 8 C90 4 108 34 113 56 M119 65 C146 50 176 54 176 68 C172 82 138 80 117 71 M106 73 C102 104 84 128 72 120 C64 106 84 82 102 69" />
      <path className="ink-cut" d="M58 14 L162 118" />
    </Art>
  );
}

export function BatteryArt() {
  return (
    <Art>
      <rect className="ink" x={22} y={36} width={84} height={52} rx={4} />
      <path className="ink thin" d="M36 36 v52 M92 36 v52" />
      <path className="ink-fill" d="M68 44 l-14 22 h10 l-4 16 l14 -22 h-10 z" />
      <path className="ink-power" d="M106 52 h16 C132 52 130 58 140 58 h6" />
      <path className="ink-ground" d="M106 72 h16 C132 72 130 66 140 66 h6" />
      <image href={fcArt} x={148} y={32} width={60} height={60} />
    </Art>
  );
}

export function UsbArt() {
  return (
    <Art>
      <path className="ink" d="M14 62 h34" />
      <rect className="ink" x={48} y={46} width={44} height={32} rx={4} />
      <rect className="ink" x={92} y={51} width={24} height={22} rx={6} />
      <path className="ink thin" d="M98 62 h12" />
      <path className="ink" d="M124 62 h14 m-7 -5 l7 5 l-7 5" />
      <image href={fcArt} x={148} y={32} width={60} height={60} />
    </Art>
  );
}

/** A shop order: the list, and the mail with a link to pay. */
export function ListArt() {
  return (
    <Art>
      <path className="ink" d="M72 10 h62 l14 14 v96 h-76 z M134 10 v14 h14" />
      {[42, 66, 90].map((y, i) => (
        <g key={y}>
          <MiniFc x={80} y={y - 11} filled={i !== 1} />
          <path className="ink thin" d={`M112 ${y + 2} h26`} />
        </g>
      ))}
    </Art>
  );
}

export function PayLinkArt() {
  return (
    <Art>
      <path className="ink" d="M44 30 h112 v74 h-112 z M44 30 l56 42 l56 -42" />
      <rect className="ink-fill" x={126} y={82} width={62} height={28} rx={14} />
      <path className="ink-on-fill" d="M142 96 l9 8 l18 -16" />
    </Art>
  );
}

/** What an order holds: the stack from stock, the rest of a build, or everything. */
export function PartsArt({show}: {show: 'stack' | 'rest' | 'all'}) {
  const rest = show === 'all' ? 206 : 4;
  return (
    <svg className="drawn-art drawn-parts" viewBox={`0 0 ${show === 'stack' ? 196 : rest + 270} 96`} aria-hidden="true">
      {show === 'rest' ? null : (
        <>
          <image href={fcArt} x={8} y={8} width={80} height={80} />
          <image href={escArt} x={112} y={8} width={80} height={80} />
        </>
      )}
      {show === 'stack' ? null : (
        <>
          <image href={rxArt} x={rest + 6} y={26} width={44} height={44} />
          <svg x={rest + 62} y={4} width={96} height={88} viewBox="52 0 116 130">
            <MotorShape />
          </svg>
          <svg x={rest + 164} y={4} width={104} height={88} viewBox="40 0 140 130">
            <CarbonShape />
          </svg>
        </>
      )}
    </svg>
  );
}

export type DrawnStep = {key: string; art: ReactNode; title: string; line?: string};

/** Steps in a row, joined by the ink; `back` closes the loop to the first. */
export function DrawnFlow({steps, back = null, small = false}: {steps: DrawnStep[]; back?: ReactNode; small?: boolean}) {
  return (
    <div className={`drawn drawn-flow${small ? ' is-small' : ''}`}>
      <ol className="drawn-steps" data-n={steps.length}>
        {steps.map((s, i) => (
          <li key={s.key} className="drawn-step">
            <span className="drawn-n" aria-hidden="true">{i + 1}</span>
            {s.art}
            <h3 className="drawn-title">{s.title}</h3>
            {s.line ? <p className="drawn-line">{s.line}</p> : null}
          </li>
        ))}
      </ol>
      {back ? <div className="drawn-back">{back}</div> : null}
    </div>
  );
}

/** Two sides that need each other, with what goes over and what comes back. */
export function DrawnPair({left, right, over, back}: {left: DrawnStep; right: DrawnStep; over: string; back: string}) {
  const side = (s: DrawnStep) => (
    <div className="drawn-step">
      {s.art}
      <h3 className="drawn-title">{s.title}</h3>
      {s.line ? <p className="drawn-line">{s.line}</p> : null}
    </div>
  );
  return (
    <div className="drawn">
      <div className="drawn-pair">
        {side(left)}
        <div className="drawn-between">
          <span className="drawn-over">{over}</span>
          <span className="drawn-return">{back}</span>
        </div>
        {side(right)}
      </div>
    </div>
  );
}

/** Panels that do not follow each other, and what one thing is made of. */
export function DrawnPanels({panels}: {panels: DrawnStep[]}) {
  return (
    <div className="drawn">
      <ul className="drawn-panels">
        {panels.map((s) => (
          <li key={s.key} className="drawn-step">
            {s.art}
            <h3 className="drawn-title">{s.title}</h3>
            {s.line ? <p className="drawn-line">{s.line}</p> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function DrawnParts({art, parts}: {art: ReactNode; parts: string[]}) {
  return (
    <div className="drawn">
      <div className="drawn-made-of">
        {art}
        <ul>
          {parts.map((part) => (
            <li key={part}>{part}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export type DrawnStair = {key: string; art: ReactNode; title: string; tag?: string; line?: string; state: 'now' | 'next' | 'later'};

/** A staircase: where we stand, the next step, and the ones after it. */
export function DrawnStairs({stairs}: {stairs: DrawnStair[]}) {
  return (
    <div className="drawn">
      <ol className="drawn-stairs">
        {stairs.map((s) => (
          <li key={s.key} className="drawn-stair" data-state={s.state}>
            {s.art}
            <span className="drawn-stair-box">
              {s.tag ? <span className="drawn-tag">{s.tag}</span> : null}
              <strong>{s.title}</strong>
              {s.line ? <span className="drawn-stair-line">{s.line}</span> : null}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
