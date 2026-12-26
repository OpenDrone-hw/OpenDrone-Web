import {datedShipParts} from '~/lib/preorder-campaign';
import {ShipChip, parcelPromise, shipChipText} from './ShipChip';
import {delaysStockParcel} from '~/lib/stock-parcel';


/** When a promise ships as a phrase: "by 31 Mar 2027" for a funding-target
 *  ETA, "in early Dec 2026" for a dated batch. Null when it names neither. */
export function whenPhrase(promise: string | null | undefined, ifFunded = false): string | null {
  const chip = shipChipText(promise, ifFunded);
  if (!chip) return null;
  if (chip.kind === 'target') return chip.text.replace(/^Ships\s+/, '');
  const when = datedShipParts(promise)?.when;
  return when ? `in ${when}` : null;
}

/**
 * When the parcel would ship with a candidate line in it, or null when the
 * parcel keeps its date (or the cart is empty). A one-parcel order ships
 * with its latest line.
 */
export function parcelDelay(
  cartPromises: Array<string | null | undefined>,
  candidate: string | null | undefined,
): {to: string} | null {
  // A cart that ships from stock: a March item makes the whole order wait.
  if (delaysStockParcel(cartPromises, candidate)) {
    const to = whenPhrase(candidate, true);
    return to ? {to} : null;
  }
  const now = parcelPromise(cartPromises);
  if (!now || !candidate) return null;
  const next = parcelPromise([...cartPromises, candidate]);
  if (!next || next === now) return null;
  // Only a parcel with a date of its own is delayed: one that waits for a batch waits already.
  const to = shipChipText(now)?.kind === 'date' ? whenPhrase(next, true) : null;
  return to ? {to} : null;
}

/**
 * The promise of the parcel that would hold a candidate line back, or null
 * when the candidate sets the parcel's date itself (or the cart is empty).
 * A part offered next to a cart that ships later says it ships with that
 * order, on the order's date, not on its own.
 */
export function heldBy(
  cartPromises: Array<string | null | undefined>,
  candidate: string | null | undefined,
): string | null {
  if (!candidate) return null;
  const next = parcelPromise([...cartPromises, candidate]);
  return next && next !== candidate ? next : null;
}

/**
 * The ship chip of a cart or drawer line: one short date. In a one-parcel
 * order a line that is ready before the parcel shows the parcel's date, the
 * one it ships on. A funding-target date carries its condition, as checkout
 * does: "Ships by 31 Mar 2027 if the target is reached".
 */
export function LineShipChip({
  promise,
  parcel,
  className,
}: {
  promise: string | null | undefined;
  /** The promise the one-parcel order waits for, or null for a single date. */
  parcel: string | null;
  className?: string;
}) {
  return <ShipChip promise={parcel && promise ? parcel : promise} className={className} ifFunded />;
}
