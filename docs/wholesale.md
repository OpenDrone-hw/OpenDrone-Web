# Wholesale runbook

How a retailer goes from application to a paid order. Staff only; the page copy is `content/copy/wholesale.json`. Shopify writes (customer, tax exemption) and every mail are the founder's go.

```mermaid
flowchart LR
  A["Application on /wholesale<br/>mail to the company inbox<br/>with a signed link"] --> R["/wholesale/approve<br/>dry run, writes nothing"]
  R --> B{"Approve?<br/>founder"}
  B -->|no| X["Reply by mail"]
  B -->|yes| D["Approve button: Worker writes<br/>customer, tags, exemption,<br/>metafields, reads back"]
  D --> E["Welcome mail to the retailer<br/>bcc the company inbox"]
  E --> F["Checkout:<br/>sign in, pay"]
  F --> G["Hold pass: tags,<br/>hold or not"]
  G --> H["Ship: label, or release<br/>and courier for an export"]
  F --> I["Invoice: issued by<br/>the company app"]
```

## The rule

A retailer pays the price the shop shows for its country. There are no personal price codes.

| Retailer | Price |
|---|---|
| Belgium, other EU | the list price in EUR |
| United States | the US price in USD, duties included |
| Every other country | the International price, without EU VAT |

A reverse-charge retailer (EU, outside Belgium, VIES valid) sees no VAT line, but Shopify keeps a tax-inclusive price unchanged for a tax-exempt customer: the customer "will still be charged the full listed product price" ([Shopify help, Tax overrides and exemptions](https://help.shopify.com/en/manual/taxes/tax-overrides)).

**Still in the code.** Approve, `scripts/wholesale-onboard.py` and the hourly sync (`app/lib/wholesale-sync.ts`) still write customer-limited discount codes named `WS...` in Shopify. No page and no mail names them. The approve page lists them under "Slot".

## Onboard one retailer

1. The application mail (`applicationMail` in `app/lib/trade.ts`) names each SKU and its quantity and carries a "Review and approve" link: the application (email, country, VAT number, company, contact) signed with HMAC-SHA256 under `WHOLESALE_APPROVE_SECRET`, valid 30 days (`app/lib/wholesale-approve-token.ts`). Check the shop, contact and country.
2. Open the link. `/wholesale/approve` runs the dry run of `wholesale-onboard.py` and writes nothing (mail scanners open links): VIES answer, exemption and why, customer found or to create, tags, note, metafields and the welcome mail it will send. An unsigned or altered link answers 403, an expired one 410.
3. After the founder's go, press Approve. The Worker (`app/lib/wholesale-approve.ts`) re-plans and refuses without writing when VIES is unreachable, when the customer has the reverse charge exemption and this run does not confirm it, or when a check on the `WS...` codes fails (the page names it). Otherwise it writes what the script writes (customer by email, tags `wholesale`, `country-xx` and `reverse-charge` when exempt, the exemption, the VIES note line), plus the customer metafields `wholesale.vat_number` and `wholesale.company` (single line text, for the invoicing app), then reads everything back. Approving twice is safe.
4. With a clean read back it mails the retailer through Resend, reply-to and bcc the company inbox, in English (`welcomeMail` in `app/lib/wholesale-approve.ts`, one text per VAT case below). The page shows "Approved" with what was read back. Without Resend, or on a mismatch, the page shows the text to send by hand.

Approve writes only while `WHOLESALE_APPROVE_WRITE_ENABLED` is `"1"` (`wrangler.production.toml`), never on staging; otherwise the button only shows the plan. It needs the Worker secret `WHOLESALE_APPROVE_SECRET` (32 random bytes), `TRADE_MAIL_ENABLED` and `RESEND_API_KEY` for the mail, and an Admin token with `read_customers`, `write_customers`, `read_discounts`, `write_discounts` and `read_markets`.

### By hand (fallback)

The application mail also carries the command for this applicant. Dry run, nothing is written:

```bash
python3 scripts/wholesale-onboard.py --email buyer@example.eu --country ES --vat ESY1234567X --company "Example SL"
```

After the founder's go, the same command with `--apply`: same checks, same writes and read back as Approve. `--slug` is the way out when Approve refuses a name that belongs to another customer. Then mail the retailer the welcome text (the review page shows it). Needs `SHOPIFY_STORE_DOMAIN`, `SHOPIFY_ADMIN_API_TOKEN` (`read/write_customers`, `read/write_discounts`, `read_markets`) in `.env`. Never print the token.

## Automation

| What | Where | Writes |
|---|---|---|
| Application to retailer | Worker, `/wholesale/approve` from the signed link in the application mail (Onboard one retailer); the welcome mail goes out after a clean read back | only on Approve and while `WHOLESALE_APPROVE_WRITE_ENABLED` is `"1"`, never on staging |
| The `WS...` codes (The rule, "Still in the code") | Worker, after a price step and once an hour (`app/lib/wholesale-sync.ts`) | only while `WHOLESALE_SYNC_WRITE_ENABLED` is `"1"`, never on staging |

## Login and checkout

The opendrone.be session is not passed to checkout: the cart is created without buyer identity and the sign-in keeps no Shopify token (`app/lib/accounts/shopify-idp.ts`, data minimisation, kept on purpose). So:

1. The retailer adds to cart like any buyer. Buy now (in-stock boards) is for the EU; elsewhere an order ships with its batch.
2. At Shopify checkout the retailer signs in with the approved email (Shopify mails a code). Shopify's help says exempt customers "need to check out using the same email address as the one listed on their customer account".
3. Pay at checkout.

Shop Pay can sign the buyer in automatically with another Shop account (a personal address): checkout then charges VAT as for a consumer. The retailer signs out of Shop Pay there and signs in with the approved address.

## Ship a retailer order

The hold pass (`planPreorderHolds` in `app/lib/preorder-fulfilment.ts`, run by the Worker on every paid order) tags each order and decides whether it is held. What to do next depends on its tags:

| Order | Hold pass | To ship it |
|---|---|---|
| EU, in-stock boards only | `eu-stock` and `batch:<SKU>:1`, not held | label it in the bpost plugin like any order |
| Anything with a March item, any country | `preorder` and batch tags, held | `scripts/release-batch.mjs` when the batch lands (`docs/selling.md` "Fulfil a batch") |
| Outside the EU and the US, in-stock boards only (possible only with a `WS...` code) | `preorder` and `batch:<SKU>:1`, held | `node --experimental-strip-types scripts/release-batch.mjs --sku OPENFC-LITE-2020 --batch 1 --with OPENFC-LITE-3030:1 --with OPENESC-2020:1 --with OPENESC-3030:1` lists it under "ships now"; the same with `--apply` releases the hold. Ship it by courier with an export declaration (decision 2026-11-11: needed above EUR 1,000 as proof the sale is VAT-free); import charges are the retailer's |
| United Kingdom | also `uk-vat-review`, held | `release-batch.mjs` never releases it (it lists the order as waiting for `uk-vat-review`): keep the gross payment, currency and payment date for the accountant, then release the hold by hand in Shopify admin and ship as the row above |

Customs papers and the export declaration describe each product by its function (controller board, motor driver board), never as drone parts (workspace `AGENTS.md`). An export line reads at checkout and on the order "Shipping: In stock in Belgium, wholesale order, ships by courier, import charges on delivery"; its hidden `_ship_promise`, `_ship_region` and `_batch` let the hold pass count it in batch 1.

## Shopify setup

| What | Where | Keep in step |
|---|---|---|
| Customer | tags `wholesale`, `country-xx`, `reverse-charge` when exempt; metafields `wholesale.company`, `wholesale.vat_number` (the invoice reads them) | written by Approve or `wholesale-onboard.py` |
| In-stock boards outside the EU | the General delivery profile, like every product (one shipping rate per parcel). The site sells Buy now only in the EU; a US order holding a Belgian-stock board is held and tagged `us-review` | keep one delivery profile: a second one charges a mixed cart a rate per profile |

## VAT per case

| Retailer | Tax exemption | What the buyer pays |
|---|---|---|
| Belgium | none | 21% Belgian VAT |
| Other EU, VIES valid | `EU_REVERSE_CHARGE_EXEMPTION_RULE`, tags `reverse-charge` and `country-xx` | no VAT line (see The rule); the buyer accounts for VAT locally |
| Other EU, VIES invalid, unreachable or no number | none | VAT as for a consumer, until the number is fixed and the script is rerun |
| Outside the EU (CH, AU, US, PH, ...) | none, no VIES check | checked per destination, see below |

The script sets the exemption only when VIES answers `isValid: true` and the country is not BE, so a typed VAT number alone gives nothing. The VIES answer is noted on the customer.

What the shop charges (read from the paid orders of the Shopify store, 29 Oct 2026): EU consumers pay the VAT of their own country (OSS), for example DE 19%, NL 21%, IT 22%, HU would be 27%; Belgium 21%. So an EU shop without an accepted VAT number pays its destination VAT, not Belgian VAT. Non-EU orders (CH, NO, GB, CA, ...) carry no tax line and pay the International price without EU VAT; US orders pay the USD price (list +25%, duties included). Import duties and local taxes are the buyer's. For a reverse-charge customer Shopify keeps the tax-inclusive price and drops the VAT line (draftOrderCalculate for a DE customer with the exemption: EUR 39.00, no tax line).

## Invoice

The company app issues one sales invoice for every paid order with an amount, for retailers and consumers, and one credit note for every refund on an invoiced order. Nobody types an invoice; an issued one never changes.

| Buyer | VAT on the invoice | Sent |
|---|---|---|
| Belgium | 21% | mail (PDF), and Peppol for a Belgian VAT number |
| Other EU, VIES valid | 0%, reverse charge text, both VAT numbers | mail (PDF) |
| Other EU, consumer or no valid VAT number | the VAT the order carried | mail (PDF) |
| Outside the EU | 0%, export text | mail (PDF) |

An order whose VAT does not fit one of these rows waits for a person in the app, for example an EU order without VAT and without a valid VAT number. The lines come from the order after discounts, so the invoice total equals what the buyer paid.

## Shipping rate names

The international zones name every weight-band rate "Preorder: ships by 31 Mar 2027, delivery by 30 Apr 2027", which is wrong for a batch-1 order. No code reads rate names (`app/lib/international-shipping.ts` reads price and weight; `release-batch.mjs`, the promise-mismatch logic and the company app use only prices and line properties), so renaming them to "Standard shipping (bpost)" is safe before, after or together with the batch-1 regions change; the date promise stays on the line properties and the order. `python3 scripts/shipping-rename.py` lists the 378 renames (dry run), `--apply` renames zone by zone and reads every rate back (name changed, price and weight conditions identical). Run it once, on the founder's go.

## Test order (before the first announcement)

One real order from a test retailer account (a founder-controlled email, tagged `wholesale`, with the exemption), then refunded:

1. Put one FC and one motor in the cart, sign in at checkout.
2. Check: no VAT line for an EU number, a guest checkout gets no exemption.
3. Refund and cancel in Shopify; check the unit leaves the batch count.

## What counts against batch caps

Every paid wholesale unit is a paid customer unit: it fills its batch and moves the price step like any other order (`app/lib/shopify-orders.ts`: paid, not cancelled, not test, `currentQuantity`). Allocation follows the shipping country (`content/preorders.json`: `paidRegions` for the paid batch, a batch's `regions` for the others; docs/selling.md "International preorders").

## Refund or cancellation

Refund or cancel in Shopify as usual: the unit leaves the batch count and the price step automatically. The exemption stays on the customer. A retailer who leaves: remove the exemption and the `wholesale` tag in Shopify admin.

## Mail text for a retailer

The welcome mail is `welcomeMail` in `app/lib/wholesale-approve.ts`, plain text, in English for every retailer: how to order (cart, sign in at checkout with the approved email, sign out of Shop Pay when it signs in another address); what ships when and that one order ships as one parcel; the VAT of the retailer's case (VAT per case); the company name at checkout; an invoice in the company's name by email after every order (Belgian companies through Peppol), and for the UK a request for the VAT and EORI number; prices and batches on each product page. `app/lib/wholesale-approve.test.ts` checks each case. The review page shows the exact text for one retailer.
