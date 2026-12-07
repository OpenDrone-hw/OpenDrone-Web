import {Link} from '~/components/nav';
import {Txt} from '~/components/Txt';
import {AddToCartButton} from '~/components/AddToCartButton';
import {HeroBuildGuide} from '~/components/HeroBuildGuide';
import {HeroBuildChoice} from '~/components/HeroBuildChoice';
import {HERO_AIRFRAMES} from '~/lib/hero-airframes';
import {droneBySize} from './drones';
import {preloadAssembly} from '~/components/hero/preload';
import {cartAddUrl, formatPrice} from '~/lib/catalog';
import type {HeroBuild, HeroBuildPart} from '~/lib/hero-build';
import type {BuildRole} from '~/lib/build-recommendations';

/* Shop pieces shared by the film and the still column. */

export const partFor = (kit: HeroBuild | null, role?: BuildRole) => (role && kit ? (kit.parts.find((p) => p.role === role) ?? null) : null);

export function kitTotal(kit: HeroBuild | null, comingSoon: boolean) {
  return kit && !comingSoon && kit.parts.length && kit.parts.every((p) => p.price !== null) ? kit.parts.reduce((t, p) => t + (p.price ?? 0) * p.quantity, 0) : null;
}

/** The buy action for one part: launch news while the shop is closed. */
/** "OpenMotor 5\" 6S (2306, 1950 KV)" -> "OpenMotor 5\" 6S": the name without its spec list. */
const shortName = (title: string) => {
  const words = title.replace(/\s*[(,].*$/, '').trim().split(/\s+/);
  // "HQProp 5x4.3x3 V2S propeller set" -> "HQProp 5x4.3x3": the button stays short.
  return (words.length > 3 ? words.slice(0, 2) : words).join(' ');
};

export function BuyRow({part, kit, comingSoon}: {part: HeroBuildPart | null; kit: HeroBuild | null; comingSoon: boolean}) {
  if (!part) return null;
  const qty = part.quantity;
  const total = part.price != null ? part.price * qty : null;
  return (
    <div className="film-caption__buy hf-buy">
      {comingSoon ? (
        <Link prefetch="intent" to="/newsletter" className="film-caption__add">
          {shortName(part.title)}: get launch news
        </Link>
      ) : part.available && total !== null && kit?.addUrl ? (
        <AddToCartButton
          href={cartAddUrl(kit.addUrl, [{sku: part.sku, quantity: qty}])}
          product={part.handle}
          placement="home_film"
          className="film-caption__add"
          compactError
          revenue={{amount: total, currency: part.currency}}
        >
          {qty > 1 ? `Add ${qty}` : 'Add'}
          <span className="film-caption__price">{formatPrice(total.toFixed(2), part.currency)}</span>
        </AddToCartButton>
      ) : (
        <span className="film-caption__out">
          <Txt id="home.build_unavailable" fallback="Unavailable" />
        </span>
      )}
      <Link prefetch="intent" className="film-caption__link" to={part.url} aria-label={`View ${part.title}`}>
        {comingSoon ? 'Part page' : part.title}
        <span aria-hidden="true"> →</span>
      </Link>
    </div>
  );
}

/** The whole kit: the parts list with ticks and one buy button. */
export function Kit({build}: {build: HeroBuild | null}) {
  if (!build)
    return (
      <Link to="/products" className="film-link">
        <Txt id="home.build_browse" fallback="Browse parts" />
      </Link>
    );
  return build.choice ? <HeroBuildChoice key={build.id} build={build} /> : <HeroBuildGuide key={build.id} build={build} />;
}

export function Picker({size, onSize, className}: {size: string; onSize: (s: string) => void; className: string}) {
  // Hover or focus on a drone: its bytes start at once, so the switch never waits on the network.
  const warm = (key: string) => {
    const d = droneBySize(key);
    if (d) void preloadAssembly(d.id, 'low').catch(() => {});
  };
  return (
    <div className={className} role="group" aria-label="Drone">
      {HERO_AIRFRAMES.filter((a) => droneBySize(a.key)).map((a) => (
        <button key={a.key} type="button" className={`film-size${a.key === size ? ' is-active' : ''}`} aria-pressed={a.key === size} onClick={() => onSize(a.key)} onPointerEnter={() => warm(a.key)} onFocus={() => warm(a.key)}>
          {a.label}
        </button>
      ))}
    </div>
  );
}
