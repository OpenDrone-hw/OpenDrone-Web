import {Form, Link, useFetcher, useNavigation} from 'react-router';
import {useEffect, useRef, useState} from 'react';
import {formatMoney, vatLabel} from '~/lib/commerce/app-api';
import {ASK_SUPPORT, billingRequestText, billingSentText, givenLines, invoiceNote} from '~/lib/commerce/invoice-copy';
import {invoiceHref, orderBreakdown, orderStatus, type Account, type AccountAddress, type AccountOrder} from '~/lib/commerce/app-account';

const REGION = typeof Intl !== 'undefined' && 'DisplayNames' in Intl ? new Intl.DisplayNames(['en'], {type: 'region'}) : null;
const countryName = (c: string) => REGION?.of(c) ?? c;
const day = (iso: string) => (iso ? new Date(iso).toLocaleDateString('en-GB', {day: 'numeric', month: 'short', year: 'numeric'}) : '');

function Address({a}: {a: Omit<AccountAddress, 'id' | 'saved'>}) {
  return (
    <address className="acct-address">
      {a.name}
      <br />
      {a.line1}
      {a.line2 ? <><br />{a.line2}</> : null}
      <br />
      {a.postal_code} {a.city}
      <br />
      {countryName(a.country)}
    </address>
  );
}

function OrderCard({o}: {o: AccountOrder}) {
  const status = orderStatus(o);
  const t = o.shipment;
  const breakdown = orderBreakdown(o.quote);
  return (
    <article className="co-card acct-order">
      <header className="acct-order-head">
        <h2>Order {o.number}</h2>
        <span className={`acct-chip${status === 'Shipped' ? ' is-shipped' : ''}`}>{status}</span>
      </header>
      <p className="co-quiet">Placed {day(o.created)}</p>
      <ul className="acct-lines">
        {o.lines.map((l) => (
          <li key={`${l.title}|${l.variant_title}`}>
            <span>{[l.title, l.variant_title === 'Default Title' ? '' : l.variant_title].filter(Boolean).join(' ')} <span className="co-dim">x {l.qty}</span></span>
            <span className="co-num">{formatMoney(l.total_minor, o.quote.currency)}</span>
          </li>
        ))}
        {breakdown.map((r) => (
          <li key={r.key} className="acct-sub"><span>{r.label}</span><span className="co-num">{r.value === 'Free' ? 'Free' : `${r.minus ? '\u2212' : ''}${formatMoney(r.value, o.quote.currency)}`}</span></li>
        ))}
        <li className="acct-total"><span>Total</span><span className="co-num">{formatMoney(o.quote.total_minor, o.quote.currency)}</span></li>
        {o.quote.vat_included_minor != null ? (
          <li className="acct-sub acct-vat"><span>{vatLabel({vat_label: o.quote.vat_label ?? undefined})}</span><span className="co-num">{formatMoney(o.quote.vat_included_minor, o.quote.currency)}</span></li>
        ) : null}
      </ul>
      <div className="acct-order-foot">
        {o.ship_address ? <div><p className="co-quiet">Shipping to</p><Address a={o.ship_address} /></div> : null}
        <div>
          <p className="co-quiet">Tracking</p>
          {t?.tracking_number ? (
            <p className="acct-track">
              {t.carrier ? `${t.carrier}: ` : ''}
              {t.tracking_url ? <a href={t.tracking_url} rel="noreferrer noopener">{t.tracking_number}</a> : t.tracking_number}
              {t.eta ? <><br /><span className="co-dim">Expected {t.eta}</span></> : null}
            </p>
          ) : (
            <p className="co-dim">Not shipped yet. The tracking number shows here and in your shipping mail.</p>
          )}
        </div>
      </div>
      <div className="acct-actions acct-order-actions">
        {o.invoice ? (
          <a className="acct-btn acct-btn-link" href={invoiceHref(o.invoice, o.number)} target="_blank" rel="noreferrer">
            Invoice {o.invoice.number}
          </a>
        ) : null}
        <ReorderButton o={o} />
      </div>
      <InvoiceNote o={o} />
      {o.credit_notes?.length ? (
        <div className="acct-actions acct-order-actions">
          {o.credit_notes.map((c) => (
            <a key={c.number} className="acct-btn acct-btn-link" href={`/account/invoices/${encodeURIComponent(c.number)}`} target="_blank" rel="noreferrer">
              Credit note {c.number}
            </a>
          ))}
        </div>
      ) : null}
      {o.canceled || o.invoice_expected === 'none' ? null : <BillingDetails o={o} />}
    </article>
  );
}

/** The invoice parts of an order: what the invoice block of either account mode needs. */
export type InvoiceParts = Pick<AccountOrder, 'number' | 'invoice' | 'credit_notes' | 'invoice_expected' | 'billing_request' | 'billing_details' | 'canceled'> &
  Partial<Pick<AccountOrder, 'no_invoice_reason'>>;

/** What a credit note is for, after its number: a refund, or a correction of the invoice. */
const CREDIT_REASON: Record<string, string> = {refund: ' (refund)', correction: ' (correction)'};

/**
 * The invoice block of an order in Shopify-account mode (the orders come from Shopify, the invoices from the app):
 * the invoice and credit note links, when the invoice comes, and the company details form.
 */
export function OrderInvoiceBlock({o, late = false}: {o: InvoiceParts; late?: boolean}) {
  const docs = [
    ...(o.invoice ? [{label: `Invoice ${o.invoice.number}`, href: invoiceHref(o.invoice, o.number), key: o.invoice.number}] : []),
    ...(o.credit_notes ?? []).map((c) => ({label: `Credit note ${c.number}${CREDIT_REASON[c.reason ?? ''] ?? ''}`, href: invoiceHref(c, o.number), key: c.number})),
  ];
  return (
    <div className="acct-invoice-block">
      {docs.length ? (
        <div className="acct-actions acct-order-actions">
          {docs.map((d) => (
            <a key={d.key} className="acct-btn acct-btn-link" href={d.href} target="_blank" rel="noreferrer">{d.label}</a>
          ))}
        </div>
      ) : null}
      <InvoiceNote o={o} late={late} />
      {o.canceled || o.invoice_expected === 'none' ? null : <BillingDetails o={o} />}
    </div>
  );
}

/** A text with "Ask us through support" in it, that phrase as the link to the support form. */
function SupportText({text}: {text: string}) {
  const at = text.indexOf(ASK_SUPPORT);
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <Link to="/support?topic=order">{ASK_SUPPORT}</Link>
      {text.slice(at + ASK_SUPPORT.length)}
    </>
  );
}

/** One line on when the invoice comes, while the order has none. `late`: paid days ago and still none. */
function InvoiceNote({o, late = false}: {o: InvoiceParts; late?: boolean}) {
  const text = invoiceNote(o, late);
  return text ? (
    <p className="co-dim acct-invoice-note">
      <SupportText text={text} />
    </p>
  ) : null;
}

/** The company, VAT number and billing address for this order's invoice: before the invoice they go on it, after it a change the shop checks. */
function BillingDetails({o}: {o: InvoiceParts}) {
  const [open, setOpen] = useState(false);
  // The form runs in the page's script: before it runs (or with JavaScript off) the button would do nothing.
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const f = useFetcher<{problem: string | null; field?: string; status?: 'saved' | 'requested'}>();
  const busy = f.state !== 'idle';
  const done = f.state === 'idle' && f.data && f.data.problem === null;
  const [address, setAddress] = useState(!!o.billing_details?.address?.address1);
  const [clear, setClear] = useState(false);
  useEffect(() => {
    if (done) setOpen(false);
  }, [done]);
  const given = o.billing_details;
  const ga = given?.address ?? null;
  const r = o.billing_request;
  // Whether the form that was just sent removed the company details (its own words after the save).
  const [cleared, setCleared] = useState(false);
  const sent = done ? billingSentText(f.data?.status, o, cleared) : null;
  return (
    <div className="acct-billing">
      {givenLines(o).map((line) => <p key={line} className="co-quiet">{line}</p>)}
      {r ? (
        <p className={r.status === 'rejected' ? 'app-shop-problem' : 'co-quiet'} role="status">
          <SupportText text={billingRequestText(o) ?? ''} />
        </p>
      ) : null}
      {sent ? <p className="co-quiet" role="status">{sent}</p> : null}
      {open ? (
        <f.Form method="post" action="/account/billing" className="acct-form" onSubmit={() => setCleared(clear)}>
          <input type="hidden" name="number" value={o.number} />
          <p className="co-quiet">
            {r?.status === 'requested'
              ? 'These details replace the change you sent. We check them, then the corrected invoice appears here.'
              : o.invoice
                ? 'We check your change, then the corrected invoice appears here.'
                : 'We will put these on your invoice.'}
          </p>
          {f.data?.problem ? <p role="alert" className="app-shop-problem">{f.data.problem}</p> : null}
          <label className="co-field"><span>Company<em> (optional)</em></span><input name="company" maxLength={120} autoComplete="organization" defaultValue={given?.company ?? ''} disabled={clear} /></label>
          <label className="co-field">
            <span>VAT number<em> (optional)</em></span>
            <input name="vat_number" maxLength={20} autoComplete="off" placeholder="BE0123456789" defaultValue={given?.vat_number ?? ''} disabled={clear}
              aria-invalid={f.data?.field === 'vat_number' ? true : undefined} />
          </label>
          {o.invoice || (given && (given.company || given.vat_number)) ? (
            <label className="acct-check"><input type="checkbox" name="clear" value="1" checked={clear} onChange={(e) => setClear(e.target.checked)} /> <span>Remove the company details</span></label>
          ) : null}
          <label className="acct-check"><input type="checkbox" checked={address} onChange={(e) => setAddress(e.target.checked)} /> <span>Different billing address</span></label>
          {address ? (
            <>
              <label className="co-field"><span>Name</span><input name="name" autoComplete="name" defaultValue={ga?.name ?? ''} /></label>
              <label className="co-field"><span>Address</span><input name="address1" required autoComplete="address-line1" defaultValue={ga?.address1 ?? ''} /></label>
              <label className="co-field"><span>Apartment, suite, etc.<em> (optional)</em></span><input name="address2" autoComplete="address-line2" defaultValue={ga?.address2 ?? ''} /></label>
              <div className="co-row">
                <label className="co-field"><span>Postal code</span><input name="zip" required autoComplete="postal-code" defaultValue={ga?.zip ?? ''} /></label>
                <label className="co-field"><span>City</span><input name="city" required autoComplete="address-level2" defaultValue={ga?.city ?? ''} /></label>
              </div>
              <label className="co-field"><span>Country, as two letters (BE for Belgium)</span><input name="country" required maxLength={2} placeholder="BE" autoComplete="country" defaultValue={ga?.country ?? ''} /></label>
            </>
          ) : null}
          <div className="acct-actions">
            <button type="submit" className="acct-btn is-primary" disabled={busy}>{busy ? 'Checking...' : o.invoice ? 'Send request' : 'Save'}</button>
            <button type="button" className="acct-btn" onClick={() => setOpen(false)}>Cancel</button>
          </div>
        </f.Form>
      ) : ready ? (
        <button type="button" className="acct-link-btn" onClick={() => setOpen(true)}>
          {r?.status === 'requested' ? 'Change my request' : 'Company details for the invoice'}
        </button>
      ) : (
        <noscript>
          <p className="co-dim">
            Company details for the invoice need JavaScript. Turn it on, or <Link to="/support?topic=order">ask us through support</Link>.
          </p>
        </noscript>
      )}
    </div>
  );
}

/** Reorder fills the cart with the lines of this order that can still be bought, then opens the cart. */
function ReorderButton({o}: {o: AccountOrder}) {
  const open = o.reorder.lines.filter((l) => l.available).length;
  const gone = o.reorder.lines.length - open;
  return (
    <Form method="post" action="/account/reorder" className="acct-reorder">
      <input type="hidden" name="number" value={o.number} />
      <button type="submit" className="acct-btn is-primary" disabled={!open}>Reorder</button>
      {gone ? <span className="co-dim">{open ? `${gone} of ${o.reorder.lines.length} items are no longer available and are left out.` : 'These items are no longer available.'}</span> : null}
    </Form>
  );
}

/** The Orders section of My account: every order of the address and of the addresses it replaced. */
export function OrdersSection({account}: {account: Account}) {
  return account.orders.length ? (
    <div className="acct-list">{account.orders.map((o) => <OrderCard key={o.number} o={o} />)}</div>
  ) : (
    <p className="app-shop-note">No orders yet with this email address. <Link to="/products">Browse the products</Link>.</p>
  );
}

function AddressField({a, label, name, optional, ...rest}: {a?: AccountAddress; label: string; name: string; optional?: boolean} & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="co-field"><span>{label}{optional ? <em> (optional)</em> : null}</span><input name={name} required={!optional} defaultValue={String(a?.[name as keyof AccountAddress] ?? '')} {...rest} /></label>
  );
}

function AddressForm({a, countries, onDone}: {a?: AccountAddress; countries: string[]; onDone?: () => void}) {
  const f = useFetcher<{problem: string | null}>();
  const busy = f.state !== 'idle';
  useEffect(() => {
    if (f.state === 'idle' && f.data && f.data.problem === null) onDone?.();
  }, [f.state, f.data, onDone]);
  return (
    <f.Form method="post" action="/account/addresses" className="acct-form">
      <input type="hidden" name="id" value={a?.id ?? ''} />
      {f.data?.problem ? <p role="alert" className="app-shop-problem">{f.data.problem}</p> : null}
      <label className="co-field">
        <span>Country</span>
        <select name="country" defaultValue={a?.country ?? countries[0]} autoComplete="country">
          {countries.map((c) => <option key={c} value={c}>{countryName(c)}</option>)}
        </select>
      </label>
      <AddressField a={a} label="Full name" name="name" autoComplete="name" />
      <AddressField a={a} label="Address" name="line1" autoComplete="address-line1" />
      <AddressField a={a} label="Apartment, suite, etc." name="line2" autoComplete="address-line2" optional />
      <div className="co-row"><AddressField a={a} label="Postal code" name="postal_code" autoComplete="postal-code" /><AddressField a={a} label="City" name="city" autoComplete="address-level2" /></div>
      <AddressField a={a} label="Phone" name="phone" type="tel" autoComplete="tel" optional />
      <div className="acct-actions">
        <button type="submit" className="acct-btn is-primary" disabled={busy}>{busy ? 'Saving...' : 'Save address'}</button>
        {onDone ? <button type="button" className="acct-btn" onClick={onDone}>Cancel</button> : null}
      </div>
    </f.Form>
  );
}

function AddressCard({a, countries}: {a: AccountAddress; countries: string[]}) {
  const [editing, setEditing] = useState(false);
  const f = useFetcher();
  if (editing) return <div className="co-card"><h2>Edit address</h2><AddressForm a={a} countries={countries} onDone={() => setEditing(false)} /></div>;
  return (
    <article className="co-card">
      <Address a={a} />
      {a.phone ? <p className="co-quiet">{a.phone}</p> : null}
      <p className="co-quiet">{a.saved ? 'Saved address' : 'From an order'}</p>
      <div className="acct-actions">
        <button type="button" className="acct-btn" onClick={() => setEditing(true)}>Edit</button>
        <f.Form method="post" action="/account/addresses">
          <input type="hidden" name="intent" value="remove" />
          <input type="hidden" name="id" value={a.id} />
          <button type="submit" className="acct-btn" disabled={f.state !== 'idle'}>Remove</button>
        </f.Form>
      </div>
    </article>
  );
}

/** The Addresses section of My account: saved addresses and the ones of past orders, add, edit, remove. */
export function AddressesSection({account, countries}: {account: Account; countries: string[]}) {
  const [adding, setAdding] = useState(false);
  return (
    <>
      <div className="acct-list">
        {account.addresses.map((a) => <AddressCard key={a.id} a={a} countries={countries} />)}
        {!account.addresses.length && !adding ? <p className="app-shop-note">No addresses yet. They appear here after your first order, or add one now.</p> : null}
        {adding ? <div className="co-card"><h2>New address</h2><AddressForm countries={countries} onDone={() => setAdding(false)} /></div>
          : <div><button type="button" className="acct-btn is-primary" onClick={() => setAdding(true)}>Add an address</button></div>}
      </div>
    </>
  );
}

/** Six digits: numeric keypad, the mail app's code suggestion, paste of "123 456", and the form goes as soon as the sixth digit is in. */
function CodeInput() {
  const ref = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState('');
  const take = (raw: string) => setValue(raw.replace(/\D/g, '').slice(0, 6));
  useEffect(() => ref.current?.focus(), []);
  // Once the sixth digit is drawn the field carries all six, so the form can go.
  useEffect(() => {
    if (value.length === 6) ref.current?.form?.requestSubmit();
  }, [value]);
  return (
    <input
      ref={ref}
      name="code"
      value={value}
      onChange={(e) => take(e.target.value)}
      onPaste={(e) => {
        e.preventDefault();
        take(e.clipboardData.getData('text'));
      }}
      className="acct-code"
      inputMode="numeric"
      autoComplete="one-time-code"
      pattern="[0-9]{6}"
      maxLength={12}
      aria-label="6-digit code"
      placeholder="000000"
      required
    />
  );
}

/** Sign in, no account to make: the email, then the six digits of the mail (or its link). Same flow behind the header icon. */
export function SignInForm({returnTo, sent, email, problem, intro}: {returnTo: string; sent: boolean; email: string; problem: string | null; intro?: string}) {
  const busy = useNavigation().state !== 'idle';
  return (
    <div className="page-shell app-shop acct">
      <h1 className="app-shop-title">{sent ? 'Check your mail' : 'See your orders'}</h1>
      {sent ? (
        <section className="co-card acct-form" role="status">
          <p className="co-quiet">We sent a 6-digit code and a link to <strong>{email}</strong>. The code works for 10 minutes, the link for 15. Enter the code here, or open the link.</p>
          <Form method="post" className="acct-form">
            <input type="hidden" name="intent" value="code" />
            <input type="hidden" name="return_to" value={returnTo} />
            <input type="hidden" name="email" value={email} />
            {problem ? <p role="alert" className="app-shop-problem">{problem}</p> : null}
            <div className="co-field"><span>Code</span><CodeInput /></div>
            <button type="submit" className="co-pay" disabled={busy}>{busy ? 'Checking...' : 'Continue'}</button>
          </Form>
          <div className="acct-actions">
            <Form method="post">
              <input type="hidden" name="return_to" value={returnTo} />
              <input type="hidden" name="email" value={email} />
              <button type="submit" className="acct-btn" disabled={busy}>Send a new code</button>
            </Form>
            <Link to={`/account/login?return_to=${encodeURIComponent(returnTo)}`} className="acct-btn acct-btn-link">Use another email</Link>
          </div>
        </section>
      ) : (
        <Form method="post" className="co-card acct-form">
          <p className="co-quiet">{intro ?? 'Enter the email you ordered with. We mail you a code to see your orders, tracking and invoices. No password, nothing to set up.'}</p>
          {problem ? <p role="alert" className="app-shop-problem">{problem}</p> : null}
          <input type="hidden" name="return_to" value={returnTo} />
          <label className="co-field"><span>Email</span><input name="email" type="email" required autoComplete="email" inputMode="email" defaultValue={email} /></label>
          <button type="submit" className="co-pay" disabled={busy}>{busy ? 'Sending...' : 'Email me a code'}</button>
        </Form>
      )}
      <p className="co-quiet"><Link to="/shop/cart">Back to checkout</Link></p>
    </div>
  );
}
