/**
 * The account's invoice texts: when the invoice comes, and where a change of billing details stands. Plain TypeScript
 * with type-only imports, so the account page and the node:test suites both load it.
 */
import type {AccountOrder, BillingAddress} from './app-account.ts';

type OrderInvoice = Pick<AccountOrder, 'invoice' | 'canceled' | 'invoice_expected' | 'no_invoice_reason' | 'billing_request' | 'credit_notes' | 'billing_details'>;
type Note = NonNullable<AccountOrder['credit_notes']>[number];

/** The order's latest correction credit note (a refund's credit note leaves the invoice standing), or null. */
function lastCorrection(o: Pick<OrderInvoice, 'credit_notes'>): Note | null {
  return [...(o.credit_notes ?? [])].reverse().find((c) => c.reason === 'correction') ?? null;
}

export const LEFT_CREDITED = 'Your invoice was credited and no corrected invoice follows. Need one? Ask us through support.';

/** The words the account turns into a link to the support form. */
export const ASK_SUPPORT = 'Ask us through support';

/** An order paid days ago that still has no invoice: the hour has passed, so the page no longer promises it. */
export const LATE_INVOICE = 'Your invoice is not ready yet. Need it now? Ask us through support.';

/** Why an order gets no invoice (invoice_expected none), per no_invoice_reason; a test order says nothing. */
export const NO_INVOICE: Record<string, string> = {
  cancelled: 'This order was cancelled, so it has no invoice.',
  refunded: 'This order was refunded, so it has no invoice.',
  free: 'Nothing was paid for this order, so it has no invoice.',
  elsewhere: 'The invoice for this order was made outside your account. Need a copy? Ask us through support.',
  before_invoicing: 'This order is from before invoices were shown in your account. Need an invoice? Ask us through support.',
};

/**
 * When the invoice comes, while the order has none; null when nothing is to be said. `late`: the order was paid days ago
 * (the hour has passed), so the page says it is not ready yet and where to ask. The app issues invoices from its
 * copy of the orders, which the shop import refreshes every hour. An order whose invoice was credited is past that:
 * the billing change explains itself, else the correction says whether a new invoice follows.
 */
export function invoiceNote(
  o: Pick<OrderInvoice, 'invoice' | 'canceled' | 'invoice_expected'> & Partial<Pick<OrderInvoice, 'credit_notes' | 'billing_request' | 'no_invoice_reason'>>,
  late = false,
): string | null {
  if (o.invoice || o.canceled || !o.invoice_expected) return null;
  if (o.invoice_expected === 'none') return NO_INVOICE[o.no_invoice_reason ?? ''] ?? null;
  if (o.credit_notes?.length) {
    const r = o.billing_request;
    if (r?.status === 'approved') return null;
    const c = lastCorrection(o);
    if (c?.then === 'cancel') return LEFT_CREDITED;
    if (c?.then === 'correct') return 'Your invoice was credited for a correction. The corrected invoice follows here.';
    return null;
  }
  if (o.invoice_expected === 'shipped') return 'Your invoice appears here once your order ships.';
  return late ? LATE_INVOICE : 'Your invoice appears here within about an hour of payment.';
}

/**
 * Where the customer's change of billing details stands: waiting, not made (rejected, or the invoice was credited for
 * another reason), made (the corrected invoice is issued), still being checked (approved, its corrected invoice held),
 * or left credited (no corrected invoice follows).
 */
export function billingRequestText(o: Pick<OrderInvoice, 'invoice' | 'billing_request'> & Partial<Pick<OrderInvoice, 'credit_notes'>>): string | null {
  const r = o.billing_request;
  if (!r) return null;
  if (r.status === 'rejected') return `Your change was not made: ${r.reason ?? ''}`.trim();
  if (r.status === 'requested') return BILLING_REQUESTED;
  if (r.status === 'closed') {
    // The other credit note says whether a new invoice follows (invoiceNote); only when none does, ask to contact us.
    const then = lastCorrection(o)?.then;
    return `Your change was not made: your invoice was credited for another reason.${then === 'correct' ? '' : ' Need a new invoice? Ask us through support.'}`;
  }
  const corrected = r.corrected || (o.invoice && o.invoice.number !== r.invoice_number ? o.invoice.number : '');
  if (corrected) return 'Your change is made. The corrected invoice is above.';
  if (r.left_credited || (!o.invoice && lastCorrection(o)?.then === 'cancel')) return LEFT_CREDITED;
  return 'Your change is approved. We are checking your new details, then the corrected invoice follows here.';
}

export const BILLING_REQUESTED = 'We are checking your change. A corrected invoice follows once it is approved.';

/** The line after the billing form was sent. A change request shows once: the reloaded order already carries it. */
export function billingSentText(sent: 'saved' | 'requested' | undefined, o: Pick<OrderInvoice, 'billing_request'>, cleared = false): string | null {
  if (sent === 'requested') return o.billing_request?.status === 'requested' ? null : BILLING_REQUESTED;
  return cleared ? 'Saved. The company and VAT number are removed from your invoice.' : 'Saved. We will put these on your invoice.';
}

/** A billing address on one line, or '' when none was given. */
export function addressLine(a: BillingAddress | null | undefined): string {
  if (!a) return '';
  return [a.name, a.address1, a.address2, [a.zip, a.city].filter(Boolean).join(' '), a.country].map((x) => (x ?? '').trim()).filter(Boolean).join(', ');
}

/**
 * What the customer gave that goes on the invoice, shown back before the first invoice (after it, a change is a
 * request with its own line): the company and VAT number, and the billing address.
 */
export function givenLines(o: Pick<OrderInvoice, 'invoice' | 'billing_details'> & Partial<Pick<OrderInvoice, 'credit_notes'>>): string[] {
  const g = o.billing_details;
  if (!g || o.invoice || o.credit_notes?.length) return [];
  const out: string[] = [];
  const who = [g.company, g.vat_number ? `VAT ${g.vat_number}` : ''].filter(Boolean).join(', ');
  if (who) out.push(`On your invoice: ${who}`);
  const addr = addressLine(g.address);
  if (addr) out.push(`Billing address: ${addr}`);
  return out;
}
