import {copyFill} from '~/lib/copy';
import type {LineOffer as Offer} from '~/lib/line-offer';

/** The discount of one cart line, on the cart page and in the drawer. The next step shows on the cart page only. */
export function LineOffer({off = 0, next = null}: Partial<Offer>) {
  if (!off && !next) return null;
  return (
    <span className="line-offer">
      {off ? <span className="line-offer-off">{copyFill('cart.line_off', '{off}% off', {off})}</span> : null}
      {next ? <span>{copyFill('cart.line_next_step', '{more} more for {off}% off', {...next})}</span> : null}
    </span>
  );
}
