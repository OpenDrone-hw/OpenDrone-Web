# Support

## Support tickets

Orders, payment, shipping, warranty and any private question go through a
ticket. The customer opens and follows it on the site; the team answers in
Discord (or, with `SUPPORT_CRM_API` on, in the internal app: "Support CRM");
Shopify's customer record is the CRM view. No Discord account is
needed to open a ticket. Public board questions go to `#help` on the
OpenDrone Discord, which the `/support` Community card links; the
OpenDrone-hw/discord README, "Support", has the routing for all three
systems.

```mermaid
flowchart LR
  C[Customer] -->|/support form, Turnstile| W[Worker]
  W -->|private thread per ticket, staff card with orders| D[(Discord support channel)]
  T[Team] -->|reply in the thread| D
  W -->|reads the thread: ticket page, every 5 min cron| D
  W -->|index, status, conversation copy| DB[(D1 SUPPORT_DB)]
  W -->|verify order for email, then tag support, support.tickets metafield| S[(Shopify)]
  W -->|ticket page, resume link| C
```

| Piece | Where | Does |
|---|---|---|
| Front door | `/support` (`app/routes/support.tsx`) | topic (order, product, warranty, other), the fields that topic needs, attachments, Turnstile; tickets this browser opened; find, community and sales links |
| Ticket page | `/support/t/<ref>` | status, conversation, reply with attachments, mark solved, the private link (copy, replace); refreshes every 8 s while visible |
| Way back | `/support/resume?t=<token>`, `/support/find` | an HMAC-signed link (90 days, per ticket link version); or the email plus the ticket number (that ticket), or plus an order number Shopify confirms for that email (the tickets about that order; 8 wrong order numbers per email, from any IP, stop that route until one drains every 6 hours) |
| Rules | `app/lib/support/tickets.ts` | create, relay both ways, status, find, scheduled jobs |
| Discord | `app/lib/support/discord.ts` | REST only; private thread (text channel) or post (forum channel) per ticket |
| Shopify | `app/lib/support/shopify.ts` | order ownership check, exact-email customer match, `support` tag and `support.tickets` metafield |
| Safety | `scrubber.ts`, `moderation.ts`, `uploads.ts`, `tokens.ts`, `limits.ts` | scrub both directions, customer text escaped in Discord, optional approval gate, 5 files of 8 MB (24 MB total; images, video and PDFs checked by content in the browser and the Worker, programs refused under any name), signed cookie and links, rate limits (creating and finding counted in D1 per IP, an IPv6 client by its /64, then per IP plus email) |
| Jobs | `server.ts` `scheduled`, `POST /api/support/cleanup` | sync open tickets, reply notices when enabled, close answered tickets after 30 silent days and any other after 90 idle days, delete tickets 24 months after closing |

**Identity.** The email on a ticket is a claim; an order number Shopify
confirms for it is a match, not proof (order numbers are sequential and on
shipping labels). The staff card says which. Change an address or refund only
after a reply from the email on the Shopify order; without a match, ask for
the order number before sharing order details.

**In the ticket thread.** The first message is the staff card (reference,
topic, first name, email and order match, the order and its batch). The email
and the Shopify admin link go to `DISCORD_STAFF_METADATA_CHANNEL_ID` when set.

| In the thread | Effect |
|---|---|
| a message | relayed to the customer (first name only, emails, phone numbers, IBANs, cards, tokens and Discord mentions redacted); status Answered |
| `// ...` | internal note, never relayed |
| `!waiting` | status Waiting on you |
| `!answered` | status Answered |
| `!close` | Closed; a customer reply reopens it |
| `!open` | Open again |
| locking or deleting the thread | Closed and locked: the customer is told to open a new ticket |
| editing or deleting a relayed reply | the customer's page follows (in enforce mode an edited reply is withdrawn; post it again). Only the newest 100 messages of a thread are re-checked; for an older reply, post a correction |

With `SUPPORT_MODERATION_MODE=enforce` a reply reaches the customer only after
a holder of `SUPPORT_MOD_ROLE_ID` reacts ✅ (the bot marks it ⏳). Removing
the ✅ later does not withdraw it: delete the message.

**Status.** Open (the team is up), Answered, Waiting on you, Closed.

**Email.** A new ticket gets one "we received your ticket" mail, and each
unseen reply one "new reply" mail, both with a fresh link and no message
content, through Resend while `SUPPORT_EMAIL_NOTIFY_ENABLED` is `1`.

**Retention.** Tickets are deleted 24 months after closing (metafield entry,
Discord thread, staff-metadata post, D1 rows). Rate counters hold keyed
hashes and go after a day. `POST /api/support/cleanup` with `Authorization:
Bearer $SUPPORT_CLEANUP_SECRET` runs it by hand (`?dry=1` lists, `?jobs=1`
runs the whole cron pass).

### Support CRM (staff API and community route)

Two switches. `SUPPORT_CRM_API` is `"1"` in `wrangler.production.toml` and `"0"`
in `wrangler.toml`; `SUPPORT_COMMUNITY_ROUTE` is `"0"` in both.

| Flag | On | Needs |
|---|---|---|
| `SUPPORT_CRM_API` | the staff API answers; a new ticket opens **no Discord staff thread and no staff-metadata post**; customer and staff attachments go to R2, Discord never gets a file | secret `SUPPORT_STAFF_API_TOKEN`; R2 bucket `SUPPORT_FILES` when attachments are used |
| `SUPPORT_COMMUNITY_ROUTE` | a consenting customer's community-labelled question is posted, anonymised, to the public help forum | `SUPPORT_CRM_API`, `CHATFPV_DRAFTS_ENABLED`, `DISCORD_HELP_CHANNEL_ID` (forum channel, the bot can read and post), final consent wording |

Tickets opened before the flag keep their Discord thread: the thread is still read
(customer and staff messages), a CRM reply is mirrored into it as text, files are not.

```mermaid
flowchart TD
  C[Customer form] -->|ticket, optional community consent| W[Worker]
  W --> T{triage}
  T -->|"hard rule: order, address, payment, warranty, refund, personal data, internal; or no consent; or ChatFPV label team"| TEAM[team route]
  T -->|"consent + ChatFPV label community + no hard rule"| P[anonymised post, scrubbed, in public help forum]
  P -->|member replies, scrubbed, every 5 min and on read| M[community messages on the ticket]
  M --> CP[customer ticket page and reply mail]
  M --> CRM
  TEAM --> CRM[internal app via staff API]
  CRM -->|reply, a person clicks Send| CP
  CRM -->|take over| TEAM
  CRM -->|mark a community reply as the answer| M
  W -->|AI draft stored in D1, never sent| CRM
```

The hard rules in `app/lib/support/community.ts` (keyword and scrubber checks,
deliberately broad) run first and beat ChatFPV's `route` label; no label
means team. The consent is stored per ticket (`community_consent`); the forum
post is deleted with the ticket.

**Staff API.** Base `/api/staff/support`, JSON, `Cache-Control: no-store`. Every
request: `Authorization: Bearer $SUPPORT_STAFF_API_TOKEN`. Writes also need
`X-Staff-Login: <login>` (`[A-Za-z0-9._@+-]{1,64}`, the person in the app); it is
the audit label (`support_audit`: login, action, ticket, ids; never message text),
not a credential. When `SUPPORT_STAFF_ACCESS_TEAM_DOMAIN` and
`SUPPORT_STAFF_ACCESS_AUD` are set, the request must also carry a valid Cloudflare
Access JWT (`Cf-Access-Jwt-Assertion`, RS256 against the team certs, audience, issuer,
expiry, and the service token when `SUPPORT_STAFF_ACCESS_CLIENT_ID` is set). Status:
404 flag off, 401 bad token, 403 Access refused, 400 `staff_login_required`, 503 not configured.
Errors are `{"ok":false,"error":"<code>"}`; success is `{"ok":true,...}`.

`POST /tickets/:ref/reply` accepts `Idempotency-Key`: a retry with the same
key and content returns the original 201, changed content returns 409
`idempotency_conflict`.

| Method and path | Body or query | Returns |
|---|---|---|
| `GET /status` | | `crm`, `communityRoute`, `files`, `drafts` booleans |
| `GET /tickets` | `status` (comma list of open,waiting,answered,closed), `route` (team,community), `assignee` (login or `none`), `priority`, `topic`, `tag`, `q` (ref, subject, email, order, preview), `limit` (1-100, default 50), `before` (an `updatedAt`) | `tickets[]` (ticket object), `next` (cursor or null) |
| `GET /tickets/:ref` | | `ticket`, `messages[]`, `notes[]`, `drafts[]` (pending AI drafts), `audit[]` (last 50). Reads the community post first |
| `GET /tickets/:ref/customer` | | `customer`: `match`, `orderMatched` (the ticket's order number matched this email; false means flag the email as not verified), `shopifyUrl`, `contact` (Shopify name, email, phone, default address), `orders[]` (name, createdAt, financial, fulfillment, `preorderBatches`, items, `total`, `shippingAddress`, `shippingPhone`, `trackingNumbers`; for a Shopify customer whose email equals the ticket's), `earlierTickets[]`. Unmasked: the app is behind Cloudflare Access and staff need it to fulfil. No card or bank data exists in it |
| `POST /tickets/:ref/resend-confirmation` | | sends the "we received your ticket" mail again to the ticket's address (a person's click; audited); 502 `mail_not_sent` |
| `GET /tickets/:ref/draft` | | `draft` (`draftId`, `body`, `text` = body plus the AI disclosure line, `citations`) or null |
| `PATCH /tickets/:ref` | any of `status`, `assignee` (login or null), `priority` (low,normal,high,urgent), `tags` (at most 10, `[a-z0-9 ._:-]` up to 30) | `ticket`; `status: closed` closes like `!close`; leaving closed reopens |
| `POST /tickets/:ref/notes` | `{body}` (internal, never shown to the customer) | `note` (201) |
| `POST /tickets/:ref/reply` | JSON `{body, draftId?, status?: "answered"\|"waiting", authorName?}` or multipart with the same fields plus `files` (the form's limits) | `ticket`, `message` (201). 409 `locked`, 422 `empty`, `too_long`, `filtered`, 503 `files_unavailable` |
| `POST /tickets/:ref/takeover` | | community ticket to the team route, assigned to the caller, forum post told; 409 `not_a_community_ticket` |
| `POST` or `DELETE /tickets/:ref/messages/:seq/answer` | | mark or unmark a community reply as the answer (a mark also sets Open to Answered); 409 `not_a_community_reply` |
| `GET /tickets/:ref/files/:id` | | the R2 attachment, always a download |
| `GET /saved-replies` | | `replies[]` (`id`, `title`, `body`, `updatedBy`, `createdAt`, `updatedAt`) |
| `POST /saved-replies`, `PUT /saved-replies/:id`, `DELETE /saved-replies/:id` | `{title (80), body (8000)}` | `reply` (201 on create); 404 unknown id |

Ticket object: `ref, subject, preview, topic, status, route, assignee, priority, tags,
name, email, orderNumber, orderVerified, product, customerMatch, locked,
communityConsent, inCommunity, hasDiscordThread, createdAt, updatedAt, lastCustomerAt,
lastStaffAt, lastCommunityAt, closedAt` (times in ms). Message object: `seq, role
(customer|staff|community|system), author, body, at, answer, attachments[{id, filename,
size, href}]`; a `system` body is an event code (`closed_by_team`, `reopened_by_team`,
`sent_to_community`, `taken_over_by_team`, ...).

A staff reply keeps what staff write; only card numbers and tokens are refused
(`filtered`). The moderation gate does not apply: Send is the person's
approval. A reply carrying a `draftId` reports the AI draft to ChatFPV as
approved or replaced.

**Attachments.** R2 bucket `SUPPORT_FILES`, key `<ref>/<id>`, deleted with the
ticket. Without the binding (`wrangler.toml`) files stay on the Discord thread
path (`href: null` in the staff API).

### Mail

Every five minutes the cron reads the last two days of customer mail in one
shared Gmail mailbox, asks ChatFPV for a reply and saves it as a **Gmail
draft** in the customer's thread; a person edits and sends it. Mail creates
no ticket, and the Worker never sends mail (a test asserts the only write is
`POST .../drafts`).

| Piece | Where | Does |
|---|---|---|
| Gate | `SUPPORT_MAIL_INTAKE_ENABLED` in `[vars]`, `"0"` off, `"dry"` reports counts and writes nothing, `"1"` on | `"dry"` in `wrangler.production.toml`, `"0"` in `wrangler.toml` |
| ChatFPV | `CHATFPV_DRAFTS_ENABLED` `"1"` with `CHATFPV_URL` and `CHATFPV_KEY` (the ticket draft client) | mode `"1"` reads no mail while it is off |
| Gmail client | `app/lib/support/mail-gmail.ts` | service account JWT signed with WebCrypto, scopes `gmail.readonly` (dry) or `gmail.readonly` plus `gmail.compose` (`"1"`), `messages.list`, `messages.get`, `drafts.create`, no dependency |
| Draft | `app/lib/support/mail-draft.ts` | RFC 2822 plain text UTF-8 reply: `To` the sender, `Re:` subject, `In-Reply-To`, `References`, thread id, quoted original (4000 characters at most) |
| Rules | `app/lib/support/mail-parse.ts` | sender, drop reasons, authentication, quote and signature removal, topic guess |
| Pass | `app/lib/support/mail.ts` `runMailIntake` | called from `server.ts` `scheduled` before the ticket jobs, and by `POST /api/support/cleanup?jobs=1` |
| State | D1 `support_mail_messages` (migrations 0007, 0008) | per message: SHA-256 of the Message-ID, Gmail ids, outcome (`drafted` with the Gmail draft id, `ignored`, `retry`, `failed`); no address, subject or text |

**What gets a draft.** A message to one of `SUPPORT_MAIL_ADDRESSES` (default
`contact@opendrone.be`, `hello@opendrone.be`) that no filter in
`mail-parse.ts` drops: spam and sent labels, own domains and
`SUPPORT_MAIL_DENY`, automated and bulk mail, Gmail's promotions, social and
forums categories, and DMARC-failing spoofs. `SUPPORT_MAIL_ALLOW` lifts only
the automation checks. Allow and deny lists are Worker secrets.

A sender Gmail did not authenticate still gets a draft, starting with
`[CHECK BEFORE SENDING: sender not authenticated by the mail system. Delete
this line.]`; a ChatFPV note for staff becomes a similar first line. ChatFPV
sees only the subject and the new text, with name, address and order
references replaced. No draft (ChatFPV gives none for orders or refunds, or
is down) means the mail retries, up to 3 passes. At most 5 drafts per pass and
8 per sender per day. After a pass with drafts, `#web-support-admin` gets one
counts-only message. A Worker killed between creating and recording a draft
leaves two drafts after the retry: delete one.

**Set up.** A separate service account with only the Gmail scopes, not the
workspace-admin one.

1. Google Cloud: create the service account and a JSON key, enable the Gmail API.
2. Google Admin, Domain Wide Delegation for its client ID: scopes
   `https://www.googleapis.com/auth/gmail.readonly,https://www.googleapis.com/auth/gmail.compose`.
3. `wrangler secret put SUPPORT_MAIL_SA_JSON --config wrangler.production.toml < key.json`,
   then delete `key.json`; `SUPPORT_MAIL_MAILBOX` the same way. Optional:
   `SUPPORT_MAIL_ADDRESSES`, `SUPPORT_MAIL_DENY`, `SUPPORT_MAIL_ALLOW`,
   `SUPPORT_MAIL_OWN_DOMAINS`, var `SUPPORT_MAIL_WINDOW_DAYS` (1 to 14, default 2).
4. Apply the D1 migrations (`npx wrangler d1 migrations apply SUPPORT_DB --remote --config wrangler.production.toml`).
5. Gate `"dry"`, read the `support mail` line in the Worker log, then `"1"`.

| Risk | Fact |
|---|---|
| Delegation reaches every mailbox of the domain | the Worker only ever asks for `SUPPORT_MAIL_MAILBOX` |
| `gmail.compose` includes sending | if the key leaks, whoever holds it can send mail as any domain user; the code never calls send, and a test fails on any URL with `/send` |
| Cut the access | remove the delegation entry or the key |

### ChatFPV (AI)

ChatFPV (`CHATFPV_URL`, repository OpenDrone-hw/chatfpv) answers FPV and
OpenDrone questions with sources. Four switches in `[vars]`, each off
unless `"1"`: `"1"` in `wrangler.toml` (staging); in
`wrangler.production.toml` `CHATFPV_DRAFTS_ENABLED`, `CHATFPV_ASK_ENABLED`,
`CHATFPV_WIDGET_ENABLED` and `HANDOFF_ENABLED` are all `"1"`. `CHATFPV_KEY` is a Worker secret read on the
server only. Server calls go through the `CHATFPV` service binding to the
`chatfpv` Worker: Cloudflare refuses a Worker's fetch to another workers.dev
Worker on the same account (error 1042), so the public URL fails from here.

| Switch | Effect when `"1"` |
|---|---|
| `CHATFPV_DRAFTS_ENABLED` | AI drafts in ticket threads (also needs `CHATFPV_KEY`) |
| `CHATFPV_ASK_ENABLED` | "Ask ChatFPV (AI)" box above the `/support` form; `POST /api/support/ask` |
| `CHATFPV_WIDGET_ENABLED` | "Ask ChatFPV (AI)" button on product pages and `/preorder`, opening `CHATFPV_URL/embed` in an iframe; the ChatFPV origin is added to the CSP `frame-src` |
| `CHATFPV_SYNTHETIC` | `"1"` in `wrangler.toml` (previews) only: every server call to ChatFPV carries `X-ChatFPV-Synthetic: 1`, so preview traffic is stored as test traffic, not customer usage |
| `HANDOFF_ENABLED` | A product page URL ending in `#cfh=<ticket>` (a ChatFPV product link) loses the fragment from the address bar and opens the widget with `CHATFPV_URL/embed?...#cfh=<ticket>`, where ChatFPV redeems the ticket and shows that conversation; needs `CHATFPV_WIDGET_ENABLED` |

**Drafts in the thread.** A draft is one bot message ("AI draft by ChatFPV,
not sent to the customer") with sources, note and confidence. Only a ✅-style
approve reaction by a holder of `SUPPORT_MOD_ROLE_ID` sends it, with the AI
disclosure line and the sources, through the staff-reply scrubber. A normal
reply by that role replaces it and becomes ChatFPV's correction (customer
details redacted). Rows live in `support_ai_drafts`; a ChatFPV timeout (20 s)
or error never blocks a ticket.

**Ask box and widget.** `POST /api/support/ask` (same-origin, 20 an hour per
IP) asks ChatFPV `/v1/chat` server side, so the CSP needs no `connect-src`
entry. A hand-off or ungrounded question opens the ticket form with the
question filled in; `/support?ticket=1` skips the box. `FLAG_TURNSTILE="1"`
on ChatFPV would refuse these calls.

### Set up support

One-time, per environment (the production config ships with a placeholder
database id that fails the deploy until it is replaced):

```sh
npx wrangler d1 create opendrone-support           # production; staging: opendrone-support-preview
# paste the printed database_id into wrangler.production.toml (wrangler.toml for staging)
npx wrangler d1 migrations apply SUPPORT_DB --remote --config wrangler.production.toml
for s in DISCORD_BOT_TOKEN DISCORD_GUILD_ID DISCORD_SUPPORT_CHANNEL_ID DISCORD_STAFF_METADATA_CHANNEL_ID \
         SUPPORT_MOD_ROLE_ID SUPPORT_MODERATION_MODE SUPPORT_SESSION_SECRET SUPPORT_CLEANUP_SECRET \
         TURNSTILE_SITE_KEY TURNSTILE_SECRET_KEY; do
  npx wrangler secret put "$s" --config wrangler.production.toml
done
```

| System | Setting |
|---|---|
| Discord bot | in the guild; on the support channel: View Channel, Send Messages (Create Posts on a forum), Send Messages in Threads, Create Private Threads, Manage Threads, Read Message History, Attach Files, Add Reactions; on the staff metadata channel: View Channel, Send Messages. No privileged intents: moderator approval reads only the member who reacted |
| Discord staff role | `SUPPORT_MOD_ROLE_ID` (production: the `Support` role): View Channel, Send Messages in Threads, Read Message History and Add Reactions on the support channel; its ✅ releases a held reply |
| Discord channel | `DISCORD_SUPPORT_CHANNEL_ID` a text channel (private threads) or a forum only staff can see (production: the `#web-support` forum; its permissions are set in OpenDrone-hw/discord `server.json`) |
| Shopify | Admin token scopes `read_customers`, `write_customers`, `read_orders`; a customer metafield definition `support.tickets` (JSON) pins the list on the customer page |
| Staging | shares the Shopify store: leave `SUPPORT_SHOPIFY_WRITE_ENABLED` unset there and point its Discord secrets at a test channel |

New migrations in `migrations/` are applied the same way before the deploy
that needs them.

### Test support locally

A sandbox stands in for Discord and the Shopify Admin API, in memory, so a
ticket runs end to end without posting to Discord or writing to Shopify.
Each worktree gets its own local D1 (`.wrangler/`), so parallel testers pick
their own two ports.

```sh
npm run support:sandbox -- --port 5196 --dev-port 5195 --write-env          # terminal 1
VITE_CACHE_DIR=.vite-cache npm run dev -- --port 5195 --strictPort           # terminal 2
open http://localhost:5195/support                                           # jan@example.com, order #1042
SUPPORT_SANDBOX_PORT=5196 npm run support:staff -- reply OD-XXXX-XXXX "Hi"   # act as the team
```

| Step | Does |
|---|---|
| `support:sandbox` | applies `migrations/` to the local D1, writes `.env.local` (`--write-env`, else prints the lines), serves the fake APIs; `--moderation enforce` holds replies until approved |
| `.env.local` | `SUPPORT_DEV_DISCORD_API`, `SUPPORT_DEV_SHOPIFY_ADMIN_URL`, `SUPPORT_DEV_STOREFRONT_URL` (localhost only), sandbox Discord ids, a sandbox signing secret, Cloudflare's test Turnstile key with the dev-only skip. Restart the dev server after changing it; delete it when done |
| `VITE_CACHE_DIR=.vite-cache` | a private Vite cache; worktrees sharing `node_modules` otherwise share `node_modules/.vite` and serve each other stale modules |
| `support:staff -- <command> <ref> [text]` | `reply`, `note` (`//`), `waiting`, `close`, `open`, `lock`, `approve` (moderator ✅ on the last staff message), `edit [id] text`, `delete [id]` (the last or given staff message), `state` (threads, metadata posts, Gmail drafts, Shopify writes as JSON); `mail <from> "Subject \| body"` puts a customer mail in the fake mailbox, `poll` runs the cron pass once (`SUPPORT_DEV_PORT` is the dev server, default 5195); mail gets a draft only when `CHATFPV_DRAFTS_ENABLED` is on, which the sandbox does not set |

The fake Shopify knows one customer, `jan@example.com`, order `#1042`; no
request reaches the real store. Rate limits live in the local D1: to reset,
stop both and `rm -rf .wrangler/state`. The overrides work on the dev server
only (`app/lib/support/dev-overrides.ts`, checked by `dev-overrides.test.ts`).
