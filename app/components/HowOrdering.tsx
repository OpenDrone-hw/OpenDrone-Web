import {Link, useRouteLoaderData} from 'react-router';
import {ShoppingBag} from 'lucide-react';
import {ExpressBuy, useExpressRefusal} from '~/components/ExpressBuy';
import {copyFill, copyText} from '~/lib/copy';
import {formatPrice} from '~/lib/catalog';
import {paysEuVat} from '~/lib/visitor-country';
import {campaignDate} from '~/lib/preorder-campaign';
import {PartsArt} from '~/components/Drawn';
import {MakingFlow} from '~/components/MakingFlow';
import {CapabilityStairs} from '~/components/CapabilityStairs';

export type HowOrderingStack = {
  size: string;
  lines: Array<{sku: string; quantity: number}>;
  price: number;
  currency: string;
};

export type HowOrderingData = {
  /** The FC and ESC stacks this visitor can buy now: empty outside the EU
   *  or once batch 1 is gone, and the in-stock block is then absent. */
  stacks: HowOrderingStack[];
  /** The ISO day the early bird ends (content/preorders.json). */
  endsDay: string;
  /** Any SKU still sells under retail on a price step (content/preorders.json `priceTiers`). */
  earlyBird: boolean;
  /** What happens after endsDay (content/preorders.json `afterEndsOn`). */
  afterEndsOn: 'closed' | 'retail' | 'earlyBird';
  /** The server's day, so the page renders the same on hydration. */
  today: string;
  us: boolean;
  international: boolean;
};

const say = (key: string, fallback: string, vars: Record<string, string | number> = {}) =>
  copyFill(`preorder.${key}`, fallback, vars);

/**
 * /preorder with buy now or pre-order on: how we work, as one drawing, then
 * where we want to go, then how to order: the stack in stock and everything
 * on pre-order. A visitor outside the EU sees the pre-order block alone.
 */
export function HowOrdering({data}: {data: HowOrderingData}) {
  const refusal = useExpressRefusal();
  const country = (useRouteLoaderData('root') as {visitorCountry?: string | null} | undefined)?.visitorCountry ?? null;
  const ends = campaignDate(data.endsDay);
  // The early bird runs while a price step is left and its end date is ahead.
  const earlyOpen = data.earlyBird && data.today <= data.endsDay;
  const priceLine = data.us
    ? (copyText('product-chrome.buy_us_price_note') ?? 'Duties included')
    : data.international
      ? (copyText('product-chrome.buy_international_price_note') ?? 'No EU VAT charged. Import taxes may be due on delivery.')
      : paysEuVat(country) || !country
        ? say('pay_vat', 'Prices include VAT')
        : null;
  return (
    <div className="ho">
      <header className="ho-head">
        <h1 className="page-title">{say('why_title', 'Open hardware, one batch at a time.')}</h1>
        <p className="ho-lead">{say('why_lead', 'Drone software has been open source for years. The hardware never was. Now it is, and you can buy it.')}</p>
      </header>
      <h2 className="section-title ho-section-title">{say('how_we_title', 'How it works')}</h2>
      <MakingFlow />
      <h2 className="section-title ho-section-title">{say('next_title', 'Where we want to go')}</h2>
      <p className="ho-lead">{say('next_line', 'Make more of it ourselves, closer to home. We buy each step with what we earn.')}</p>
      <CapabilityStairs />
      <Link to="/production" prefetch="intent" className="text-link ho-more">{say('next_link', 'The whole story')}</Link>
      <h2 className="section-title ho-section-title">{say('how_title', 'How to order')}</h2>
      <div className={`ho-lanes${data.stacks.length ? '' : ' is-single'}`}>
        {data.stacks.length ? (
          <section className="ho-lane" aria-labelledby="ho-stock">
            <PartsArt show="stack" />
            <h3 id="ho-stock" className="ho-lane-title">{say('lane_stock_title', 'In stock: the {{stock_lines}} stack')}</h3>
            <p className="ho-line is-stock">{say('lane_stock_line', 'Ships from {{stock_from}}, {{stock_scope}} only')}</p>
            <div className="ho-actions">
              {data.stacks.map((stack) => (
                <ExpressBuy key={stack.size} lines={stack.lines} className="hero-build-add" product={`stack-${stack.size}-inch`}>
                  <ShoppingBag size={16} aria-hidden="true" />
                  {say('lane_stock_cta', 'Buy the {size}-inch stack now', {size: stack.size})}
                  <span className="hero-build-total">{formatPrice(stack.price.toFixed(2), stack.currency)}</span>
                </ExpressBuy>
              ))}
            </div>
            {refusal ? <p className="cart-line-error" role="alert">{refusal}</p> : null}
            <p className="ho-line is-muted"><Link to="/en/algemene-voorwaarden" className="text-link is-quiet">{copyText('product-chrome.offer_terms_buy_now') ?? 'By ordering you accept the terms'}</Link></p>
          </section>
        ) : null}
        <section className="ho-lane" aria-labelledby="ho-preorder">
          <PartsArt show={data.stacks.length ? 'rest' : 'all'} />
          {/* With an in-stock lane beside it, an FC or ESC ordered alone ships
              from stock; with anything else in the order it ships with it. */}
          <h3 id="ho-preorder" className="ho-lane-title">
            {data.stacks.length ? say('lane_preorder_title_rest', 'Pre-order: the rest of the build') : say('lane_preorder_title', 'Pre-order: everything')}
          </h3>
          <p className="ho-line">
            {data.stacks.length
              ? earlyOpen
                ? say('lane_preorder_line_rest', 'Motors, frames, receivers and props. One order ships together with {{preorder_batch}}, so an FC or ESC in it waits too, at the early bird price.')
                : say('lane_preorder_line_rest_retail', 'Motors, frames, receivers and props. One order ships together with {{preorder_batch}}, so an FC or ESC in it waits too.')
              : say('lane_preorder_line', 'Every product, {{stock_lines}} included. Ships with {{preorder_batch}}, worldwide.')}
          </p>
          <div className="ho-actions">
            <Link to="/products" prefetch="intent" className="hero-build-add">
              <span className="btn-label">{say('lane_preorder_cta', 'Pre-order from the products')}</span>
            </Link>
          </div>
        </section>
      </div>
      <p className="ho-line is-muted ho-pay-line">
        <span>{say('pay_full', 'Pay in full when you order.')}</span> {priceLine ? <span>{priceLine.replace(/\.?$/, '.')} </span> : null}
        <Link to="/en/algemene-voorwaarden#art-7bis" className="text-link">{say('pay_terms', 'Pre-order terms')}</Link>
      </p>
    </div>
  );
}
