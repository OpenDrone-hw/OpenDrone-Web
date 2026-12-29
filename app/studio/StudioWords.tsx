import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {inWords, leafLabel, rowsOf, spans, wordsIn} from './leaves';
import {buildIndex, find, like, plain, type Index, type Spot} from './match';
import {PREVIEW_CSS} from './studio-css';
import {Preview} from './Preview';
import {useStudio} from './files';

/**
 * The Words tab: the site on one side, its texts on the other. A click on a
 * text in the page opens it, a text picked from the list is shown in the page.
 */

const nameOf = (file: string) => file.replace(/^.*\/|\.json$/g, '');
/** The page a file is for and what to call it; no page for texts that stand on many. */
function pageOf(file: string, text: string): {file: string; title: string; route: string | null} {
  const {$route, $title, name} = JSON.parse(text) as {$route?: string; $title?: string; name?: string};
  const product = file.includes('/products/');
  return {file, title: $title ?? (product && name ? name : nameOf(file)), route: $route ?? (product ? `/products/${nameOf(file)}` : null)};
}

/** What to know about a text before changing it. */
const NOTES: Record<string, string> = {
  'content/copy/site.json announcement': 'One line on top of every page. About 38 letters fit on a phone. Empty: the bar says what is in stock.',
  'content/copy/site.json announcement_link': 'The page it opens, such as /newsletter. Empty: no link.',
  'content/copy/site.json announcement_until': 'Its last day, such as 2027-01-31. Empty: until you take the line away.',
};
/** Products whose spec rows `npm run sync:specs` copies from the README of the board. */
const FROM_README = /^content\/products\/(openesc|openfc-lite|openrx)\.json (variants\.[^.]+\.)?specs\./;

/** The longest text in an element that says something before or after it: "You see: the drive is gone". */
function part(el: HTMLElement, index: Index, near: string[]): {el: HTMLElement; spots: Spot[]; length: number} | null {
  const nodes = [...el.childNodes];
  if (nodes.length < 2 || nodes.length > 12) return null;
  let best: ReturnType<typeof part> = null;
  for (let from = 0; from < nodes.length; from++) {
    for (let to = from + 1; to <= nodes.length; to++) {
      const run = nodes.slice(from, to);
      const text = run.map((n) => n.textContent).join('');
      if (!run.some((n) => n.nodeType === Node.TEXT_NODE && n.nodeValue?.trim()) || text.length <= (best?.length ?? 3)) continue;
      const spots = find(index, text, near);
      if (spots.length) best = {el, spots, length: text.length};
    }
  }
  return best;
}

export function StudioWords({file, path}: {file?: string; path?: string}) {
  const {store, open} = useStudio();
  const {files} = store;
  const frame = useRef<HTMLIFrameElement>(null);
  const [route, setRoute] = useState(() => (file && files[file] ? pageOf(file, files[file].text).route : null) ?? '/');
  const [query, setQuery] = useState('');
  const [browse, setBrowse] = useState(false);
  const [seen, setSeen] = useState<Spot[]>([]);
  const [picks, setPicks] = useState<{words: string; spots: Spot[]} | null>(null);

  /** The files with a page, by the way they are listed. */
  const lists = useMemo(() => {
    const names = Object.keys(files).filter((f) => /^content\/(copy|products|guides)\//.test(f) && !f.includes('/_'));
    const all = names.map((f) => pageOf(f, files[f]!.text));
    const shared = (i: (typeof all)[number]) => !i.route || i.file.endsWith('/product-chrome.json');
    return {
      all,
      groups: [
        {title: 'Pages', items: all.filter((i) => i.file.includes('/copy/') && !shared(i))},
        {title: 'Products', items: all.filter((i) => i.file.includes('/products/'))},
        {title: 'Guides', items: all.filter((i) => i.file.includes('/guides/'))},
        {title: 'On many pages', items: all.filter(shared)},
      ],
    };
  }, [files]);

  const index = useMemo(() => buildIndex(files), [files]);
  const own = useMemo(() => {
    const at = lists.all.filter((i) => i.route === route).map((i) => i.file).sort((a, b) => Number(a.includes('/copy/')) - Number(b.includes('/copy/')));
    return route.startsWith('/products/') ? [...new Set([...at, 'content/copy/product-chrome.json'])] : at;
  }, [lists, route]);

  // The page in the frame decides what is listed, and a file picked from the list decides the page.
  // A text clicked in the page stays on it, also when its words stand in the file of another page.
  const current = file ?? own[0] ?? 'content/copy/home.json';
  const clicked = useRef(false);
  useEffect(() => {
    if (clicked.current) {
      clicked.current = false;
      return;
    }
    const to = lists.all.find((i) => i.file === file)?.route;
    if (to && !(file === 'content/copy/product-chrome.json' && route.startsWith('/products/'))) setRoute(to);
    // Only when another file is opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file]);

  /* ---- the page in the frame ---- */
  const marks = useRef(new Map<HTMLElement, Spot[]>());
  const latest = useRef({index, own, browse, path, current});
  latest.current = {index, own, browse, path, current};

  const scan = useCallback(() => {
    const doc = frame.current?.contentDocument;
    if (!doc?.body) return;
    const {index: words, own: near} = latest.current;
    for (const el of marks.current.keys()) el.classList.remove('studio-editable');
    marks.current.clear();
    const mark = (el: HTMLElement, spots: Spot[]) => {
      marks.current.set(el, spots);
      el.classList.add('studio-editable');
    };
    for (const el of doc.querySelectorAll<HTMLElement>('[data-edit]')) {
      const id = el.dataset.edit!;
      const [name, key] = [id.slice(0, id.indexOf('.')), id.slice(id.indexOf('.') + 1)];
      const f = [`content/copy/${name}.json`, `content/products/${name}.json`].find((candidate) => candidate in store.files);
      if (f) mark(el, [{file: f, path: key}]);
    }
    const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const parent = walker.currentNode.parentElement;
      if (!parent || !walker.currentNode.nodeValue?.trim() || parent.closest('script, style, noscript, .studio-editable')) continue;
      // The words may run over a link or a strong word: the longest text that is one in a file.
      let best: {el: HTMLElement; spots: Spot[]; length: number} | null = null;
      for (let el: HTMLElement | null = parent, up = 0; el && el !== doc.body && up < 4; el = el.parentElement, up++) {
        const text = el.textContent ?? '';
        // A box around several texts has no words of its own.
        const says = el === parent || [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.nodeValue?.trim());
        if (!says || text.length > 2000) continue;
        const spots = find(words, text, near);
        if (spots.length) best = {el, spots, length: text.length};
        else if (!best) best = part(el, words, near);
      }
      if (best) mark(best.el, best.spots);
    }
    // In the order of the page, so the list beside it reads the same way.
    const spots = [...marks.current].sort(([a], [b]) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1)).flatMap(([, s]) => s.slice(0, 1));
    setSeen(spots);
  }, [store]);

  const show = useCallback(() => {
    const {current: f, path: p} = latest.current;
    let shown = false;
    for (const [el, spots] of marks.current) {
      const on = spots.some((s) => s.file === f && s.path === p);
      el.classList.toggle('studio-picked', on);
      if (on && !shown) {
        shown = true;
        const at = el.getBoundingClientRect();
        const height = el.ownerDocument.defaultView?.innerHeight ?? 0;
        if (at.top < 60 || at.bottom > height) el.scrollIntoView({block: 'center'});
      }
    }
  }, []);

  const observer = useRef<MutationObserver | null>(null);
  const wired = useRef<Document | null>(null);
  const wire = useCallback(() => {
    const page = frame.current?.contentWindow;
    const doc = frame.current?.contentDocument;
    if (!page || !doc?.body || doc.URL === 'about:blank' || wired.current === doc) return;
    wired.current = doc;
    // The highlight rules have to live in the page itself: a style of the
    // studio does not reach into the frame.
    const style = doc.createElement('style');
    style.textContent = PREVIEW_CSS;
    doc.head.appendChild(style);
    doc.body.classList.add('studio-preview');

    doc.addEventListener(
      'click',
      (ev) => {
        const {browse: following, index: words, own: near} = latest.current;
        const target = ev.target as HTMLElement;
        if (following || !target.closest) return;
        ev.preventDefault();
        ev.stopPropagation();
        const el = target.closest<HTMLElement>('.studio-editable');
        const text = ((el ?? target).textContent ?? '').trim();
        const marked = el ? marks.current.get(el) : undefined;
        const spots = marked ?? (text && text.length < 300 ? like(words, text, near) : []);
        setPicks({words: text.slice(0, 120), spots});
        clicked.current = spots.length > 0 && spots[0].file !== latest.current.current;
        open({tab: 'words', ...(spots.length ? spots[0] : {file: latest.current.current})});
      },
      true,
    );

    // Links in the page change its address without a load.
    let address = '';
    let soon: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      if (page.location.pathname !== address) {
        address = page.location.pathname;
        setRoute(address);
      }
      scan();
    };
    observer.current?.disconnect();
    // The hero changes its page all the time: look at most four times a second.
    observer.current = new MutationObserver(() => {
      soon ??= setTimeout(() => {
        soon = undefined;
        look();
      }, 250);
    });
    observer.current.observe(doc.body, {childList: true, subtree: true, characterData: true});
    look();
    show();
  }, [open, scan, show]);
  useEffect(() => {
    // A page can be read long before its last picture is in, and only then is it loaded.
    let ready = 0;
    const timer = setInterval(() => {
      const doc = frame.current?.contentDocument;
      if (!doc || doc === wired.current || doc.readyState === 'loading') ready = 0;
      else if (++ready > 2) wire();
    }, 200);
    return () => {
      clearInterval(timer);
      observer.current?.disconnect();
    };
  }, [wire]);

  // Another page or other words: what can be clicked changes with it.
  useEffect(() => {
    scan();
    show();
  }, [index, own, scan, show]);
  // Another page in the frame: its own file comes in the list. Not when the tab
  // opens: a text that stands on every page has no page of its own.
  const shownRoute = useRef(route);
  useEffect(() => {
    if (shownRoute.current === route) return;
    shownRoute.current = route;
    if (own[0] && !own.includes(current)) open({tab: 'words', file: own[0]});
    // Only when the page changes; a file picked by hand stays.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route]);
  useEffect(() => {
    show();
    document.querySelector('.studio-keys .is-on')?.scrollIntoView({block: 'nearest'});
  }, [current, path, show]);

  /* ---- the list ---- */
  const leaves = useMemo(() => wordsIn(files[current]?.text ?? '{}'), [files, current]);
  const here = useMemo(() => {
    const paths = seen.filter((s) => s.file === current).map((s) => s.path);
    const order = new Map(paths.map((p, i) => [p, i]));
    return {on: leaves.filter((l) => order.has(l.path)).sort((a, b) => order.get(a.path)! - order.get(b.path)!), off: leaves.filter((l) => !order.has(l.path))};
  }, [leaves, seen, current]);
  const found = useMemo(() => {
    const words = query.trim().toLowerCase();
    return words.length < 2 ? null : index.all.filter((l) => l.plain.toLowerCase().includes(words)).slice(0, 60);
  }, [index, query]);
  const titleOf = (f: string) => lists.all.find((i) => i.file === f)?.title ?? f.replace(/^content\/|\.json$/g, '');

  const row = (spot: Spot & {value: string}, label: string) => (
    <li key={`${spot.file} ${spot.path}`}>
      <button
        type="button"
        className={spot.file === current && spot.path === path ? 'is-on' : undefined}
        onClick={() => {
          setPicks(null);
          open({tab: 'words', file: spot.file, path: spot.path});
        }}
      >
        <span className="studio-peek">{spot.value || '(empty)'}</span>
        <span className="studio-key">{label}</span>
      </button>
    </li>
  );

  return (
    <div className="studio-grid">
      <aside className="studio-rail">
        <input className="studio-search" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a text on the site" aria-label="Find a text on the site" />
        {found ? (
          <>
            <h2>{found.length === 60 ? 'The first 60' : found.length} found</h2>
            <ul className="studio-keys">{found.map((l) => row(l, titleOf(l.file)))}</ul>
          </>
        ) : (
          <>
            <select className="studio-select" value={current} onChange={(e) => open({tab: 'words', file: e.target.value})} aria-label="Page">
              {lists.groups.map((group) => (
                <optgroup key={group.title} label={group.title}>
                  {group.items.map((i) => (
                    <option key={i.file} value={i.file}>
                      {i.title}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            <h2>On the page now</h2>
            <ul className="studio-keys">{here.on.map((l) => row({...l, file: current}, leafLabel(l.path, files[current]!.text)))}</ul>
            {here.off.length ? (
              <details>
                <summary>Not on the page now ({here.off.length})</summary>
                <ul className="studio-keys">{here.off.map((l) => row({...l, file: current}, leafLabel(l.path, files[current]!.text)))}</ul>
              </details>
            ) : null}
          </>
        )}
      </aside>

      <Preview route={route} frame={frame} onLoad={wire}>
        <span className="studio-scope">
          <button type="button" className={browse ? undefined : 'is-on'} onClick={() => setBrowse(false)}>
            Edit
          </button>
          <button type="button" className={browse ? 'is-on' : undefined} onClick={() => setBrowse(true)} title="Links and buttons in the page work">
            Browse
          </button>
        </span>
      </Preview>

      <aside className="studio-inspector">
        {picks && !picks.spots.length ? (
          <p className="studio-empty">
            &ldquo;{picks.words}&rdquo; is not one of the texts here. Products, news and reviews come from Shopify, releases and test results from GitHub.
          </p>
        ) : null}
        {picks && picks.spots.length > 1 ? (
          <>
            <h2>These words stand in {picks.spots.length} places</h2>
            <ul className="studio-keys">{picks.spots.map((s) => row({...s, value: inWords(spans(files[s.file]!.text).get(s.path)?.value)}, `${titleOf(s.file)}: ${leafLabel(s.path, files[s.file]!.text)}`))}</ul>
          </>
        ) : null}
        {path !== undefined && files[current] ? <Text key={`${current} ${path}`} file={current} path={path} title={titleOf(current)} shown={picks?.words} /> : picks ? null : <p className="studio-empty">Click a text in the page.</p>}
      </aside>
    </div>
  );
}

function Text({file, path, title, shown}: {file: string; path: string; title: string; shown?: string}) {
  const {store, open} = useStudio();
  const {text, base} = store.files[file]!;
  const value = spans(text).get(path)?.value;
  // Said once, when it is opened: a spec the page writes shorter.
  const [shorter] = useState(shown !== undefined && path.includes('specs') && typeof value === 'string' && plain(shown) !== plain(value));
  if (typeof value !== 'string') return <p className="studio-empty">This text is gone.</p>;
  const was = base ? spans(base).get(path)?.value : undefined;
  const note = NOTES[`${file} ${path}`] ?? (/\{\w+\}/.test(value) ? 'The shop fills in what stands in { }: leave that as it is.' : null);
  const inBox = /(^|\.)inTheBox\./.test(path);
  const repo = FROM_README.test(`${file} ${path}`) ? (JSON.parse(text) as {repoUrl?: string}).repoUrl : null;

  /** Change the rows of a list and stay on the row that was moved. */
  const rows = (list: string, index: number, to: number | 'copy' | 'remove') => {
    const items = [...(spans(text).get(list)!.value as unknown[])];
    const [item] = items.splice(index, 1);
    if (to === 'copy') items.splice(index, 0, item, item);
    else if (to !== 'remove') items.splice(to, 0, item);
    store.set(file, list, items);
    const next = to === 'copy' ? index + 1 : to;
    open({tab: 'words', file, path: next === 'remove' ? undefined : `${list}.${next}${path.slice(`${list}.${index}`.length)}`});
  };

  return (
    <>
      <h2>{title}</h2>
      <p className="studio-hint">{leafLabel(path, text)}</p>
      <textarea value={value} onChange={(e) => store.set(file, path, e.target.value)} spellCheck aria-label={path} />
      {shorter ? <p className="studio-hint">The page shows it as &ldquo;{shown}&rdquo;.</p> : null}
      {note ? <p className="studio-hint">{note}</p> : null}
      {repo ? (
        <p className="studio-hint">
          This row is copied from the <a href={`${repo}#specifications`} target="_blank" rel="noreferrer">README of the board</a>. Change it there too, or the next copy puts the old one back.
        </p>
      ) : null}
      {typeof was === 'string' && was !== value ? (
        <>
          <h2>In the shop</h2>
          <p className="studio-was">{was || '(empty)'}</p>
          <button type="button" className="studio-undo" onClick={() => store.set(file, path, was)}>
            Undo
          </button>
        </>
      ) : null}
      {inBox ? <p className="studio-hint">The picture of the box points at these rows by their number. Adding, moving or taking out a row goes together with the picture.</p> : null}
      {inBox ? null : rowsOf(text, path).map(({list, index, length}) => (
        <div key={list} className="studio-rows">
          <span>
            {leafLabel(list, text)}: {index + 1} of {length}
          </span>
          <button type="button" disabled={index === 0} onClick={() => rows(list, index, index - 1)} title="Move up">↑</button>
          <button type="button" disabled={index === length - 1} onClick={() => rows(list, index, index + 1)} title="Move down">↓</button>
          <button type="button" onClick={() => rows(list, index, 'copy')} title="Add a copy under it">+</button>
          <button type="button" disabled={length === 1} onClick={() => rows(list, index, 'remove')} title="Take it out">✕</button>
        </div>
      ))}
    </>
  );
}
