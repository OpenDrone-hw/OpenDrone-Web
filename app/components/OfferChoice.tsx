import {copyFill} from '~/lib/copy';
import {shopifyImageUrl} from '~/lib/shopify-image';

/** The partner board a stack add-on offers beside this board, bought now. */
export type StackAddon = {
  /** "OpenESC 20x20". */
  name: string;
  /** The partner's Buy now price, formatted. */
  price: string;
  thumb: string | null;
};

/**
 * The partner board as one tick row under the status line ("Add the
 * OpenESC 20x20" at the left, "+€49.00" at the right). Ticking it never
 * changes the buttons: the total shows in the row under them.
 */
export function AddonRow({
  partner,
  checked,
  onChange,
}: {
  partner: StackAddon | null;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  if (!partner) return null;
  return (
    <label className={`offer-addon${checked ? ' is-checked' : ''}`} data-stack-addon>
      <input type="checkbox" className="offer-addon-input" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      {partner.thumb ? <img className="offer-addon-thumb" src={shopifyImageUrl(partner.thumb, 64)} alt="" width={28} height={28} loading="lazy" decoding="async" aria-hidden="true" /> : null}
      <span className="offer-addon-text">
        {copyFill('product-chrome.offer_addon_name', 'Add the {name}', {name: partner.name})}
      </span>
      <span className="offer-addon-price">+{partner.price}</span>
    </label>
  );
}
