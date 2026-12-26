import {stockPromise} from '~/lib/preorder-campaign';
import {ShipChip, parcelPromise, shipChipText} from './ShipChip';
import {delaysStockParcel} from '~/lib/stock-parcel';

/** What a promise ships with as a phrase: "with batch 2". Null for stock. */
export function whenPhrase(promise: string | null | undefined, ifFunded = false): string | null {
  const chip = stockPromise(promise) ? null : shipChipText(promise, ifFunded);
  return chip ? chip.text.replace(/^Ships\s+/, '') : null;
}

/**
 * When the parcel would ship with a candidate line in it, or null when the
 * parcel does not wait longer for it (or the cart is empty). A one-parcel
 * order ships with its latest line.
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
 * when the candidate itself is the last one ready (or the cart is empty).
 * A part offered next to a cart that ships later says it ships with that
 * order, not on its own.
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
 * The ship chip of a cart or drawer line. In a one-parcel order a line that
 * is ready before the parcel shows what the parcel waits for. A funding
 * target carries its condition: "Ships with batch 2 if the target is
 * reached".
 */
export function LineShipChip({
  promise,
  parcel,
  className,
}: {
  promise: string | null | undefined;
  /** The promise the one-parcel order waits for, or null when every line ships together. */
  parcel: string | null;
  className?: string;
}) {
  return <ShipChip promise={parcel && promise ? parcel : promise} className={className} ifFunded />;
}
