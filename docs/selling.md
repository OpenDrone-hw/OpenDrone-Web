# Selling

Open or close the shop, run a preorder campaign, fulfil a batch and mail buyers.

## Open or close the shop

Both gates must be open for checkout; closing either one closes it.

| Setting | Where | Open | Closed |
|---|---|---|---|
| `PUBLIC_COMING_SOON` | `wrangler.production.toml` `[vars]` | `"0"` | anything else: coming-soon pages, no prices |
| `SHOPIFY_CHECKOUT_WRITE_ENABLED` | `wrangler.production.toml` `[vars]` | `"1"` | anything else: cart POSTs refused, `/cart` redirects |
| `PUBLIC_US_SALES` | `wrangler.production.toml` `[vars]` | `"1"` and a number in `content/us-sales.json` `rate` | anything else: the US buys through shops and reads "Not shipping to the US yet." |
| `SHOPIFY_PREVIEW_POLICY_JSON` | Worker secret | `preorder` (campaign SKUs, `shipPromise: null`) or `in_stock` per SKU for sale | `sold_out` with `shipPromise: null` |
| `SHOPIFY_CHECKOUT_DOMAIN` | Worker secret | the host of Shopify's checkout links | not needed |
| `SHOPIFY_PRICE_TIER_WRITE_ENABLED` | Worker secret | `"1"` while a campaign steps prices | anything else |
| `SHOPIFY_WEBHOOK_SECRET` | Worker secret | the signing secret of the app that registered the `orders/paid` webhook to `/api/shopify/orders-paid` | not needed |

The gates change by a PR to `wrangler.production.toml` (a merge deploys it);
secrets change with `wrangler secret put <NAME> --config
wrangler.production.toml`. A JSON `status: development` in
`content/products/<handle>.json` locks one product without closing the shop.

An open shop also depends on Shopify settings this repository cannot check:

| Shopify setting | Holds when |
|---|---|
| Payments active, automatic capture | a test order is paid, captured and refunded |
| Admin API token scopes | `read_orders`, `read_all_orders`, `write_orders`, `write_products`, `write_merchant_managed_fulfillment_orders`, `read_shipping` |
| Markets and shipping profiles | delivery countries have active markets and accepted shipping rates |
| Local pickup on the "OpenDrone Leuven" location | free pickup at checkout (`PICKUP_COUNTRIES` in `app/lib/shipping-rates.ts`); a pickup order counts as region EU |
| Redirect theme published | the Shopify-hosted storefront forwards to opendrone.be |
| Online Store password page off | checkout opens for customers, not only staff |

After any change: `BASE=https://opendrone.be node scripts/smoke.mjs` and
`curl -H "Authorization: Bearer $CAMPAIGN_STATUS_TOKEN" https://opendrone.be/api/status/campaign`.

### US preorders

`PUBLIC_US_SALES="1"` plus the US flat rate (USD) in `content/us-sales.json`
open the US; with either missing the US stays on retailer enquiries. Open, a
US buyer sees USD prices (duties included, no sales tax), the batches that
serve the US, and the refund line of terms 7ter.5. Any SKU not in the
campaign sells to the US as a preorder of `usStock` in `content/preorders.json`.

The destination country is `resolveCountry` in `app/lib/shipping-rates.ts`:
a blocked IP country, a `?country=XX` link (stored in the `od_ship_country`
cookie, then redirected away), the cookie, `CF-IPCountry`, else unknown. The
root loader's `region` (`app/lib/region.ts`) is what components read.
Countries Shopify has no route for (`NO_SHOPIFY_ROUTE`, `npm run check:reach`)
read "Not shipping to <country> yet".

The hold pass tags an order `promise-mismatch` when it ships to another region
than a line's promise, and holds and tags `us-review` a US order with a line
no US-serving batch carries. `release-batch.mjs` never releases those: follow
them up by hand.

#### Prices outside the EU

| Market | Price | Held in Shopify as |
| --- | --- | --- |
| Belgium and the EU | the EUR list price, VAT inside | the product price |
| International (every non-EU country but the US; the UK until a UK VAT number exists) | list / 1.21, no EU VAT, nearest `.00`, `.50` or `.90` | one fixed EUR price per variant on the International price list; its `-17.3554%` adjustment prices only a variant without one |
| United States | the EUR list price + `priceUpliftPct` in USD, duties included, rounded up to whole dollars | the US price list's `PERCENTAGE_INCREASE` adjustment, plus fixed USD prices where set |
| United Kingdom (later, own GBP market) | base x `gbpPerEur` x (1 + `ukVatPct` / 100), with an ending | one fixed GBP price per variant |

The rule lives in `content/us-sales.json` (`priceUpliftPct`, `basePrice`). A
change to it is a pricing decision: the founder's go first. The storefront
shows US price steps in USD (`usdBand` in `app/lib/us-sales.ts`; "about US$X"
when the live rates cannot fix a whole dollar).

The Worker moves the fixed International and UK prices with every price step
(`syncFixedPrices` in `app/lib/non-eu-prices.js`; `lastRuns.priceSync` of
`/api/status/campaign`). By hand:

1. `npm run us:prices`: dry run, lists every difference (`-- --check` exits 1 on one).
2. `npm run us:prices -- --apply` writes and reads back. It refuses the
   International and UK lists while a market other than Belgium is not
   `INCLUDES_TAXES_IN_PRICE`. Reads `SHOPIFY_STORE_DOMAIN`,
   `SHOPIFY_ADMIN_API_TOKEN` (`read_products`, `write_products`,
   `read_markets`) and `SHOPIFY_ADMIN_API_VERSION` from `.env`.
3. Merge any file change, then run the smoke test.

The US also needs a US shipping zone at the `us-sales.json` rate, and HS codes
and country of origin on every variant.

### International preorders

Other destinations use allocation region `INT`; GB, CH and NO use `NEAR`
(`IMPORT_COUNTRY_CODES`). Paid stock in Belgium serves the regions in
`paidRegions` (`content/preorders.json`); other buyers take the next batch
that serves them. A line that recorded batch 1 earlier keeps it
(`grandfatheredPaidLine`). Before checkout the cart shows "from X, confirmed
at checkout" from the destination's Shopify zone
(`app/lib/international-shipping.ts`), or "Shipping calculated at checkout"
when that figure could differ. Import charges outside the EU and US are the
buyer's. An address changed at checkout is checked again on the paid order;
mismatches stay held with `international-review` or `promise-mismatch`.

## Run a preorder campaign

| Source | Owns |
|---|---|
| `content/preorders.json` | campaign dates, price steps, regions and per-SKU batches; its `$comment` explains every field |
| `content/products/<handle>.json` | `status` (`idea` or `development`: no cart button), `name`, `lineName` and `skus` |
| `content/registrations.json` | producer numbers and `saleApproved` per EU destination |
| `content/us-sales.json` | US shipping rate (`null` keeps the US closed), `priceUpliftPct`, `basePrice` |
| Shopify | compare-at (retail) price, current price, catalog identity, orders, payments |
| `SHOPIFY_PREVIEW_POLICY_JSON` | overrides per SKU (`docs/architecture.md`, Catalog) |
| `app/content/legal/{en,nl,fr}/` | customer terms (7bis) |

1. Edit `content/preorders.json` (by hand or the studio Data tab): `countFrom`,
   the batches (`units`, `paid`, `ships`, `reserved`), `endsOn`, `shipsBy`,
   `pendingShips` (left out when `confirmed`) and `priceTiers`.
2. In Shopify, set each campaign SKU's compare-at price to retail and its
   price to the first step. A SKU priced under its step stays closed.
3. Add the SKU to `skus` in its product file and set
   `SHOPIFY_PRICE_TIER_WRITE_ENABLED=1`.
4. Open the shop and check `/api/status/campaign`: every campaign SKU `open`,
   `allOpen: true`, no pending price step.

`app/lib/sales-model.ts` checks these files into one model; a bad entry stops
`npm test`, the build and the dev server with the file and field named. Copy
uses its facts as `{{stock_from}}`, `{{preorder_ships_by}}` and similar, so no
copy file types a date, place or product line. `app/lib/sales-model.test.ts`
shows the everyday changes as file edits. `app/lib/preorder-campaign.test.ts`
fails when copy or legal text drifts from the dates in `preorders.json`.

`afterEndsOn` decides what a confirmed campaign does after `endsOn`:

| `afterEndsOn` | From the day after `endsOn` |
|---|---|
| `closed` | ordering stops (run `scripts/close-preorder-run.mjs --apply` so Shopify stops too) |
| `retail` (default) | ordering stays open at the retail price |
| `earlyBird` | ordering stays open and the price steps keep running |

Going back to `earlyBird` after the writer set retail needs the compare-at
prices set again in Shopify first.

`soldUnder` keeps what earlier orders were promised, so an order keeps its
delivery date. Its last `before` is the end of the publication day of the
current terms (Brussels); a test holds it to the version line of
`app/content/legal/en/algemene-voorwaarden.md`: set both on the publish day.

A reached funding target: place the supplier order, then set that batch's
`ships`. For an accessory with `stock`, set it from the on-hand count in
InvenTree at the time of the change. A producer number alone does not open a
destination; `saleApproved` does, after its evidence is reviewed.

**Close the run at `endsOn`** (only when `afterEndsOn` is `closed` or the
campaign is not `confirmed`). Shopify keeps selling through old checkout links
after the storefront stops. After the end of `endsOn` (Europe/Brussels):

1. `node --experimental-strip-types scripts/close-preorder-run.mjs` lists the
   SKUs to stop and any variant DENY cannot stop.
2. Run it again with `--apply`: it sets those variants' inventory policy to DENY.

## Buy now or pre-order

`BATCH_CHOICE` (`"1"` in `wrangler.production.toml`, `"0"` in `wrangler.toml`)
together with `choiceFrom` in `content/preorders.json` sells each of the four
boards (OpenFC Lite and OpenESC, 20x20 and 30x30) two ways;
`app/lib/batch-choice.test.ts` fails if one is set without the other.

| Offer | Shopify variant | Price | Ships | Where | Limit |
| --- | --- | --- | --- | --- | --- |
| Buy now | `<Model> / Buy now` | retail | within a week from Belgium | EU; retailers with an applied code everywhere except the US | units left in batch 1 (`paidLeft`) |
| Pre-order | `<Model> / Pre-order` | the pre-order price | with the March batch | every region | none |

Both variants carry the board's one SKU under a Shopify option `Batch`
(`mapShopifyCatalog`, `applyCampaign`). Every product is in the one General
delivery profile, so the site, not Shopify, refuses a Buy now board for the
US: a paid US order holding one is held and tagged `us-review`.

The cart rule (`settleOffers` in `app/lib/shopify-cart-action.ts`): a cart of
stock items only holds its boards as Buy now; once anything in it waits for
the March batch, its boards move to Pre-order and the order ships together.
From `choiceFrom` on, a `Pre-order` line makes its whole order a March order
(`preorderChoiceLine`). The price-step writer skips `Buy now` variants.

## Fulfil a batch

Paid preorder orders stay on hold until their batch is released. The bpost
plugin tries a label when an order is created, before the hold applies; a
failure is mailed from `notify@bpost.be` to the store owner. When a batch
arrives:

1. `node --experimental-strip-types scripts/release-batch.mjs --sku <SKU> --batch <N>`
   lists the held orders that ship now and those still waiting (another
   batch in the same order, or another hold). Add `--with <SKU>:<N>` for any
   other batch also in stock or settled.
2. Run it again with `--apply`: it releases each hold and moves "Fulfill by"
   to the batch's promise. A failed order is listed and stays held; rerun.
3. In the bpost plugin, import the released orders and print the labels.
4. Pickup orders get no label: mark them ready in Shopify admin. A shipping
   order the buyer asked to collect carries `pickup-leuven` and stays held:
   refund its shipping line, hand it over, then release and mark it fulfilled
   without notifying the buyer.

An order with an item that missed its ship-by date is released once that item
is refunded in Shopify admin.

## Tell buyers

Terms 7bis.3 and 7bis.3bis promise an email when a ship date moves and when an
item has not shipped by its ship-by date. `scripts/preorder-notify.mjs` writes
them per order in the buyer's language:

| Case | Command (`node --experimental-strip-types scripts/preorder-notify.mjs ...`) |
|---|---|
| Ship date moved | `--kind moved --sku <SKU> --batch <N> --new-date "<date>" --new-date-nl "<datum>" --new-date-fr "<date>"` |
| Not shipped by `shipsBy` (refund or wait, 30-day reply deadline) | `--kind missed --sku <SKU> --batch <N> --new-date "<new ship date>"` |
| Product discontinued (refund or switch, 30-day deadline; wholesale orders listed, not mailed) | `--kind cancelled --sku <SKU> --switch-to <SKU>` |

Without `--send` it prints and sends nothing. `--send` mails through Resend
and tags each order `notified-<kind>:<SKU>:<N>` (reruns skip them; `--again`
resends). Record an answer with `--record "#<order>" --sku <SKU> --choice
refund|wait|switch --apply`. Refunds and switches are made in Shopify admin.

## Preview emails

| Command | Does |
|---|---|
| `npm run emails:preview` | serves the gallery on `http://localhost:4321` (`-- --port N`), live reload |
| `npm run emails:build` | writes the gallery as one HTML file, images inlined |

| Emails | Source | Scenario data |
|---|---|---|
| Shopify notifications | `scripts/shopify-templates/`, on the shell `app/lib/email-shell.ts` | `scripts/emails/fixtures/*.json` over `_base.json` |
| Newsletter welcome, withdrawal, shop notice, support reply notice | `app/lib/` builders | `scripts/emails/catalog.mjs` |
| Preorder buyer update, launch broadcast (also renders `scripts/emails/shopify-email-launch.md`) | `scripts/preorder-notify.mjs`, `scripts/launch-blast.mjs` | `scripts/emails/catalog.mjs` |

Nothing is sent. A red banner on a card lists unknown Liquid variables,
`undefined`/`null` in a mail, or a mobile overflow; `npm test`
(`app/lib/shopify-templates.test.ts`) fails on the same, or when `out/` is
behind its sources. Notifications without a body keep Shopify's default.

### Paste into Shopify admin

Shopify has no API for notification templates. `npm run emails:paste` drives
Shopify admin through a Chrome with remote debugging; it never logs in, types
credentials, toggles a notification or sends mail.

1. `npm run emails:chrome` opens Chrome (profile `~/.incutec/chrome-shopify`,
   port 9222). Log into Shopify there once.
2. `npm run emails:paste`: dry run, per template the live and repo hash and the action.
3. `npm run emails:paste -- --apply` replaces body and subject, saves and
   verifies the hash (`--continue`, `--only key,key`).

End to end: edit a body in `scripts/shopify-templates/bodies/`, `npm run
gen:shopify-templates`, `npm test`, merge, then steps 1 to 3. Store handle:
`SHOPIFY_ADMIN_STORE_HANDLE`. Exit codes: 2 no Chrome on 9222, 3 login page.
`npm run emails:hash` prints the repo's sha256 to compare by hand.
