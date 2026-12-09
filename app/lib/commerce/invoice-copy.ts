/**
 * The account's invoice texts: when the invoice comes, and where a change of billing details stands. Plain TypeScript
 * with type-only imports, so the account page and the node:test suites both load it.
 */
import type {AccountOrder} from './app-account.ts';

type OrderInvoice = Pick<AccountOrder, 'invoice' | 'canceled' | 'invoice_expected' | 'billing_request'>;

/** When the invoice comes, while the order has none; null when nothing is to be said. The app issues invoices from its
 *  copy of the orders, which the shop import refreshes every hour. */
export function invoiceNote(o: Pick<OrderInvoice, 'invoice' | 'canceled' | 'invoice_expected'>): string | null {
  if (o.invoice || o.canceled || !o.invoice_expected) return null;
  return o.invoice_expected === 'shipped' ? 'Your invoice appears here once your order ships.' : 'Your invoice appears here within about an hour of payment.';
}

/**
 * Where the customer's change of billing details stands. An approved change waits for its corrected invoice while the
 * order's invoice is still the one the change was about; once the corrected invoice is there, it says so.
 */
export function billingRequestText(o: Pick<OrderInvoice, 'invoice' | 'billing_request'>): string | null {
  const r = o.billing_request;
  if (!r) return null;
  if (r.status === 'rejected') return `Your change was not made: ${r.reason ?? ''}`.trim();
  if (r.status === 'requested') return BILLING_REQUESTED;
  const pending = !o.invoice || o.invoice.number === r.invoice_number;
  return pending ? 'Your change is approved. A credit note and a corrected invoice follow here.' : 'Your change is made. The corrected invoice is above.';
}

export const BILLING_REQUESTED = 'We are checking your change. A corrected invoice follows once it is approved.';

/** The line after the billing form was sent. A change request shows once: the reloaded order already carries it. */
export function billingSentText(sent: 'saved' | 'requested' | undefined, o: Pick<OrderInvoice, 'billing_request'>): string | null {
  if (sent === 'requested') return o.billing_request?.status === 'requested' ? null : BILLING_REQUESTED;
  return 'Saved. We will put these on your invoice.';
}
