import assert from 'node:assert/strict';
import fs from 'node:fs';
import {describe, it} from 'node:test';
import {LEGAL_SLUGS} from './legal-slugs.ts';
import {SITEMAP_LEGAL_SLUGS, SITEMAP_LOCALES, fixedSitemapPaths} from './sitemap-paths.ts';

const ROUTES = new URL('../routes/', import.meta.url);

/** The URL pattern of a flat-routes file name: `guides.$family.$step.tsx`
 *  gives `/guides/:family/:step`, `support_.find.tsx` `/support/find`. */
function routePath(file: string): string {
  const name = file.replace(/\.tsx?$/, '');
  const segments = name.match(/(\[[^\]]*\]|[^.])+/g) ?? [];
  const parts = segments
    .map((s) => s.replace(/\[([^\]]*)\]/g, '$1').replace(/_$/, ''))
    .filter((s) => s !== '_index' && !s.startsWith('_'))
    .map((s) => (s === '$' ? '*' : s.startsWith('$') ? `:${s.slice(1)}` : s));
  return `/${parts.join('/')}`;
}

/** Page routes: a default export renders HTML. A file without one is a
 *  redirect, an API or a feed. */
function pageRoutes(): Array<{file: string; path: string; src: string}> {
  return fs
    .readdirSync(ROUTES)
    .filter((f) => /\.tsx?$/.test(f) && !f.endsWith('.test.ts'))
    .map((file) => ({file, src: fs.readFileSync(new URL(file, ROUTES), 'utf8')}))
    .filter(({src}) => /export default/.test(src))
    .map(({file, src}) => ({file, path: routePath(file), src}));
}

/** Param routes the sitemap fills from data. */
const DYNAMIC: Record<string, string> = {
  '/products/:handle': 'one line per catalog product',
  '/newsletter/:handle': 'one line per published post',
  '/guides/:family/:step': 'guidePaths()',
};

/**
 * Page routes kept out of the sitemap, each with the reason the test checks:
 * `noindex` (the file sets it), `robots` (robots.txt disallows the path),
 * `redirect` (the loader redirects).
 */
const EXCLUDED: Record<string, 'noindex' | 'robots' | 'redirect'> = {
  '/*': 'redirect',
  '/account': 'noindex',
  '/account/login': 'noindex',
  '/account/test-idp/authorize': 'noindex',
  '/account/verify': 'noindex',
  '/cart/*': 'noindex',
  '/contact': 'redirect',
  '/contribute': 'redirect',
  '/contributing': 'redirect',
  '/doc': 'noindex',
  '/doc/:sku': 'noindex',
  '/early-bird': 'noindex',
  '/hero-preview': 'noindex',
  '/incutec': 'redirect',
  '/newsletter/confirm': 'noindex',
  '/newsletter/unsubscribe': 'noindex',
  '/policies': 'redirect',
  '/policies/:handle': 'redirect',
  '/review/:token': 'noindex',
  '/review/:token/*': 'noindex',
  '/review/:token/stop': 'noindex',
  '/shop': 'noindex',
  '/shop/:handle': 'noindex',
  '/shop/cart': 'noindex',
  '/shop/news': 'noindex',
  '/shop/news/:handle': 'noindex',
  '/shop/order': 'noindex',
  '/studio': 'noindex',
  '/support': 'robots',
  '/support/find': 'robots',
  '/support/resume': 'robots',
  '/support/t/:ref': 'robots',
  '/wholesale/approve': 'noindex',
};

const ROBOTS_DISALLOWED = ['/account', '/api/', '/support', '/hero-preview'];

describe('sitemap coverage', () => {
  const sitemap = new Set(fixedSitemapPaths());

  it('lists every page route without noindex, or names why not', () => {
    const missing: string[] = [];
    for (const {file, path} of pageRoutes()) {
      if (sitemap.has(path) || path in DYNAMIC || path in EXCLUDED) continue;
      if ((LEGAL_SLUGS as readonly string[]).includes(path.slice(1))) continue;
      missing.push(`${path} (${file})`);
    }
    assert.deepEqual(missing, [], 'add these to app/lib/sitemap-paths.ts or to EXCLUDED with a reason');
  });

  it('lists no excluded route', () => {
    for (const path of Object.keys(EXCLUDED)) assert.equal(sitemap.has(path), false, path);
    for (const p of sitemap) assert.equal(ROBOTS_DISALLOWED.some((d) => p.startsWith(d)), false, p);
  });

  it('holds every exclusion to its reason', () => {
    const routes = new Map(pageRoutes().map((r) => [r.path, r]));
    for (const [path, reason] of Object.entries(EXCLUDED)) {
      const route = routes.get(path);
      if (!route) {
        // Not a page (anymore): drop it from EXCLUDED, or it hides a new page.
        assert.fail(`${path} is no page route`);
      }
      if (reason === 'noindex') assert.ok(/noindex/.test(route.src), `${path} sets no noindex`);
      if (reason === 'redirect') assert.ok(/redirect\(|redirectTo\(|status: 30[1278]/.test(route.src), `${path} does not redirect`);
      if (reason === 'robots') assert.ok(ROBOTS_DISALLOWED.some((p) => path.startsWith(p)), path);
    }
    const robots = fs.readFileSync(new URL('robots.ts', import.meta.url), 'utf8');
    for (const p of ROBOTS_DISALLOWED) assert.ok(robots.includes(`Disallow: ${p}\n`), p);
  });

  it('lists each locale variant of a legal page that has its own page', () => {
    for (const slug of SITEMAP_LEGAL_SLUGS) {
      assert.ok((LEGAL_SLUGS as readonly string[]).includes(slug), slug);
      for (const l of SITEMAP_LOCALES) assert.ok(sitemap.has(`/${l}/${slug}`), `/${l}/${slug}`);
    }
  });

  it('lists no path twice', () => {
    const paths = fixedSitemapPaths();
    assert.equal(new Set(paths).size, paths.length);
  });
});
