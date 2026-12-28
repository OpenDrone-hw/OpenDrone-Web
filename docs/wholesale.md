# Wholesale

How shops order. Staff only; the page copy is `content/copy/wholesale.json`. Shops order in the shop at its prices, like every buyer: the quantity steps are automatic discounts in Shopify. There is no account, approval or personal code. The form on `/wholesale` is for the two orders the shop cannot take itself; it mails the company inbox (`app/lib/trade.ts`).

| Shop | How it orders | What it pays | By hand |
|---|---|---|---|
| Belgium | in the shop | the list price, VAT inside | nothing |
| Other EU country | in the shop | the list price. A VAT number at checkout takes off the VAT line, not the price | nothing |
| Other EU country, without VAT | with the form | the International price, no VAT; the shop accounts for VAT locally | draft order |
| Outside the EU, pre-order | in the shop | the International price, without EU VAT; duties and import VAT on delivery. US: the US price in USD, duties included | nothing |
| Outside the EU, boards in stock | with the form. Not to the US | the International price; duties and import VAT on delivery | draft order |

Shopify keeps a tax-inclusive price unchanged for a tax-exempt customer: the customer "will still be charged the full listed product price" ([Shopify help, Tax overrides and exemptions](https://help.shopify.com/en/manual/taxes/tax-overrides)). That is why an EU company that wants to buy without VAT gets a draft order.

## Draft order

1. EU shop: check the VAT number in [VIES](https://ec.europa.eu/taxation_customs/vies/). Not valid, or delivery in Belgium: the shop orders in the shop, with VAT.
2. Shopify admin, Orders, Drafts, Create order. A board in stock is its `Buy now` variant, a board from the next batch its `Pre-order` variant. Boards in stock and products from a batch each get their own draft: one order ships as one parcel, when its last item is there. Add the customer with company name and address.
3. Turn the automatic discounts on. EU shop: turn "Charge taxes" off and give each product a custom price, the one the shop shows with Ship to Switzerland. Taxes off alone leaves the full price. Outside the EU the draft takes the right price from the delivery address.
4. Add shipping: the rate of the country, or the courier's price.
5. Tag the order `wholesale`: `scripts/preorder-notify.mjs` then does not mail it when a product changes.
6. Compare the price per piece with the shop set to Ship to Switzerland, same quantities: it is the same. Then a person sends it, and the shop pays with the link in the mail. The mail and the payment page say nothing about reverse charge: write it in the message.
7. EU shop: the invoice waits in the company app until a person confirms the VAT number there.

## Ship a retailer order

The hold pass (`planPreorderHolds` in `app/lib/preorder-fulfilment.ts`, run by the Worker on every paid order) tags each order and decides whether it is held. What to do next depends on its tags:

| Order | Hold pass | To ship it |
|---|---|---|
| EU, in-stock boards only | `eu-stock` and `batch:<SKU>:1`, not held | label it in the bpost plugin like any order |
| Anything with a March item, any country | `preorder` and batch tags, held | `scripts/release-batch.mjs` when the batch lands (`docs/selling.md` "Fulfil a batch") |
| Outside the EU, draft order | `preorder`, `international-review` and batch tags, held | release the hold by hand in Shopify admin. Ship it as `handbook/ship-orders.md` in the workspace says; import charges are the retailer's |
| United Kingdom | also `uk-vat-review`, held | `release-batch.mjs` never releases it (it lists the order as waiting for `uk-vat-review`): keep the gross payment, currency and payment date for the accountant, then release the hold by hand in Shopify admin and ship as the row above |

Customs papers and the export declaration describe each product by its function (controller board, motor driver board), never as drone parts (workspace `AGENTS.md`).

## Invoice

The company app makes the sales invoice of a paid order with an amount, for retailers and consumers, and one credit note for every refund on an invoiced order. Nobody types an invoice; an issued one never changes. Sending by mail and through Peppol is not switched on: a person sends the PDF when a retailer asks for it.

| Buyer | VAT on the invoice | Invoice |
|---|---|---|
| Belgium | Belgian VAT | with a Belgian VAT number: none yet, it waits until Peppol is switched on. A company without one: it can wait for that number |
| Other EU, VIES valid | none, reverse charge text, both VAT numbers | when the order ships; PDF on request |
| Other EU, consumer or no valid VAT number | the VAT the order carried | after payment; PDF on request |
| Outside the EU | none, export text | when the order ships; PDF on request |

An order whose VAT does not fit one of these rows waits for a person in the app, for example an EU order without VAT and without a valid VAT number. The lines come from the order after discounts, so the invoice total equals what the buyer paid.

## What counts against batch caps

Every paid wholesale unit is a paid customer unit: it fills its batch and moves the price step like any other order (`app/lib/shopify-orders.ts`: paid, not cancelled, not test, `currentQuantity`). Allocation follows the shipping country (`content/preorders.json`: `paidRegions` for the paid batch, a batch's `regions` for the others; docs/selling.md "International preorders").

## Refund or cancellation

Refund or cancel in Shopify as usual: the unit leaves the batch count and the price step automatically.
