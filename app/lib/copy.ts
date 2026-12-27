/**
 * The site's words, as data.
 *
 * Every editable string lives in `content/copy/<page>.json`. The build hands
 * each page to the modules that name it: a module that writes an id such as
 * `'home.hero_line1'` gets an import of `content/copy/home.json` and a
 * `registerCopy('home', ...)` call prepended (`copyPagesPlugin` in
 * vite.config.ts, the scan in app/lib/copy-pages.ts). A route therefore ships
 * the strings of the modules it loads, not every page's, and the Worker, which
 * has no filesystem, still gets them bundled. Vite tracks the JSON imports as
 * real dependencies, so saving a file in the studio reloads the page that shows
 * it.
 *
 * This replaced a hand-synced markdown mirror in which a human edited a file
 * and an agent copied the change back into the source. Nothing read that
 * mirror, and it had drifted badly by the time it was deleted. Here the file
 * IS the source.
 */

import {fillSalesTokens} from './sales-model.ts';

/** One page's strings. Values are plain text, or an array of paragraphs. */
export type CopyValue = string | string[];
export type CopyFile = Record<string, CopyValue>;

const PAGES: Record<string, CopyFile> = {};

/**
 * Called by the code the build prepends to a module that names `page`
 * (app/lib/copy-pages.ts), with the keys that module needs or the whole file.
 * Calls merge, and a later value wins, which is what a studio save does in
 * dev. The node:test suites run without the bundler, so nothing registers
 * there and lookups return `undefined`, as before.
 */
export function registerCopy(page: string, file: CopyFile | undefined): void {
  PAGES[page] = {...PAGES[page], ...file};
}

/**
 * A copy id is `<page>.<key>`, e.g. `home.hero_line1`. Keys may contain dots
 * for grouping (`nav.cart.label`), so only the FIRST segment is the page.
 */
export function splitId(id: string): {page: string; key: string} {
  const i = id.indexOf('.');
  if (i < 0) return {page: id, key: ''};
  return {page: id.slice(0, i), key: id.slice(i + 1)};
}

/**
 * Look up a string. Returns `undefined` when missing rather than throwing or
 * substituting a placeholder: a missing key is a bug to see in the studio, but
 * it must never take down a product page in production. Callers render their
 * own fallback, and `<Txt>` renders nothing.
 */
export function copy(id: string): CopyValue | undefined {
  const {page, key} = splitId(id);
  if (import.meta.env?.DEV && !(page in PAGES)) {
    // The module that built this id never named the page as a literal, so the
    // build gave it no import (app/lib/copy-pages.ts): say so in dev rather
    // than render a blank.
    console.warn(`[copy] page "${page}" is not loaded for "${id}"; write the id as a literal in the module that uses it`);
  }
  return filled(PAGES[page]?.[key]);
}

/**
 * A copy value with its sales facts filled in: `{{stock_from}}`,
 * `{{preorder_batch}}` and the other tokens of `sales-model.ts` come from
 * `content/preorders.json`, so no copy file types a batch, a place or a
 * product line that changes over time. Nested lists (legal tables) too.
 */
function filled<T>(value: T): T {
  if (typeof value === 'string') return fillSalesTokens(value) as T;
  if (Array.isArray(value)) return value.map((v) => filled(v)) as T;
  return value;
}

/** Same, narrowed to a single string. Arrays collapse to their first entry. */
export function copyText(id: string): string | undefined {
  const v = copy(id);
  if (v === undefined) return undefined;
  return Array.isArray(v) ? v[0] : v;
}

/**
 * The annotation the studio clicks on.
 *
 * Borrowed from Netlify Visual Editor's `data-sb-field-path`: tag the rendered
 * element with the id it came from, and a click in the preview can be mapped
 * back to the exact file and key. Explicit beats Sanity's approach of hiding the
 * id inside the string with invisible characters, which corrupts the value and
 * needs a denylist of fields where it breaks.
 *
 * Emitted in dev only. In production these attributes are dead weight in the
 * HTML, and `import.meta.env.DEV` is statically false there, so the object
 * folds away at build time. Same trick `app/lib/builder/registry.ts` uses.
 */
export function editAttrs(id: string): Record<string, string> {
  return import.meta.env.DEV ? {'data-edit': id} : {};
}

/**
 * A copy string with `{name}` placeholders filled from `vars`, or the
 * fallback with the same placeholders filled. Unknown placeholders stay as
 * written, so a typo in the studio is visible rather than silently blank.
 */
export function copyFill(
  id: string,
  fallback: string,
  vars: Record<string, string | number> = {},
): string {
  return fillSalesTokens(copyText(id) ?? fallback).replace(/\{(\w+)\}/g, (match, name: string) =>
    name in vars ? String(vars[name]) : match,
  );
}
