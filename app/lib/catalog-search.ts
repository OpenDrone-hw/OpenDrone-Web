/**
 * The catalog search: the words a term is read as, the text a card is found
 * by, and which cards a term keeps. Pure, shared by the product listing
 * (app/routes/products._index.tsx) and its tests.
 */
import {ACCESSORY_SPECS, PRODUCT_CONTENT, columnSpecs} from './product-content.ts';
import type {ProductCardFragment} from './product-shapes.ts';

/** Case- and accent-insensitive form of a string, with mount patterns
 *  ("20×20", "20 x 20", "30.5 x 30.5") read as "20x20" / "30x30". */
export function normalise(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/(\d+)(?:\.5)?\s*[x×]\s*(\d+)(?:\.5)?/g, '$1x$2');
}

/** `5"`, `5 inch`, `5-inch` and `5in` all read as `5inch`. */
export function sizes(s: string): string {
  return s.replace(/(\d)\s*-?\s*(?:"|”|″|inch(?:es)?\b|in\b)/g, '$1inch');
}

/**
 * Dutch and French part words, as the English words the catalog uses.
 * Applied to a normalised term, so accents are already gone ("récepteur" is
 * "recepteur" here). Phrases come first.
 */
const TRANSLATIONS: Array<[RegExp, string]> = [
  [/\bcontroleurs? de vol\b/g, 'flight controller'],
  [/\bvluchtcontrollers?\b/g, 'flight controller'],
  [/\bvluchtcomputers?\b/g, 'flight controller'],
  [/\bmotoren\b/g, 'motor'],
  [/\bmoteurs?\b/g, 'motor'],
  [/\bontvangers?\b/g, 'receiver'],
  [/\brecepteurs?\b/g, 'receiver'],
  [/\bchassis\b/g, 'frame'],
  [/\bregelaars?\b/g, 'esc'],
  [/\bvariateurs?\b/g, 'esc'],
  [/\bantennes?\b/g, 'antenna'],
  [/\bhelices?\b/g, 'propeller'],
  [/\b(?:schroef|schroeven|vis)\b/g, 'screw'],
  [/\b(?:armen|bras)\b/g, 'arm'],
  [/\b(?:accubanden?|batterijbanden?|sangles?)\b/g, 'strap'],
  [/\bcondensat(?:or|oren|eurs?)\b/g, 'capacitor'],
];

/** A normalised term with its Dutch and French part words in English. */
export function translate(term: string): string {
  return TRANSLATIONS.reduce((t, [re, en]) => t.replace(re, en), term);
}

/**
 * A term as search words: normalised, translated, sizes joined, a plural read
 * as its singular ("props", "arms"), and the radio bands buyers type ("868",
 * "915 MHz", "900mhz") read as the spec tables' own word for them, "sub-GHz".
 */
export function termWords(term: string): string[] {
  return sizes(translate(normalise(term)))
    .replace(/\bkv\s*(\d+)\b/g, '$1kv')
    .replace(/\b(?:868|915|900)\s*(?:mhz)?\b/g, 'sub-ghz')
    .split(/\s+/)
    .map((word) => word.replace(/^(?!elrs$|sbus$)([a-z]{3,})s$/, '$1'))
    .filter(Boolean);
}

/** The term as one string for the "no such thing here" help patterns. */
export function helpText(term: string): string {
  return sizes(translate(normalise(term)));
}

/** What the search reads of a browse card. */
export type SearchCard = {
  title: string;
  product: Pick<ProductCardFragment, 'title' | 'handle' | 'productType'>;
  /** Other names that find the card: its build size ("3-inch") and the
   *  `aliases` in its product file. */
  aliases?: string[];
};

export function matchesTerm(haystack: string, term: string): boolean {
  const words = termWords(term);
  if (!words.length) return true;
  const hay = sizes(normalise(haystack));
  return words.every((w) => hay.includes(w));
}

/** The words that name what a card is: its product, handle and family. */
function familyTextOf(product: SearchCard['product']): string {
  return sizes(
    normalise(
      [
        product.title,
        product.handle,
        product.productType,
        PRODUCT_CONTENT[product.handle]?.family,
      ]
        .filter(Boolean)
        .join(' '),
    ),
  );
}

/** The names of the card itself: its title and the model's other names. */
const ownNames = (card: SearchCard) => sizes(normalise([card.title, ...(card.aliases ?? [])].join(' ')));

/**
 * The cards a term keeps: every word is in the card's search text, and a word
 * that names a product family ("motor", "esc", "receiver") keeps only the
 * cards of that family: "5 inch motor" lists the 5" motor, not the ESC whose
 * spec table mentions a motor and a 5" frame. Words that name no family
 * (sizes, specs such as "BEC") narrow nothing.
 */
export function searchCards<T extends SearchCard & {searchText: string}>(cards: T[], term: string): T[] {
  const list = cards.filter((c) => matchesTerm([c.searchText, ...(c.aliases ?? [])].join(' '), term));
  const familyWords = termWords(term).filter((w) => list.some((c) => familyTextOf(c.product).includes(w)));
  if (!familyWords.length) return list;
  return list.filter((c) => {
    const own = `${ownNames(c)} ${familyTextOf(c.product)}`;
    return familyWords.every((w) => own.includes(w));
  });
}

/**
 * How well a card answers the search term, lower is better: the card's own
 * name equal to the term, then every word in its name, then every word in
 * its handle or family, then a match on specs and keywords only. Searching
 * "OpenRX" or "receiver" lists the receivers before the flight controller
 * whose spec table mentions a receiver.
 */
export function termRelevance(card: SearchCard, term: string): number {
  const words = termWords(term);
  if (!words.length) return 0;
  if (sizes(normalise(card.title)) === words.join(' ')) return 0;
  const names = ownNames(card);
  if (words.every((w) => names.includes(w))) return 1;
  const family = familyTextOf(card.product);
  if (words.every((w) => names.includes(w) || family.includes(w))) return 2;
  return 3;
}

/** A tier's spec values: the shared table with the tier's rows replacing
 *  (or, when null, removing) the shared row of the same key, so a 20x20 card
 *  does not match on the 30x30 board's mount pattern. */
function tierSpecValues(
  base: Array<[string, string]>,
  overrides: Array<[string, string | null]> | undefined,
): string[] {
  const table = new Map<string, string | null>(base);
  for (const [k, v] of overrides ?? []) table.set(k, v);
  // Label and value both, so "BEC" or "telemetry" finds the boards that
  // list one. A row whose value is "None" is not a match for its label.
  return [...table.entries()].flatMap(([k, v]) =>
    v && !/^none$/i.test(v.trim()) ? [k, v] : [],
  );
}

/** What a card is searched on: names, family, firmware, keywords and spec rows. */
export function searchTextFor(p: SearchCard['product'], value = '', second?: string): string {
  const content = PRODUCT_CONTENT[p.handle];
  const tier = value ? content?.variants?.[value] : undefined;
  // A labelled tier is searched by its label only.
  return [
    p.title,
    tier?.label ? '' : value,
    tier?.label,
    second && tier?.bySecond?.[second]?.name,
    p.handle,
    p.productType,
    content?.family,
    content?.firmware?.project,
    ...(content?.keywords ?? ACCESSORY_SPECS[p.handle]?.keywords ?? []),
    ...(tier?.keywords ?? []),
    ...tierSpecValues(content ? columnSpecs(content, tier ? value : '', second) : [], undefined),
  ]
    .filter(Boolean)
    .join(' ');
}
