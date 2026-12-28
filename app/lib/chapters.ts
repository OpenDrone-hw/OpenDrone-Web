/**
 * Product-page chapters, as data.
 *
 * Today the eight chapters are hand-written JSX in a fixed order, and
 * `computeChapterNumbers` walks the same predicates in a parallel function
 * whose own comment says "keep the two in step". Nothing enforced that. This
 * module replaces both: one ordered list is the single source of truth for
 * what renders, in what order, and therefore what number each chapter gets.
 * Numbering cannot drift from rendering because it is derived from the same
 * array the renderer walks.
 *
 * What is honestly possible here, and what is not.
 *
 * Most chapters are not generic content. The teardown alone drives about a
 * third of the product route: hover highlighting, pin grouping, a mobile part
 * tour, board preloading and animation timing. Contributors and Reviews have no
 * authorable content at all, being gated by the GitHub API and by Shopify
 * metafields. Pretending those could be expressed as "title, prose, image"
 * blocks would mean rebuilding them as something worse.
 *
 * So chapters are TYPED, and each type is backed by a real component. The data
 * controls which chapters exist, their order, whether each is on, and its
 * title. It does not control how a chapter draws itself. The one exception is
 * `prose`, a genuinely generic type the maintainer can add as many of as they like, whose
 * whole content is its `title` and `text`.
 *
 * The list is `content/chapters.json`, edited in the studio. Its order is the
 * argument a page makes: what this part even is, then the buying facts (specs,
 * what is in the box), then what the board is published as, what it is made of,
 * what it measures, then who built it.
 */

import config from '../../content/chapters.json' with {type: 'json'};

/**
 * The chapter kinds the product route knows how to draw.
 *
 * Adding one means writing a component; this list is not user-extensible, and
 * that is the point. `prose` is the escape hatch for "I just want to say
 * something here", which is what "add a chapter" means in practice.
 */
export const CHAPTER_TYPES = [
  'whatIsThis',
  'openSource',
  'teardown',
  'specs',
  'testing',
  'inTheBox',
  'firmware',
  'contributors',
  'reviews',
  'build',
  'prose',
] as const;

export type ChapterType = (typeof CHAPTER_TYPES)[number];

export type ChapterEntry = {
  /**
   * Stable identity, unique within a product's list. Not the type: a page can
   * hold several `prose` chapters, and reordering must not renumber the wrong
   * one. Also what the studio drags around.
   */
  id: string;
  type: ChapterType;
  /**
   * Off, but not deleted. Hiding a chapter keeps its data, so turning it back
   * on is one click rather than a re-migration. Absent means on.
   */
  enabled?: boolean;
  /**
   * Overrides the type's built-in title. Titles were per-type constants baked
   * into the route; this makes them per-product without forcing every product
   * to restate them.
   */
  title?: string;
  /** The words of a `prose` chapter; a blank line starts a new paragraph. */
  text?: string;
};

export type ChapterConfig = {
  /** Applies to every product that has no entry in `products`. */
  default: ChapterEntry[];
  /** Per-handle override of the whole list. */
  products?: Record<string, ChapterEntry[]>;
};

/**
 * What is wrong with a chapter file, or null. The studio asks this before it
 * writes one and a test asks it of the committed file, so a page never has to
 * guess what a broken list meant.
 */
export function chapterProblem(config: ChapterConfig): string | null {
  for (const [name, list] of Object.entries({default: config.default, ...config.products})) {
    if (!Array.isArray(list) || list.length === 0) return `"${name}" has no chapters`;
    const seen = new Set<string>();
    for (const e of list) {
      if (!CHAPTER_TYPES.includes(e?.type)) return `"${name}": ${e?.type} is not a kind of chapter`;
      // Two rows with one id would make drag and drop move the wrong one.
      if (!e.id || seen.has(e.id)) return `"${name}": every chapter needs an id of its own (${e.id})`;
      seen.add(e.id);
    }
  }
  return null;
}

const CONFIG = config as ChapterConfig;

/** The chapter list for a product, before presence rules are applied. */
export function chaptersFor(handle: string | null | undefined): ChapterEntry[] {
  return (handle ? CONFIG.products?.[handle] : undefined) ?? CONFIG.default;
}

/**
 * Resolve the list against what this product actually has.
 *
 * `present` answers "does this chapter have anything to show", and stays in the
 * route because the answers come from three places the config cannot see:
 * whether the handle has an editorial entry at all, the product's lifecycle
 * status, and Shopify review metafields.
 *
 * Returns the chapters that will render, each with its number already assigned.
 * The renderer walks exactly this, so a chapter's number is by construction the
 * position it appears in.
 */
export function resolveChapters(
  handle: string | null | undefined,
  present: (type: ChapterType, entry: ChapterEntry) => boolean,
): Array<ChapterEntry & {number: string}> {
  const out: Array<ChapterEntry & {number: string}> = [];
  let n = 1;
  for (const entry of chaptersFor(handle)) {
    if (entry.enabled === false) continue;
    if (!present(entry.type, entry)) continue;
    out.push({...entry, number: String(n++).padStart(2, '0')});
  }
  return out;
}
