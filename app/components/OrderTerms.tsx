import {Txt} from '~/components/Txt';
import {copyFill} from '~/lib/copy';
import {bindingDate} from '~/lib/preorder-campaign';
import {US_TERMS_FIELD} from '~/lib/shopify-cart-action';

/**
 * Beside every Checkout button: the date a pre-order is agreed by, and what
 * ordering accepts. A US buyer ticks it (terms 7ter.3): the box belongs to
 * the checkout form `form`, so the browser asks for it before it goes on,
 * from whichever Checkout button.
 */
export function OrderTerms({
  lines,
  us,
  form,
  className,
}: {
  lines: Parameters<typeof bindingDate>[0];
  us: boolean;
  form: string;
  className: string;
}) {
  const agreed = bindingDate(lines, us);
  const date = agreed
    ? agreed.kind === 'ship'
      ? copyFill('cart.note_ships_by', 'Ships by {date}.', {date: agreed.date})
      : copyFill('cart.note_delivery_by', 'Delivery by {date}.', {date: agreed.date})
    : null;
  if (!us) return <p className={className}>{date} <Txt id="cart.note_terms" /></p>;
  return (
    <div className={className}>
      {date ? <div>{date}</div> : null}
      <label className="flex items-start gap-2">
        <input type="checkbox" name={US_TERMS_FIELD} value="1" required form={form} className="mt-[3px] shrink-0" />
        <span><Txt id="cart.note_terms_us" /></span>
      </label>
    </div>
  );
}
