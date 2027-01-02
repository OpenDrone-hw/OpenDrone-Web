/**
 * A content file as text the studio can change in place.
 *
 * Page copy is mostly `key: "string"`. Product content is not: a spec is a pair
 * inside an array, an in-the-box row is `{qty, item}`, and variants nest another
 * whole record per option. Rather than a bespoke editor per shape, the file is
 * walked to its values and each is addressed by path: `specs.3.1`,
 * `inTheBox.2.item`, `variants.20×20.specs.0.1`.
 *
 * A change replaces the characters of that one value and leaves every other
 * character of the file alone, so a pull request shows the lines that changed
 * and nothing else, whatever way the file is laid out.
 *
 * Used by the studio in the browser and by its Vite plugin (studio/).
 */

type Span = {start: number; end: number; value: unknown; depth: number};

/** The last texts looked at: a list of 500 rows asks for the same file 500 times. */
const recent = new Map<string, ReadonlyMap<string, Span>>();

/** Where every value of a JSON text stands, by path; the root is `''`. Throws on invalid JSON. */
export function spans(text: string): ReadonlyMap<string, Span> {
  const known = recent.get(text);
  if (known) return known;
  JSON.parse(text);
  const out = new Map<string, Span>();
  let i = 0;
  const space = () => {
    while (/\s/.test(text[i] ?? '')) i++;
  };
  const string = () => {
    const start = i++;
    while (text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
    i++;
    return JSON.parse(text.slice(start, i)) as string;
  };
  const walk = (path: string, depth: number): unknown => {
    space();
    const start = i;
    const at = (key: string | number) => (path ? `${path}.${key}` : String(key));
    let value: unknown;
    if (text[i] === '{' || text[i] === '[') {
      const list = text[i] === '[';
      const items: unknown[] = [];
      const record: Record<string, unknown> = {};
      i++;
      space();
      while (text[i] !== '}' && text[i] !== ']') {
        if (list) items.push(walk(at(items.length), depth + 1));
        else {
          const key = string();
          space();
          i++; // the colon
          record[key] = walk(at(key), depth + 1);
        }
        space();
        if (text[i] === ',') i++;
        space();
      }
      i++;
      value = list ? items : record;
    } else if (text[i] === '"') value = string();
    else {
      while (i < text.length && !/[\s,\]}]/.test(text[i]!)) i++;
      value = JSON.parse(text.slice(start, i));
    }
    out.set(path, {start, end: i, value, depth});
    return value;
  };
  walk('', 0);
  recent.set(text, out);
  if (recent.size > 100) recent.delete(recent.keys().next().value!);
  return out;
}

/** The text with the value at `path` replaced. The path must exist: a typo never adds a field. */
export function setAt(text: string, path: string, value: unknown): string {
  const span = spans(text).get(path);
  if (!span) throw new Error(`nothing at ${path}`);
  const json = JSON.stringify(value, null, 2).replace(/\n/g, `\n${'  '.repeat(span.depth)}`);
  return text.slice(0, span.start) + json + text.slice(span.end);
}

export type Leaf = {path: string; value: string};

/** Keys that hold an address, a file, a code or a name the code looks for: not words. */
const NOT_WORDS = new Set([
  'fileNumber', 'family', 'skus', 'status', 'statusNote', 'chain', 'logo', 'id', 'credits', 'ref', 'refs', 'box',
  'boxGroups', 'kind', 'oshwaUid', 'aliases', 'keywords', 'v', 'src', 'href', 'optionAxis', 'secondAxis',
  'secondOrder', 'placeholders', 'handle', 'matchOption', 'padsAnchor', 'revision', 'size', 'repoUrl', 'projectUrl',
]);

/** Addresses a person types: these stay in the list. */
const ADDRESSES = new Set(['announcement_link']);

/** Every text a person would edit, in file order. Numbers, other addresses and part references stay out. */
export function wordsIn(text: string): Leaf[] {
  const out: Leaf[] = [];
  for (const [path, {value}] of spans(text)) {
    if (typeof value !== 'string') continue;
    const keys = path.split('.');
    if (keys.some((k) => k.startsWith('$') || NOT_WORDS.has(k))) continue;
    if (/(^|\.)inTheBox\.\d+\.part$/.test(path)) continue; // what a box line is, for the scripts: a teardown `part` is a word
    if (/^(https?:\/\/|\/|#)\S*$/.test(value) && !ADDRESSES.has(path)) continue;
    out.push({path, value});
  }
  return out;
}

export type Change = {path: string; from: unknown; to: unknown};

/** What differs between two versions of a value, as few entries as say it. */
export function changesIn(from: unknown, to: unknown, path = ''): Change[] {
  if (JSON.stringify(from) === JSON.stringify(to)) return [];
  const both = (test: (v: unknown) => boolean) => test(from) && test(to);
  const at = (key: string | number) => (path ? `${path}.${key}` : String(key));
  if (both(Array.isArray)) {
    const a = from as unknown[];
    const b = to as unknown[];
    const sorted = (v: unknown[]) => v.map((x) => JSON.stringify(x)).sort().join();
    // A row added, removed or moved is one change of the list.
    if (a.length !== b.length || sorted(a) === sorted(b)) return [{path, from, to}];
    return a.flatMap((v, i) => changesIn(v, b[i], at(i)));
  }
  if (both((v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v))) {
    const a = from as Record<string, unknown>;
    const b = to as Record<string, unknown>;
    if (Object.keys(a).sort().join() !== Object.keys(b).sort().join()) return [{path, from, to}];
    return Object.keys(a).flatMap((k) => changesIn(a[k], b[k], at(k)));
  }
  return [{path, from, to}];
}

/** A value on one line for a list of changes: the words in it, without the JSON around them. */
export function inWords(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(inWords).join(' · ');
  if (value && typeof value === 'object') return Object.values(value).map(inWords).filter(Boolean).join(' ');
  return value === undefined ? '' : String(value);
}

/** The lists a value is a row of, inside out: `steps.2.text.0` is row 0 of `steps.2.text` and row 2 of `steps`. */
export function rowsOf(text: string, path: string): Array<{list: string; index: number; length: number}> {
  const all = spans(text);
  const keys = path.split('.');
  const out: Array<{list: string; index: number; length: number}> = [];
  for (let n = keys.length - 1; n >= 0; n--) {
    const list = keys.slice(0, n).join('.');
    const value = all.get(list)?.value;
    if (!Array.isArray(value)) continue;
    // A spec is a pair [name, value]: the row is the pair, not its half.
    const pair = value.length === 2 && value.every((v) => typeof v === 'string' || v === null) && Array.isArray(all.get(keys.slice(0, n - 1).join('.'))?.value);
    if (!pair) out.push({list, index: Number(keys[n]), length: value.length});
  }
  return out;
}

/**
 * A short name for a text: `hero_line1` is "hero line1", `steps.2.title` is
 * "steps 3, title", and a spec value has the name of its row.
 */
export function leafLabel(path: string, text: string): string {
  const keys = path.split('.');
  const row = spans(text).get(keys.slice(0, -1).join('.'))?.value;
  const pair = Array.isArray(row) && row.length === 2 && typeof row[0] === 'string' && Number.isInteger(Number(keys.at(-2)));
  const named = pair && keys.at(-1) === '1';
  const words = (named ? keys.slice(0, -2) : pair ? keys.slice(0, -1) : keys).filter((k) => k !== 'variants' && k !== 'bySecond');
  const label = words.map((k, i) => (/^\d+$/.test(k) && i > 0 ? `${Number(k) + 1}` : k.replaceAll('_', ' '))).join(', ').replace(/, (\d+)(?=,|$)/g, ' $1');
  return named ? `${label}: ${row[0] as string}` : pair ? `${label}, its name` : label;
}
