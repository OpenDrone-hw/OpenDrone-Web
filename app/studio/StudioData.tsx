import {useRef} from 'react';
import {useStudio} from './files';
import {Preview} from './Preview';

/**
 * The Data tab: the files that hold numbers, dates and lists rather than
 * sentences, as they are. A text that is not valid JSON, or that the shop
 * cannot work with, waits in the editor and is not written.
 */

/** What each file is for and where to see it. */
const ABOUT: Record<string, {what: string; page: string}> = {
  preorders: {what: 'Batches: units, dates, regions. docs/selling.md explains the fields.', page: '/products/openrx'},
  builds: {what: 'The 5-inch and 3-inch build: parts, quantities, build discount.', page: '/'},
  accessories: {what: 'Specs and fit of accessories and spare parts.', page: '/products'},
  registrations: {what: 'Certifications and registrations.', page: '/recycling'},
  'us-sales': {what: 'The US shipping rate in USD. null closes US orders.', page: '/markets'},
  team: {what: 'The people on Open source.', page: '/open-source'},
  goals: {what: 'The goals on Production.', page: '/production'},
};
/** Files a script fills, so a change here would be lost, and the ones with a tab of their own. */
const ELSEWHERE = ['changes-snapshot', 'contributors', 'revisions', 'votes', 'theme', 'chapters'];

export function StudioData({file}: {file?: string}) {
  const {store, open} = useStudio();
  const frame = useRef<HTMLIFrameElement>(null);
  const names = Object.keys(store.files)
    .map((f) => /^content\/([\w-]+)\.json$/.exec(f)?.[1])
    .filter((n): n is string => Boolean(n) && !ELSEWHERE.includes(n!));
  const current = file && names.includes(file) ? file : names.includes('preorders') ? 'preorders' : names[0]!;
  const path = `content/${current}.json`;
  const {text, problem} = store.files[path]!;

  return (
    <div className="studio-grid is-pair">
      <aside className="studio-rail">
        <ul className="studio-pages">
          {names.map((n) => (
            <li key={n}>
              <button type="button" className={n === current ? 'is-on' : undefined} onClick={() => open({tab: 'data', file: n})}>
                {n.replace(/-/g, ' ')}
              </button>
            </li>
          ))}
        </ul>
      </aside>
      <div className="studio-write">
        <p className={problem ? 'studio-problem' : 'studio-token-note'}>{problem ?? ABOUT[current]?.what ?? path}</p>
        <textarea className="studio-doc" value={text} onChange={(e) => store.edit(path, e.target.value)} spellCheck={false} aria-label={path} />
      </div>
      <Preview route={ABOUT[current]?.page ?? '/'} frame={frame} />
    </div>
  );
}
