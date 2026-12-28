import {Txt} from '~/components/Txt';
import {copyFill} from '~/lib/copy';
import {bindingDate} from '~/lib/preorder-campaign';

/** Beside every Checkout button: the date a pre-order is agreed by, and what ordering accepts. */
export function OrderTerms({
  lines,
  us,
  className,
}: {
  lines: Parameters<typeof bindingDate>[0];
  us: boolean;
  className: string;
}) {
  const agreed = bindingDate(lines, us);
  return (
    <p className={className}>
      {agreed
        ? agreed.kind === 'ship'
          ? copyFill('cart.note_ships_by', 'Ships by {date}.', {date: agreed.date})
          : copyFill('cart.note_delivery_by', 'Delivery by {date}.', {date: agreed.date})
        : null}{' '}
      <Txt id={us ? 'cart.note_terms_us' : 'cart.note_terms'} />
    </p>
  );
}
