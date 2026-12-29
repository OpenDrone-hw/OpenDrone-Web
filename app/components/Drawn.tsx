import type {ReactNode} from 'react';
import {assetUrl} from '~/lib/asset-url';
import '~/styles/drawn.css';

/*
 * How the site explains things with pictures. The rules:
 *  - show the real thing: our board files, copper layers, renders and photos
 *    (`npm run gen:drawn` makes them in public/drawn), never an icon;
 *  - gold hairline frames with square corners, like the plug drawings;
 *  - filled gold is "now" or "yours", outline is "next", dashed is "later";
 *  - a title and at most one line. No picture that shows it? Then only words.
 * The pictures are decorative: the words beside them say the same.
 */

const SIZES = {
  aluminium: [360, 236],
  bag: [361, 520],
  bench: [720, 600],
  'box-esc': [900, 421],
  carbon: [640, 511],
  class: [720, 480],
  family: [2061, 404],
  'family-phone': [859, 390],
  layers: [537, 574],
  made: [560, 560],
  motor: [536, 520],
  tray: [600, 600],
  'two-sizes': [643, 341],
} as const;
export type DrawnPicture = keyof typeof SIZES;
const PHOTOS: readonly DrawnPicture[] = ['bench', 'class'];

export function Drawing({name, className = ''}: {name: DrawnPicture; className?: string}) {
  const [width, height] = SIZES[name];
  return (
    <img
      className={`drawn-art${PHOTOS.includes(name) ? ' is-photo' : ''}${className ? ` ${className}` : ''}`}
      src={assetUrl(`/drawn/${name}.webp`)}
      width={width}
      height={height}
      alt=""
      loading="lazy"
      decoding="async"
    />
  );
}

/** Every PCB we published, side by side at the same scale. */
export function DrawnFamily() {
  return (
    <picture className="drawn-family">
      <source media="(max-width: 700px)" srcSet={assetUrl('/drawn/family-phone.webp')} width={SIZES['family-phone'][0]} height={SIZES['family-phone'][1]} />
      <Drawing name="family" />
    </picture>
  );
}

export type DrawnStep = {key: string; art?: DrawnPicture; title: string; line?: string};

function StepBody({step: {art, title, line}}: {step: DrawnStep}) {
  return (
    <>
      {art ? <Drawing name={art} /> : null}
      <h3 className="drawn-title">{title}</h3>
      {line ? <p className="drawn-line">{line}</p> : null}
    </>
  );
}

/** Steps in a row, joined by an arrow; `back` closes the loop to the first. */
export function DrawnFlow({steps, back = null, small = false}: {steps: DrawnStep[]; back?: ReactNode; small?: boolean}) {
  return (
    <div className={`drawn drawn-flow${small ? ' is-small' : ''}${steps.some((s) => s.art) ? '' : ' is-words'}`}>
      <ol className="drawn-steps" data-n={steps.length}>
        {steps.map((s, i) => (
          <li key={s.key} className="drawn-step">
            <span className="drawn-n" aria-hidden="true">{i + 1}</span>
            <StepBody step={s} />
          </li>
        ))}
      </ol>
      {back ? <div className="drawn-back">{back}</div> : null}
    </div>
  );
}

/** Two sides that need each other, with what goes over and what comes back. */
export function DrawnPair({left, right, over, back}: {left: DrawnStep; right: DrawnStep; over: string; back: string}) {
  return (
    <div className="drawn">
      <div className="drawn-pair">
        <div className="drawn-step"><StepBody step={left} /></div>
        <div className="drawn-between">
          <span className="drawn-over">{over}</span>
          <span className="drawn-return">{back}</span>
        </div>
        <div className="drawn-step"><StepBody step={right} /></div>
      </div>
    </div>
  );
}

/** Panels that do not follow each other. */
export function DrawnPanels({panels}: {panels: DrawnStep[]}) {
  return (
    <div className="drawn">
      <ul className="drawn-panels">
        {panels.map((s) => (
          <li key={s.key} className="drawn-step"><StepBody step={s} /></li>
        ))}
      </ul>
    </div>
  );
}

/** One thing and what is in it. */
export function DrawnParts({art, parts}: {art: DrawnPicture; parts: string[]}) {
  return (
    <div className="drawn">
      <div className="drawn-made-of">
        <Drawing name={art} />
        <ul>
          {parts.map((part) => (
            <li key={part}>{part}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export type DrawnStair = {key: string; art: DrawnPicture; title: string; tag?: string; line?: string; state: 'now' | 'next' | 'later'};

/** A staircase: where we stand, the next step, and the ones after it. */
export function DrawnStairs({stairs}: {stairs: DrawnStair[]}) {
  return (
    <div className="drawn">
      <ol className="drawn-stairs">
        {stairs.map((s) => (
          <li key={s.key} className="drawn-stair" data-state={s.state}>
            <Drawing name={s.art} />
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
