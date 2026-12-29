/**
 * Which text of which file is this on the page?
 *
 * Some elements carry their id (`data-edit`, app/lib/copy.ts). The rest is
 * found by its words: what a visitor reads is compared with every text in the
 * content files, with the markup taken out and `{...}` standing for anything.
 */
import {wordsIn, type Leaf} from './leaves.ts';

export type Spot = {file: string; path: string};
export type Index = {exact: Map<string, Spot[]>; patterns: Array<{re: RegExp; spot: Spot}>; all: Array<Leaf & {file: string; plain: string}>};

/** Words as they read on the page: no markup, one space at a time, "26.9 × 26.9" as "26.9x26.9". */
export function plain(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\([^)\s]+\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*|\*([^*]+)\*|`([^`]+)`/g, '$1$2$3')
    .replace(/[–—]/g, '-')
    .replace(/\s*×\s*/g, 'x')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildIndex(files: Record<string, {from: string; text: string; problem?: string}>): Index {
  const index: Index = {exact: new Map(), patterns: [], all: []};
  for (const [file, {from, text, problem}] of Object.entries(files)) {
    if (!/^content\/\w+\/|^content\/(team|goals)\.json$/.test(file) || file.endsWith('/_fallback.json')) continue;
    for (const leaf of wordsIn(problem ? from : text)) {
      const words = plain(leaf.value);
      if (!words) continue;
      const spot = {file, path: leaf.path};
      index.all.push({...leaf, file, plain: words});
      if (!/\{\w+\}/.test(words)) index.exact.set(words, [...(index.exact.get(words) ?? []), spot]);
      // `{left} of {max}` alone would fit half the page.
      else if (words.replace(/\{+\w+\}+/g, '').replace(/[^\p{L}]/gu, '').length >= 4) {
        const re = words.split(/\{+\w+\}+/).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.{1,80}?');
        index.patterns.push({re: new RegExp(`^${re}$`), spot});
      }
    }
  }
  return index;
}

/** The files a page shows, nearest first: its own, then the ones every product page shares, then the rest. */
export function byNearest(own: string[]) {
  const rank = ({file}: Spot) => {
    const at = own.indexOf(file);
    return at < 0 ? own.length + (/\/(product-chrome|chrome|site|cart)\.json$/.test(file) ? 0 : 1) : at;
  };
  return (a: Spot, b: Spot) => rank(a) - rank(b);
}

/** Where these words stand, nearest first. */
export function find(index: Index, words: string, own: string[]): Spot[] {
  const text = plain(words);
  if (text.length < 2 || text.length > 2000 || !/[\p{L}\d]/u.test(text)) return [];
  const spots = index.exact.get(text) ?? index.patterns.filter((p) => p.re.test(text)).map((p) => p.spot);
  return [...spots].sort(byNearest(own));
}

/** The nearest thing to words that stand in no file as they read here, such as a value the page shortens. */
export function like(index: Index, words: string, own: string[]): Spot[] {
  const text = plain(words).toLowerCase();
  if (text.length < 2) return [];
  return index.all
    .filter((l) => {
      const full = l.plain.toLowerCase();
      return own.includes(l.file) && (full.includes(text) || (full.length >= 6 && text.includes(full)));
    })
    .sort((a, b) => Math.abs(a.plain.length - text.length) - Math.abs(b.plain.length - text.length))
    .slice(0, 8)
    .map(({file, path}) => ({file, path}));
}
