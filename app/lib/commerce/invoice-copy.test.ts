import assert from 'node:assert/strict';
import {it} from 'node:test';
import {BILLING_REQUESTED, billingRequestText, billingSentText, invoiceNote} from './invoice-copy.ts';

const INV = {number: 'OD-2026-0101', issued_at: '2026-12-01'};

it('says the invoice comes within about an hour of payment, or once the order ships', () => {
  assert.equal(invoiceNote({invoice: null, canceled: false, invoice_expected: 'paid'}), 'Your invoice appears here within about an hour of payment.');
  assert.equal(invoiceNote({invoice: null, canceled: false, invoice_expected: 'shipped'}), 'Your invoice appears here once your order ships.');
  assert.equal(invoiceNote({invoice: INV, canceled: false, invoice_expected: 'paid'}), null);
});

it('promises the corrected invoice only while it is not there yet', () => {
  const approved = {status: 'approved' as const, at: '2026-12-02', invoice_number: INV.number};
  assert.match(billingRequestText({invoice: INV, billing_request: approved}) ?? '', /corrected invoice follow here/);
  const corrected = billingRequestText({invoice: {number: 'OD-2026-0140', issued_at: '2026-12-03'}, billing_request: approved}) ?? '';
  assert.doesNotMatch(corrected, /follow/);
  assert.match(corrected, /corrected invoice is above/);
  assert.equal(billingRequestText({invoice: INV, billing_request: {...approved, status: 'requested'}}), BILLING_REQUESTED);
  assert.equal(billingRequestText({invoice: INV, billing_request: {...approved, status: 'rejected', reason: 'No VAT number.'}}), 'Your change was not made: No VAT number.');
  assert.equal(billingRequestText({invoice: INV, billing_request: null}), null);
});

it('shows "We are checking your change" once after a request', () => {
  const requested = {status: 'requested' as const, at: '2026-12-02', invoice_number: INV.number};
  // The reloaded order carries the request, which already says it: no second line.
  assert.equal(billingSentText('requested', {billing_request: requested}), null);
  assert.equal(billingSentText('requested', {billing_request: null}), BILLING_REQUESTED);
  assert.match(billingSentText('saved', {billing_request: null}) ?? '', /^Saved/);
});
