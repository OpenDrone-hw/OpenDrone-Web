import {Package} from 'lucide-react';
import {Link} from 'react-router';
import {OrderInvoiceBlock} from '~/components/commerce/account/AccountPages';
import type {AccountOrder} from '~/lib/accounts/customer-shopify';
import {formatOrderDate, formatOrderMoney, orderItems, orderStatus} from '~/lib/accounts/order-display';
import type {OrderInvoice} from '~/lib/commerce/customer-invoices';

/** One Shopify order on the account page (Shopify-account mode), with the app's invoice block when the app has one. */
const ORDER_THUMBS = 4;

/** An order paid this long ago without an invoice is late: the page stops promising "within about an hour". */
const LATE_MS = 2 * 24 * 60 * 60 * 1000;
const paid = (s: string | null) => s === 'PAID' || s === 'PARTIALLY_REFUNDED';

export function OrderCard({order, invoice, manage = false}: {order: AccountOrder; invoice?: OrderInvoice; manage?: boolean}) {
  const status = orderStatus(order);
  const {shown, more} = orderItems(order.lines);
  const total = formatOrderMoney(order.total);
  const thumbs = order.lines.slice(0, ORDER_THUMBS);
  const rest = order.lines.length - thumbs.length;
  return (
    <li className="account-hub-order">
      <div className="account-hub-order-top">
        <ul className="account-hub-thumbs" aria-label="Items">
          {thumbs.map((line) => (
            <li key={`${line.sku ?? line.name}|${line.variant ?? ''}`} className="account-hub-thumb" title={line.variant ? `${line.name}, ${line.variant}` : line.name}>
              {line.image ? (
                <img src={line.image} alt={line.name} loading="lazy" width={88} height={88} />
              ) : (
                <span className="account-hub-thumb-empty" aria-label={line.name}>
                  <Package aria-hidden="true" size={22} strokeWidth={1.5} />
                </span>
              )}
              {line.quantity > 1 ? <span className="account-hub-thumb-qty">{line.quantity}×</span> : null}
            </li>
          ))}
          {rest > 0 ? (
            <li className="account-hub-thumb account-hub-thumb-more" aria-label={`${rest} more`}>
              +{rest}
            </li>
          ) : null}
        </ul>
        <div className="order-ss-card-actions">
          {manage ? (
            <Link to={`/account/orders/${order.name.replace(/^#/, '')}`} className="account-hub-btn">
              Manage order
            </Link>
          ) : null}
          {order.statusPageUrl ? (
            <a href={order.statusPageUrl} className={manage ? 'account-dashboard-card-link' : 'account-hub-btn'}>
              {manage ? 'Order status' : 'View order'}
            </a>
          ) : null}
        </div>
      </div>
      <dl className="account-hub-meta">
        <div>
          <dt>Order number</dt>
          <dd>{order.name}</dd>
        </div>
        <div>
          <dt>Order date</dt>
          <dd>{formatOrderDate(order.createdAt)}</dd>
        </div>
        <div>
          <dt>Total</dt>
          <dd>{total ?? '-'}</dd>
        </div>
        <div>
          <dt>Status</dt>
          <dd className="account-hub-status" data-tone={status.tone}>
            {status.label}
          </dd>
        </div>
      </dl>
      {shown.length > 0 ? (
        <p className="account-hub-items">
          {shown.map((item) => `${item.quantity}× ${item.name}${item.variant ? ` ${item.variant}` : ''}`).join(', ')}
          {more > 0 ? `, +${more} more` : null}
        </p>
      ) : null}
      {status.note ? <p className="account-hub-items">{status.note}</p> : null}
      {invoice ? <OrderInvoiceBlock o={invoice} late={paid(order.financialStatus) && Date.now() - Date.parse(order.createdAt) > LATE_MS} /> : null}
    </li>
  );
}

