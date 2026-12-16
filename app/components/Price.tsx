import {formatPrice} from '~/lib/catalog';

/**
 * One price, with the price before its discount struck through in front of
 * it. Every place that shows a build or a cart line uses this, so a discount
 * looks the same on the home page, the product pages and in the cart.
 */
export function Price({now, was, currency}: {now: number | string; was?: number | string | null; currency: string}) {
  const lowered = was != null && Number(was) > Number(now);
  return (
    <>
      {lowered ? <s className="price-was">{formatPrice(was, currency)}</s> : null}
      {lowered ? ' ' : null}
      {formatPrice(now, currency)}
    </>
  );
}
