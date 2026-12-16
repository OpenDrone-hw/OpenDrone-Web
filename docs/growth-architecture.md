# Growth architecture (analytics, attribution, mail)

The growth stack as implemented. Verify against the source and tests; this
document is not a task tracker.

## Data spine

```
utm_* on inbound links we control
  -> Plausible (cookieless aggregate; no consent banner needed)
  -> first-touch UTM in sessionStorage (session-scoped, not persistent)
  -> Plausible props on every funnel event, including the Checkout Click
     fired as the visitor leaves for the shop
  -> every add to cart, Buy now and Checkout, unless the cart already
     has a first touch: cart attributes `_ref`,
     `_utm_source`, `_utm_medium`, `_utm_campaign`, `_utm_content` (the
     video id, case kept), `_referrer` (host of an external referrer),
     `_landing`
  -> Shopify order note attributes (same keys)
  -> Shopify custom pixel on checkout_completed: Plausible `Purchase` with revenue
  -> scripts/attribution-report.mjs: paid orders by ref and utm_source
newsletter signup -> Shopify (single opt-in, consent recorded there)
```

Shopify holds every order and customer record, including its attribution;
this repository keeps no subscriber or order data.

## Modules and routes

- `app/lib/growth/plausible.ts`: the site script (`pa-<id>.js`, loaded
  by `app/root.tsx` on opendrone.be only, after the inline queue stub),
  `initPlausible` (called after `captureAttribution` on hydration; sets the
  session's `source` and `ref` as custom properties on every event,
  pageviews included), `trackEvent` and `plausibleRevenue` (amount rounded
  to cents; a missing or zero amount is dropped, never sent as 0).
- `app/lib/growth/attribution.ts`: first-touch capture in `sessionStorage`;
  `ref=<slug>` is kept as `ref` and is the `source` fallback when no
  `utm_source` is given. The record goes out as `attr_*` fields with every
  add (`postCart`, `app/lib/cart-client.ts`) and with the Buy now and
  Checkout forms (`sendAttributionWith`, a `formdata` listener). The cart
  action validates them (`cartAttributesFromForm`) and adds them to the cart
  attributes when the cart has no first touch yet, best effort: a failed
  write never fails the add or the checkout, and the buyer waits at most 1.5 s
  for it. A
  landing path is cut before its first unusual character, so a captured
  visit always leaves `_landing`.
- `app/lib/growth/checkout-beacon.ts`: `trackCheckoutClick`, one helper so
  every checkout entry point fires the same event shape.
- `app/lib/growth/shopify-newsletter.ts`: the footer signup
  (`app/components/NewsletterSignup.tsx`, action in
  `app/routes/newsletter._index.tsx`) records email marketing consent on the
  Shopify customer through the Admin API; Shopify owns consent and
  unsubscribing. An existing opt-out is preserved, never resubscribed.
- `app/lib/growth/welcome-email.ts`: the welcome mail for an address that
  joined on this call, sent through Resend.
- `app/lib/growth/plausible-server.ts`: server-side `Purchase` event, sent
  by `app/routes/api.shopify.orders-paid.tsx` while
  `PLAUSIBLE_PURCHASE_EVENTS_ENABLED=1`. It forwards the buyer's browser
  IP and User-Agent from the order (Plausible drops events from server
  addresses), skips test orders, and dedupes per order through the Cache
  API, best effort per Cloudflare location.
- `scripts/attribution-report.mjs`: read-only report of paid orders since a
  date, by `_ref` and `_utm_source`; the count of record for sales per
  creator.
- `scripts/launch-blast.mjs`: product mail to the `notify-<handle>` Resend
  segment collected before the signup moved to Shopify. Dry run by default;
  `--send` is the only path that mails anyone.

Removed with the Upstash Redis migration, because nothing read or wrote them
any more: the signup ledger, the order-attribution record, the checkout-click
counter and its `/api/track/checkout` route, the notify-signup micro-survey,
and the back-in-stock broadcast.

## Plausible events

Client, all carrying the first-touch `source` prop folded to the canonical
vocabulary below plus `other` and `direct`, and `ref` (the creator slug)
when the visit came from a creator link: `PDP View` (product), `Variant
Select` (product, variant), `Stack Toggle` (product, partner, surface), `Add
to Cart` (product, sku, line value as revenue), `Checkout Click` (cart value
as revenue), `Notify Signup` (product). `Add to Cart` fires when a line is
added; `Checkout Click` fires from the checkout button in the added-to-cart
dialog or on `/cart`, as the visitor leaves for Shopify checkout. The cart
view is the `/cart` page view.

Pageviews and the dashboard-controlled events carry the same `source`
and `ref` props (Plausible `customProperties`). `404` fires from the root
error boundary on a not-found page. Outbound link, file download and form
submission tracking are toggles in the Plausible site settings, baked into
the site script; the code passes no option for them, because an init
option would override the dashboard. Every card and pod quick-add carries
its line value as `Add to Cart` revenue.

`Purchase` comes from the Shopify custom pixel "Plausible purchase" (Shopify
admin, Customer events): on `checkout_completed` it sends one `Purchase`
(value, currency, source, cleaned ref) under the fixed URL
`https://opendrone.be/purchase`, with permission "Not required", not a data
sale and no browser storage. The server path (orders/paid webhook; order
total as revenue, props source, ref, campaign, country, skus) stays off:
`PLAUSIBLE_PURCHASE_EVENTS_ENABLED` is not set, because with the pixel it
would count every order twice and it forwards the buyer's IP and User-Agent.

## Plausible site settings (dashboard, not code)

| Setting | Value |
| --- | --- |
| Goals | Custom events `PDP View`, `Variant Select`, `Add to Cart`, `Checkout Click`, `Purchase`, `Notify Signup`; pageview `/cart` |
| Revenue | EUR on `Add to Cart`, `Checkout Click`, `Purchase` |
| Custom properties | source, product, variant, ref, sku, placement; campaign, country and skus only from the server `Purchase`, which is off |
| Funnel "Preorder" | `PDP View`, `Add to Cart`, `Checkout Click` (`/cart` left out: buyers check out from the added-to-cart dialog) |
| Script toggles | 404, outbound links and file downloads on; form submissions off (they duplicated cart and newsletter events) |
| Reports | Weekly report and a traffic spike alert (above 50 current visitors) by mail to the founder |
| Search Console | opendrone.be verified by an HTML file in `public/`, sitemap submitted, linked to Plausible |
| Stats API | `PLAUSIBLE_API_KEY` |

The site has data from 4 October 2026; nothing before.

## Constraints

- Preorders are charged in full and shipped on their batch's promise.
- Order and customer data stays in Shopify; so does newsletter consent.
- No consent banner: Plausible is cookieless and first-touch storage is
  sessionStorage-only, disclosed as functional in the cookie policy.

## Canonical UTM values (lowercase, exactly these)

- `utm_source`: youtube, discord, reddit, bardwell, newsletter, x
- `utm_medium`: video, social, chat, email
- `utm_campaign`: `launch-<sku-handle>`, `video-<slug>`, or `evergreen`
- Creator links use `?ref=<slug>` (lowercase letters, digits, `-`, `_`, at
  most 32 characters). The slug is the `source` fallback (event props fold
  it to `other`) and its own `ref` prop and `_ref` order attribute.
