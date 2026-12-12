import assert from 'node:assert/strict';
import {it} from 'node:test';
import {BILLING_REQUESTED, LATE_INVOICE, LEFT_CREDITED, NO_INVOICE, billingRequestText, billingSentText, givenLines, invoiceNote} from './invoice-copy.ts';

const INV = {number: 'OD-2026-0101', issued_at: '2026-12-01'};
const correction = (then: 'correct' | 'cancel', corrected?: string) => ({number: 'ODC-2026-0011', issued_at: '2026-12-02', reason: 'correction' as const, then, corrected});
const approved = {status: 'approved' as const, at: '2026-12-02', invoice_number: INV.number};

it('says the invoice comes within about an hour of payment, or once the order ships', () => {
  assert.equal(invoiceNote({invoice: null, canceled: false, invoice_expected: 'paid'}), 'Your invoice appears here within about an hour of payment.');
  assert.equal(invoiceNote({invoice: null, canceled: false, invoice_expected: 'shipped'}), 'Your invoice appears here once your order ships.');
  // Paid days ago and still no invoice: no more "within an hour", the way to ask instead.
  assert.equal(invoiceNote({invoice: null, canceled: false, invoice_expected: 'paid'}, true), LATE_INVOICE);
  assert.equal(invoiceNote({invoice: null, canceled: false, invoice_expected: 'shipped'}, true), 'Your invoice appears here once your order ships.');
  assert.equal(invoiceNote({invoice: INV, canceled: false, invoice_expected: 'paid'}), null);
});

it('says why an order gets no invoice instead of promising one', () => {
  const none = {invoice: null, canceled: false, invoice_expected: 'none' as const};
  assert.equal(invoiceNote({...none, no_invoice_reason: 'refunded'}), NO_INVOICE.refunded);
  assert.equal(invoiceNote({...none, no_invoice_reason: 'before_invoicing'}, true), NO_INVOICE.before_invoicing);
  assert.match(invoiceNote({...none, no_invoice_reason: 'elsewhere'}) ?? '', /Ask us through support\./);
  // A test order, or a reason this site does not know yet: nothing, never "within about an hour".
  assert.equal(invoiceNote({...none, no_invoice_reason: 'test'}), null);
  assert.equal(invoiceNote(none), null);
  for (const text of Object.values(NO_INVOICE)) assert.match(text, /\.$/);
});

it('never says the invoice comes after payment once it was credited', () => {
  const base = {invoice: null, canceled: false, invoice_expected: 'paid' as const};
  assert.equal(invoiceNote({...base, credit_notes: [correction('cancel')]}), LEFT_CREDITED);
  assert.match(invoiceNote({...base, credit_notes: [correction('correct')]}) ?? '', /corrected invoice follows/);
  // A billing change says it in its own line.
  assert.equal(invoiceNote({...base, credit_notes: [correction('correct')], billing_request: approved}), null);
  assert.equal(invoiceNote({...base, credit_notes: [{number: 'ODC-2026-0012', issued_at: '2026-12-02', reason: 'refund'}]}), null);
});

it('says where a billing change stands, true in every state', () => {
  // made: the corrected invoice is there
  assert.match(billingRequestText({invoice: {number: 'OD-2026-0140', issued_at: '2026-12-03'}, billing_request: {...approved, corrected: 'OD-2026-0140'}}) ?? '', /corrected invoice is above/);
  assert.match(billingRequestText({invoice: {number: 'OD-2026-0140', issued_at: '2026-12-03'}, billing_request: approved}) ?? '', /corrected invoice is above/);
  // held: credited, the corrected invoice not issued yet
  const held = billingRequestText({invoice: null, billing_request: approved, credit_notes: [correction('correct')]}) ?? '';
  assert.match(held, /We are checking your new details/);
  assert.doesNotMatch(held, /credit note and a corrected invoice follow/);
  // left credited: by the app's flag, or an older app's cancel credit note
  assert.equal(billingRequestText({invoice: null, billing_request: {...approved, left_credited: true}, credit_notes: [correction('cancel')]}), LEFT_CREDITED);
  assert.equal(billingRequestText({invoice: null, billing_request: approved, credit_notes: [correction('cancel')]}), LEFT_CREDITED);
  // closed: the invoice was credited separately
  assert.equal(billingRequestText({invoice: null, billing_request: {...approved, status: 'closed'}, credit_notes: [correction('cancel')]}),
    'Your change was not made: your invoice was credited for another reason. Need a new invoice? Ask us through support.');
  // credited for a correction of its own: the corrected invoice follows, nothing to contact us about
  const closed = {invoice: null, canceled: false, invoice_expected: 'paid' as const, billing_request: {...approved, status: 'closed' as const}, credit_notes: [correction('correct')]};
  assert.equal(billingRequestText(closed), 'Your change was not made: your invoice was credited for another reason.');
  assert.match(invoiceNote(closed) ?? '', /corrected invoice follows here/);
  assert.equal(billingRequestText({invoice: INV, billing_request: {...approved, status: 'requested'}}), BILLING_REQUESTED);
  assert.equal(billingRequestText({invoice: INV, billing_request: {...approved, status: 'rejected', reason: 'No VAT number.'}}), 'Your change was not made: No VAT number.');
  assert.equal(billingRequestText({invoice: INV, billing_request: null}), null);
});

it('shows "We are checking your change" once after a request, and says a removal is a removal', () => {
  const requested = {status: 'requested' as const, at: '2026-12-02', invoice_number: INV.number};
  // The reloaded order carries the request, which already says it: no second line.
  assert.equal(billingSentText('requested', {billing_request: requested}), null);
  assert.equal(billingSentText('requested', {billing_request: null}), BILLING_REQUESTED);
  assert.equal(billingSentText('saved', {billing_request: null}), 'Saved. We will put these on your invoice.');
  assert.equal(billingSentText('saved', {billing_request: null}, true), 'Saved. The company and VAT number are removed from your invoice.');
});

it('shows the given company and billing address back before the invoice, never after', () => {
  const address = {name: 'Jane Doe', address1: 'Tiensestraat 5', zip: '3000', city: 'Leuven', country: 'BE'};
  assert.deepEqual(givenLines({invoice: null, billing_details: {company: 'Example BV', vat_number: 'BE0123456749', address}}),
    ['On your invoice: Example BV, VAT BE0123456749', 'Billing address: Jane Doe, Tiensestraat 5, 3000 Leuven, BE']);
  // after a removal the address stays and says so
  assert.deepEqual(givenLines({invoice: null, billing_details: {company: '', vat_number: '', address}}), ['Billing address: Jane Doe, Tiensestraat 5, 3000 Leuven, BE']);
  assert.deepEqual(givenLines({invoice: INV, billing_details: {company: 'Example BV', vat_number: '', address}}), []);
  assert.deepEqual(givenLines({invoice: null, credit_notes: [correction('cancel')], billing_details: {company: 'Example BV', vat_number: ''}}), []);
});
