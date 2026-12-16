/**
 * The fixed paths of /sitemap.xml (`app/routes/[sitemap.xml].tsx`); the
 * route adds a `/products/<handle>` line per catalog product and a
 * `/newsletter/<handle>` line per published post. Relative imports only,
 * so `sitemap-paths.test.ts` can check every page route against it.
 *
 * Redirect-only routes (/contribute, /incutec, /contact, /releases, /blog,
 * /terms and the un-prefixed legal slugs) and robots-disallowed ones
 * (/account, /api, /support) stay out. Legal pages are served per locale,
 * so each locale variant is listed; the pages themselves carry the
 * hreflang alternates.
 */
import {guidePaths} from './guides.ts';

export const STATIC_PATHS = [
  '/',
  '/products',
  '/preorder',
  '/open-source',
  '/production',
  '/visit',
  '/owners',
  '/roadmap',
  '/timeline',
  '/testing',
  '/firmware-partners',
  '/newsletter',
  '/wholesale',
  '/markets',
  '/changes',
  '/reviews',
  '/guides/flash',
];

export const SITEMAP_LEGAL_SLUGS = [
  'legal',
  'privacy',
  'algemene-voorwaarden',
  'herroepingsrecht',
  'shipping',
  'warranty',
  'recycling',
  'security',
  'cookies',
  'end-use',
];

export const SITEMAP_LOCALES = ['en', 'nl', 'fr'];

/** Every path the sitemap lists that does not come from the catalog or
 *  the newsletter archive. */
export function fixedSitemapPaths(): string[] {
  return [
    ...STATIC_PATHS,
    ...guidePaths(),
    ...SITEMAP_LOCALES.flatMap((l) => SITEMAP_LEGAL_SLUGS.map((s) => `/${l}/${s}`)),
  ];
}
