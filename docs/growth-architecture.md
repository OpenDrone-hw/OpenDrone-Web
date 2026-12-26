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

Beside Plausible the shop has visit statistics of its own ("Own visit
statistics" below), off unless the Worker variable `VISIT_STATS_ENABLED` is
`1`.

## Modules and routes

- `app/lib/growth/plausible.ts`: the site script (`pa-<id>.js`, loaded
  by `app/root.tsx` on opendrone.be only, after the inline queue stub),
  `initPlausible` (called after `captureAttribution` on hydration; sets the
  session's `source` and `ref` as custom properties on every event,
  pageviews included), `trackEvent` and `plausibleRevenue` (amount rounded
  to cents; a missing or zero amount is dropped, never sent as 0). A click
  on a link to an order page is not sent, because its address opens the
  order; every other outbound link is sent without the part after the "?".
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

## Own visit statistics

```mermaid
flowchart LR
  B[browser<br/>visits.ts] -->|POST /api/visit<br/>batches| W[Worker<br/>visit-server.ts]
  C[cart action<br/>checkout, Buy now] -->|Checkout Start| W
  W --> D[(D1 SUPPORT_DB<br/>visit_events, 14 days)]
  A[internal app] -->|GET /api/staff/visits?after=seq| D
  B -->|attr_visit on cart forms| S[cart attributes<br/>_visit, _visit_checkout] --> O[Shopify order]
```

`VISIT_STATS_ENABLED=1` turns it on; anything else and the pages send, store and
render nothing. `trackEvent` stays the one call for a named event: it goes to
Plausible and to `visits.ts`. A purchase is not an event here: it is a paid
Shopify order, joined through the cart attributes.

| What | How |
| --- | --- |
| Visit | 16 random bytes in `sessionStorage` (`od-visit`, with the time of the last activity), replaced after 30 idle minutes. A blocked `sessionStorage`: one visit per page load |
| Page view | a change of pathname, a page load, a return from the back/forward cache; a query or hash is the same page |
| `engagement` | visible time and deepest scroll of one page view (`pv`), sent when the page is hidden or left; the total so far, so the largest one counts |
| `Outbound Link: Click`, `File Download` | one click listener on the document; host and path, no query |
| `Checkout Start` | written by the Worker when it redirects to Shopify's checkout (cart or Buy now). `Checkout Click` is the press of the button, which can end back on `/cart` |
| Source | referrer host, `utm_*` and `ref` as the page shows them when the visit starts, on its first event only |
| Sending | batches after 1 s, at once for cart and checkout clicks, `sendBeacon` when the page goes away. A failed request is tried three more times with the same ids, which count once; then the page stops trying |
| Opt-out | the switch on `/cookie-settings` (shown only while the statistics are on) sets `od-no-stats` = 1 in `localStorage`: nothing is kept or sent, no visit goes on the cart. It also sets `plausible_ignore` = true, which Plausible's script obeys |

The Worker answers `POST /api/visit` with 204 whatever happens. It accepts
this origin only, at most 8 KB and 20 events, and only the event names and
property keys listed in `visit-server.ts` (a test compares the names with the
`trackEvent` calls: a new event is added there). Crawlers, headless browsers,
prefetches and prerenders are dropped; browsers it cannot name and hosting
networks are stored with `bot` = 1.

| Limit (more is dropped) | Where |
| --- | --- |
| 600 events a minute per IP address (IPv6: its /64), per Cloudflare location | `[[ratelimits]]` `VISIT_LIMITER` in the wrangler files, asked before the database. Without the binding: 300 requests a minute per isolate |
| 120 events a minute per visitor hash | D1 |
| 30,000 events an hour, 250,000 a day, rolling | D1; an isolate that finds it full leaves the database alone for five minutes |

`Checkout Start` is outside these limits. The address is the limiter's key and is
not stored or logged.

Never stored or logged: IP address, User-Agent, query strings, referrer paths,
city. `visitor` is a hash of the IP address (IPv6: its /64), User-Agent and host with a
random salt per Europe/Brussels day. Only the public pages listed in
`visit-path.ts` keep their path: references on private pages become `:id`
(`/support/t/:id`), every other path is `/:other`, a 404 included, so a new page
is added to that list. A utm or property value that looks like an e-mail address
or phone number is dropped, and a link on a support or account page keeps only
its host.
`revenue_minor` is hundredths of the currency. The five-minute cron deletes events
after 14 days and salts after 48 hours, whatever the flag says; the staging Worker
has no cron.

`GET /api/staff/visits?after=<seq>&limit=<1..1000>` (`app/routes/api.staff.visits.tsx`,
the staff token of `/api/staff/support/*`) returns the rows after `seq`, `head` (the
highest `seq` ever used), `more` and `enabled`.

`_visit` is the visit of the first add, `_visit_checkout` the visit that last went to
checkout; Buy now writes both. They travel as `attr_visit` with the attribution
(`order-fields.ts`) and join the attributes the cart already has. A checkout that
only misses the visit waits at most 400 ms for that write; it goes on after the
redirect. Shopify replaces the whole list on a write, so a second after one the
Worker reads the cart once more and adds what another tab's write removed. A write
that lands later than that can still remove it: the order then has its source but
not that visit.

Modules in `app/lib/growth/`: `visits.ts` (browser), `visit-server.ts` (Worker),
`visit-ua.ts` (browser names as Plausible shows them), `visit-path.ts`,
`visit-shared.ts`, `order-fields.ts`. Table: `migrations/0015_visit_stats.sql`.

Run it locally: `npm run build && npm run e2e:visits` checks it in every browser
Playwright has installed, against the built Worker with a local D1 and a stand-in for
Shopify; `npm run e2e:visits -- serve` leaves that stack running.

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
