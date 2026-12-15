/**
 * Which copy strings a source module names.
 *
 * A copy id is `<page>.<key>` (app/lib/copy.ts). The build prepends to every
 * module that writes such an id as a string or template literal an import of
 * the strings it names and a `registerCopy` call (`copyPagesPlugin` in
 * vite.config.ts), so a route ships the strings of the modules it loads and no
 * others. The rule is per module: a module that names `home.` registers what it
 * needs itself, so its strings are there whenever its code runs, on the server
 * and in the browser alike.
 *
 * A module whose ids for a page are all whole literals of existing keys
 * (`'chrome.nav_shop'`) gets just those keys. Any other mention of the page, a
 * template (`` `cart.${key}` ``), a prefix (`'cart.line_' + n`) or a key the
 * file does not have, gets the whole page. An id must therefore name its page
 * in the module that builds it: an id assembled in one module from a key
 * written in another is not seen.
 *
 * Bundler-free on purpose: the node:test suite runs it directly.
 */

/**
 * Comment lines (`//`, and `/*` blocks written one `*` per line, as JSDoc is)
 * blanked, so an example id in a doc comment pulls in nothing. A comment after
 * code on the same line stays: at worst it adds strings, never drops them.
 */
export function withoutCommentLines(code: string): string {
  return code
    .split('\n')
    .map((line) => (/^\s*(\/\/|\/\*|\*)/.test(line) ? '' : line))
    .join('\n');
}

/** One page a module names: the keys it needs, or `null` for the whole page. */
export type CopyUse = {page: string; keys: string[] | null};

/**
 * The pages `source` names, in the order of `files`, each with the keys it
 * needs. `files` maps a page to the keys its file has.
 */
export function copyUsesIn(source: string, files: Record<string, readonly string[]>): CopyUse[] {
  const pages = Object.keys(files);
  if (!pages.length) return [];
  const code = withoutCommentLines(source);
  const names = pages.map((p) => p.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')).join('|');
  const uses = new Map<string, Set<string> | null>();
  // A quote or backtick, the page, a dot, then a key character, `${` or the
  // closing quote (`'cart.' + key`).
  for (const m of code.matchAll(new RegExp(`(['"\`])(${names})\\.(?=[\\w$'"\`])`, 'g'))) {
    const quote = m[1]!;
    const page = m[2]!;
    const start = m.index + m[0].length;
    const end = code.indexOf(quote, start);
    const key = end < 0 ? '' : code.slice(start, end);
    // `'cart.line' + n` is a prefix even when `line` is a key of its own.
    const plus = /\s*\+/y;
    plus.lastIndex = end + 1;
    const joined = end >= 0 && plus.test(code);
    const exact =
      key !== '' &&
      !joined &&
      !key.includes('\n') &&
      !(quote === '`' && key.includes('${')) &&
      files[page]!.includes(key);
    const seen = uses.get(page);
    if (!exact) uses.set(page, null);
    else if (seen !== null) uses.set(page, (seen ?? new Set<string>()).add(key));
  }
  return pages
    .filter((p) => uses.has(p))
    .map((p) => {
      const keys = uses.get(p);
      return {page: p, keys: keys ? [...keys].sort() : null};
    });
}

/**
 * The import of some keys of a page: the page's file with the keys in the
 * query, so Vite's own JSON handling and file watching apply to it.
 */
export function copySubsetId(page: string, keys: readonly string[]): string {
  return `/content/copy/${page}.json?keys=${encodeURIComponent(JSON.stringify(keys))}`;
}

/** The page file and keys of a resolved subset id, or null for any other id. */
export function parseCopySubset(id: string): {file: string; keys: string[]} | null {
  const m = /^(.*\/content\/copy\/[^/?]+\.json)\?keys=([^&]*)$/.exec(id);
  return m ? {file: m[1]!, keys: JSON.parse(decodeURIComponent(m[2]!)) as string[]} : null;
}

/**
 * What a module gets prepended: one import and one registration per page, on
 * a single line so the module's own line numbers stay as written. With
 * `subsets` off (the dev server) every page comes whole, so a studio save
 * reloads through the JSON file itself.
 */
export function copyPagesPrelude(uses: readonly CopyUse[], copyModule: string, subsets: boolean): string {
  if (!uses.length) return '';
  const lines = [`import {registerCopy as __registerCopy} from ${JSON.stringify(copyModule)};`];
  uses.forEach(({page, keys}, i) => {
    const from = subsets && keys ? copySubsetId(page, keys) : `/content/copy/${page}.json`;
    lines.push(`import __copy${i} from ${JSON.stringify(from)};`);
    lines.push(`__registerCopy(${JSON.stringify(page)}, __copy${i});`);
  });
  return `${lines.join(' ')} `;
}
