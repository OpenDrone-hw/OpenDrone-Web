import {HeroWordmark} from '~/components/HeroWordmark';
import type {HeroBuild} from '~/lib/hero-build';
import {STOPS} from './story';
import {buyCopy, copyFor, coverCopy} from './content';
import {BuyRow, Kit, Picker, partFor} from './parts';

/*
 * The still version, for phones, reduced motion and desktops without a
 * hardware GPU: the same stops as a column on one gold line, each with a
 * still rendered from the film (public/hero-final/<model>-<stop>.webp, made
 * by the film's capture hook) so both versions look the same.
 */

const STILLS = new Set(['open', 'link', 'crsf', 'gyro', 'dshot', 'phase', 'thrust']);
/** Cover still heights at 900 px wide (each is cropped to its drone). */
const COVER_H: Record<string, number> = {od5: 547, od3: 687};
const still = (model: string, id: string) => (STILLS.has(id) ? `/hero-final/${model}-${id}.webp` : null);

export function Column({model, kit, comingSoon, size, onSize, actions}: {model: string; kit: HeroBuild | null; comingSoon: boolean; size: string; onSize: (s: string) => void; actions: React.ReactNode}) {
  const cover = coverCopy(model);
  const buy = buyCopy(model);
  const stops = STOPS.map((s) => ({s, c: copyFor(model, s.id)})).filter((x) => x.c);
  return (
    <div className="hf-col">
      <header className="hf-col__head">
        <h1 className="hf-col__mark" aria-label="OpenDrone">
          <HeroWordmark progress={1} className="is-filled" />
        </h1>
        <p className="film-open__line">{cover.line}</p>
        <img className="hf-col__hero" src={still(model, 'open')!} alt="The assembled drone, seen from above at the front corner" width={900} height={COVER_H[model] ?? 600} fetchPriority="high" />
        <Picker size={size} onSize={onSize} className="hf-col__sizes" />
        {actions}
        <p className="film-open__note">{buy.partsNotRtf}</p>
      </header>
      <ol className="hf-col__path">
        {stops.map(({s, c}) => {
          const img = still(model, s.id);
          return (
            <li key={s.id} className="hf-col__stop">
              <span className="hf-col__node" aria-hidden="true" />
              <p className="film-caption__eyebrow">{c!.eyebrow}</p>
              <h2 className="hf-caption__title">{c!.headline}</h2>
              <p className="hf-caption__line">{c!.line}</p>
              {c!.chips?.length ? (
                <ul className="hf-chips">
                  {c!.chips.map((chip) => (
                    <li key={chip}>{chip}</li>
                  ))}
                </ul>
              ) : null}
              {c!.note ? <p className="film-caption__note">{c!.note}</p> : null}
              {img ? <img className="hf-col__img" src={img} alt={`${c!.eyebrow}: ${c!.headline}`} width={900} height={783} loading="lazy" decoding="async" /> : null}
              <BuyRow part={partFor(kit, s.role)} kit={kit} comingSoon={comingSoon} />
            </li>
          );
        })}
      </ol>
      <div className={`hf-col__kit hero-buy--guide${comingSoon ? ' hf-soon' : ''}`} id="build">
        <p className="film-caption__eyebrow">{buy.kit}</p>
        <h2 className="film-end__title">The whole path, in one box of parts.</h2>
        <Kit build={kit} />
        <ul className="hf-end__notes">
          <li>{buy.motorOem}</li>
          <li>{buy.video}</li>
        </ul>
      </div>
    </div>
  );
}
