import type {MoneyV2} from '~/lib/product-shapes';
import {Price} from '~/components/Price';

/** The price as one absolute amount. `was` is only the single-piece price
 *  beside a quantity step's price, which the shop does charge. Never the
 *  standard price of a preorder: that was never charged (Directive 98/6/EC
 *  art. 6a). */
export function ProductPrice({price, was}: {price?: MoneyV2 | null; was?: string | null}) {
  return (
    <span className="product-price">
      {price ? <Price was={was} now={price.amount} currency={price.currencyCode} /> : <span>&nbsp;</span>}
    </span>
  );
}
