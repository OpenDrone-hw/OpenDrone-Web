import {Link} from 'react-router';
import type {Route} from './+types/lab.hero._index';

/*
 * Hero lab index: the five new homepage hero concepts and the current film side by side, for the founder
 * to compare. Noindex, never linked from the shop.
 */
export const meta: Route.MetaFunction = () => [
  {title: 'Hero lab | OpenDrone'},
  {name: 'robots', content: 'noindex'},
];

const CONCEPTS = [
  {
    id: 'schematic',
    title: 'From schematic to sky',
    idea: 'The KiCad schematic draws itself in gold, becomes a copper stack, a board, then the drone builds into the brand cover.',
    sells: 'Open hardware as the story: every chapter is a real design file, with a buy row per board.',
  },
  {
    id: 'bench',
    title: 'The workbench',
    idea: 'The drone takes itself apart onto a dark bench mat, laid out like a knolling photo, next to a tickable kit list.',
    sells: 'The whole kit visible at once, buy in one click, "Build it" puts it back together.',
  },
  {
    id: 'editorial',
    title: 'The spec sheet',
    idea: 'A calm editorial page: the wordmark over a technical drawing of the drone, then a numbered parts index with 3D per row.',
    sells: 'Fastest and lightest. Reads like a datasheet, buys like a catalogue.',
  },
  {
    id: 'fpv',
    title: 'Through the goggles',
    idea: 'Opens inside the goggles: an OSD over a procedural flight, then cuts to the bench and the parts that made it.',
    sells: 'Sells the feeling of flying first, the parts second.',
  },
  {
    id: 'signal',
    title: 'From stick to thrust',
    idea: 'Follows one command through the drone: radio to receiver, flight controller, ESC, motor, thrust, with an x-ray of the inside.',
    sells: 'Explains what each part does and why it matters, each stop with its buy action.',
  },
  {
    id: 'film',
    href: '/',
    title: 'The teardown film (current)',
    idea: 'The film from before the lab: brand cover, the drone comes apart, the camera steps into each part, then it rebuilds beside the parts list.',
    sells: 'The baseline the five are measured against.',
  },
] as const;

export default function HeroLabIndex() {
  return (
    <main className="lab-index">
      <style>{CSS}</style>
      <header>
        <p className="lab-index__eyebrow">Hero lab</p>
        <h1>
          Six homepage heroes, <span>one per direction</span>
        </h1>
        <p className="lab-index__lede">
          Each is a full, working hero with real data, the drone picker and the shop gate. Open one, scroll or click
          through, switch the drone.
        </p>
      </header>
      <ol className="lab-index__grid">
        {CONCEPTS.map((c, i) => (
          <li key={c.id}>
            <Link to={'href' in c ? c.href : `/lab/hero/${c.id}`} prefetch="none">
              <img src={`/lab/index/${c.id}.jpg`} alt="" loading={i < 2 ? 'eager' : 'lazy'} />
              <span className="lab-index__num">{String(i + 1).padStart(2, '0')}</span>
              <h2>{c.title}</h2>
              <p>{c.idea}</p>
              <p className="lab-index__sells">{c.sells}</p>
              <span className="lab-index__url">{'href' in c ? c.href : `/lab/hero/${c.id}`}</span>
            </Link>
          </li>
        ))}
      </ol>
    </main>
  );
}

const CSS = `
.lab-index{min-height:100vh;background:#0b0a09;color:#f2efe9;padding:clamp(2rem,5vw,5rem) clamp(1.25rem,4vw,4rem);font-family:var(--font-sans)}
.lab-index header{max-width:56rem;margin-bottom:3rem}
.lab-index__eyebrow{font-family:var(--font-mono);font-size:.75rem;letter-spacing:.14em;text-transform:uppercase;color:var(--color-gold,#fbb600);margin:0 0 1rem}
.lab-index h1{font-family:var(--font-display);font-size:clamp(2rem,4.5vw,3.6rem);line-height:1.02;margin:0 0 1.2rem;font-weight:600}
.lab-index h1 span{color:var(--color-gold,#fbb600)}
.lab-index__lede{color:#b9b3a9;max-width:42rem;line-height:1.55;margin:0}
.lab-index code{font-family:var(--font-mono);color:#f2efe9}
.lab-index__grid{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,26rem),1fr));gap:1.5rem}
.lab-index__grid a{display:flex;flex-direction:column;height:100%;color:inherit;text-decoration:none;border:1px solid #2a2724;border-radius:14px;overflow:hidden;background:#131210;transition:border-color .3s,transform .4s cubic-bezier(.2,.7,.2,1)}
.lab-index__grid a:hover,.lab-index__grid a:focus-visible{border-color:var(--color-gold,#fbb600);transform:translateY(-3px)}
.lab-index__grid img{width:100%;aspect-ratio:16/10;object-fit:cover;display:block;background:#0b0a09}
.lab-index__num{font-family:var(--font-mono);font-size:.75rem;color:var(--color-gold,#fbb600);padding:1.1rem 1.25rem 0}
.lab-index h2{font-family:var(--font-display);font-size:1.45rem;margin:.35rem 1.25rem .6rem;font-weight:600}
.lab-index__grid p{margin:0 1.25rem .7rem;color:#b9b3a9;line-height:1.5;font-size:.95rem}
.lab-index__grid .lab-index__sells{color:#f2efe9}
.lab-index__url{margin:auto 1.25rem 1.1rem;padding-top:.5rem;font-family:var(--font-mono);font-size:.75rem;color:#7d776e}
@media (prefers-reduced-motion:reduce){.lab-index__grid a{transition:none}.lab-index__grid a:hover{transform:none}}
`;
