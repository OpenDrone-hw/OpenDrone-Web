import {useRef, useState} from 'react';
import type {ChapterConfig, ChapterEntry, ChapterType} from '~/lib/chapters';
import {useStudio} from './files';
import {Preview} from './Preview';

/**
 * The Chapters tab: add, remove, reorder and rename the sections of a product
 * page.
 *
 * The page beside it follows every move. A chapter can be switched off instead
 * of deleted, so undoing a decision does not mean re-authoring it.
 *
 * Most types are backed by real components and cannot be created from nothing:
 * a second Teardown would have no board to draw. `prose` is the type that can
 * be added freely, which is what "add a chapter" means in practice.
 */

const FILE = 'content/chapters.json';

/** The titles the page itself uses (content/copy/product-chrome.json). */
const LABELS: Record<ChapterType, string> = {
  whatIsThis: 'What does this do?',
  openSource: 'Open Source',
  teardown: 'Teardown',
  specs: 'Specs',
  testing: 'Testing',
  inTheBox: 'In the box',
  firmware: 'Firmware',
  contributors: 'Contributors',
  reviews: 'Reviews',
  build: 'What you need to fly',
  prose: 'Free text',
};

/**
 * Types that exist once per page at most. Adding a second one would render an
 * empty duplicate, because the data behind them is singular.
 */
const SINGLETON = (Object.keys(LABELS) as ChapterType[]).filter((t) => t !== 'prose');

/** Why a chapter might show nothing even when it is switched on. */
const CAVEATS: Partial<Record<ChapterType, string>> = {
  whatIsThis: 'Needs a whatIsThis block in the product file.',
  contributors: 'Fills itself from GitHub. Nothing to write here.',
  reviews: 'Appears only once the catalog carries published ratings for a product.',
  teardown: 'Needs board art or a frame viewer for this product.',
  firmware: 'Hidden on bundles and on products not yet for sale.',
  testing: 'Only on products with a featured figure in public/testing/index.json.',
  build: 'Only on parts listed in content/builds.json, and not while the product is coming soon.',
};

/** A fresh id that cannot collide with one already in the list. */
function newId(type: ChapterType, list: ChapterEntry[]): string {
  const base = type === 'prose' ? 'text' : type;
  let n = 1;
  let id = base;
  while (list.some((e) => e.id === id)) id = `${base}-${++n}`;
  return id;
}

export function StudioChapters() {
  const {store} = useStudio();
  const frame = useRef<HTMLIFrameElement>(null);
  const handles = Object.keys(store.files)
    .map((f) => /^content\/products\/([\w-]+)\.json$/.exec(f)?.[1])
    .filter((h): h is string => Boolean(h) && h !== '_fallback');
  const [handle, setHandle] = useState<string>(handles[0] ?? '');
  const [drag, setDrag] = useState<number | null>(null);

  /**
   * The list being edited. A product with no override edits the default, which
   * is what you want most of the time: one change, every product. Choosing
   * "just this product" forks a copy.
   */
  const [scope, setScope] = useState<'default' | 'product'>('default');
  const config = JSON.parse(store.files[FILE]!.text) as ChapterConfig;
  const list = (scope === 'product' ? config.products?.[handle] : undefined) ?? config.default;
  const put = (next: ChapterConfig) => store.edit(FILE, `${JSON.stringify(next, null, 2)}\n`);
  const write = (next: ChapterEntry[]) =>
    put(scope === 'product' ? {...config, products: {...config.products, [handle]: next}} : {...config, default: next});

  const move = (from: number, to: number) => {
    if (to < 0 || to >= list.length || from === to) return;
    const next = [...list];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    write(next);
  };

  const toggle = (i: number) =>
    write(list.map((e, j) => (j === i ? {...e, enabled: e.enabled === false} : e)));

  const rename = (i: number, title: string) =>
    write(
      list.map((e, j) =>
        // An empty box means "use the built-in title", not "no title".
        j === i ? {...e, title: title.trim() ? title : undefined} : e,
      ),
    );

  const say = (i: number, text: string) => write(list.map((e, j) => (j === i ? {...e, text} : e)));

  const remove = (i: number) => write(list.filter((_, j) => j !== i));

  const add = (type: ChapterType) =>
    write([...list, {id: newId(type, list), type, ...(type === 'prose' ? {title: '', text: ''} : {})}]);

  const dropProductOverride = () => {
    const {[handle]: _drop, ...rest} = config.products ?? {};
    put(Object.keys(rest).length ? {...config, products: rest} : {default: config.default});
    setScope('default');
  };

  const hasOverride = Boolean(config.products?.[handle]);
  return (
    <div className="studio-tokens">
      <div className="studio-token-list">
        <p className="studio-token-note">
          Drag a chapter or use the arrows. One that is off keeps its words.
        </p>

        <h2>Product</h2>
        <select
          className="studio-select"
          value={handle}
          onChange={(e) => setHandle(e.target.value)}
        >
          {handles.map((h) => (
            <option key={h} value={h}>
              {h}
            </option>
          ))}
        </select>

        <h2>Applies to</h2>
        <div className="studio-scope">
          <button
            type="button"
            className={scope === 'default' ? 'is-on' : undefined}
            onClick={() => setScope('default')}
          >
            Every product
          </button>
          <button
            type="button"
            className={scope === 'product' ? 'is-on' : undefined}
            onClick={() => setScope('product')}
          >
            Just {handle}
          </button>
        </div>
        {scope === 'product' && hasOverride ? (
          <button type="button" className="studio-undo" onClick={dropProductOverride}>
            Drop this product&rsquo;s own order
          </button>
        ) : null}
        {scope === 'product' && !hasOverride ? (
          <p className="studio-token-note">
            This product follows the shared order. Changing anything here gives
            it its own copy.
          </p>
        ) : null}

        <h2>Chapters</h2>
        <ol className="studio-chapters">
          {list.map((e, i) => {
            const on = e.enabled !== false;
            return (
              <li
                key={e.id}
                className={`studio-chapter${on ? '' : ' is-off'}${
                  drag === i ? ' is-dragging' : ''
                }`}
                draggable
                onDragStart={() => setDrag(i)}
                onDragEnd={() => setDrag(null)}
                onDragOver={(ev) => ev.preventDefault()}
                onDrop={(ev) => {
                  ev.preventDefault();
                  if (drag !== null) move(drag, i);
                  setDrag(null);
                }}
              >
                <div className="studio-chapter-main">
                  <input
                    type="text"
                    value={e.title ?? ''}
                    placeholder={LABELS[e.type]}
                    aria-label={`${LABELS[e.type]} title`}
                    onChange={(ev) => rename(i, ev.target.value)}
                  />
                  <span className="studio-chapter-type">
                    {LABELS[e.type]}
                    {CAVEATS[e.type] ? ` · ${CAVEATS[e.type]}` : ''}
                  </span>
                  {e.type === 'prose' ? (
                    <textarea value={e.text ?? ''} onChange={(ev) => say(i, ev.target.value)} placeholder="Its words. An empty line starts a new paragraph." aria-label="Words of this chapter" />
                  ) : null}
                </div>
                <div className="studio-chapter-btns">
                  <button type="button" title="Move up" onClick={() => move(i, i - 1)}>
                    ↑
                  </button>
                  <button type="button" title="Move down" onClick={() => move(i, i + 1)}>
                    ↓
                  </button>
                  <button
                    type="button"
                    title={on ? 'Hide this chapter' : 'Show this chapter'}
                    onClick={() => toggle(i)}
                  >
                    {on ? '◉' : '○'}
                  </button>
                  <button type="button" title="Remove" onClick={() => remove(i)}>
                    ✕
                  </button>
                </div>
              </li>
            );
          })}
        </ol>

        <h2>Add a chapter</h2>
        <div className="studio-add">
          <button type="button" onClick={() => add('prose')}>
            + Free text
          </button>
          {SINGLETON.filter((t) => !list.some((e) => e.type === t)).map((t) => (
            <button key={t} type="button" onClick={() => add(t)}>
              + {LABELS[t]}
            </button>
          ))}
        </div>
      </div>

      <Preview route={`/products/${handle}`} frame={frame} />
    </div>
  );
}
