# OpenDrone web

The OpenDrone storefront (opendrone.be), a public repository.

Incutec team agents: read `~/Incutec/AGENTS.md` (or `$INCUTEC_WORKSPACE/AGENTS.md`) first.

Validate: `npm run typecheck && npm run lint && npm test` (add `npm run build` when routes, server entry or Vite config change)

## Boundaries

- Public repository: no supplier names, costs, personal data, private strategy or regulatory research.
- A merge to `main` deploys production (`.github/workflows/cloudflare-production.yml`).
- Storefront gates in `wrangler.production.toml` (`PUBLIC_COMING_SOON`, `SHOPIFY_CHECKOUT_WRITE_ENABLED`) and `SUPPORT_EMAIL_NOTIFY_ENABLED` / `SUPPORT_MAIL_INTAKE_ENABLED` change only after Stan's yes (root AGENTS.md "Ask Stan first").
- Prices, tax, shipping and inventory policy: Stan's yes first; `npm run us:prices --apply` writes to Shopify.
- `inTheBox` in content/products is the list of what is in each box. The InvenTree kit BOM and the packing sheets follow it. Change it only when Stan changes what is packed.
- Legal text lives in `app/content/legal/`. Never put a legal draft or review PR here: publish only text Stan approved, in one PR.
- Public appearance of opendrone.be does not change unless the task says so; use only real product photos and renders.
- `public/testing/` and `public/lab-visit/` change only through `npm run sync:testing` and `npm run sync:lab-visit`.
- No support email address on pages or chrome. The support mail client writes Gmail drafts only and never sends; other Worker mail goes out through Resend.

## Pointers

- `README.md`: run, test, deploy; its Docs table maps `docs/` (selling, support, accounts, architecture)
- `docs/product-status.md`: roadmap display and checkout gates
