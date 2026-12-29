/**
 * OpenDrone Studio: the local editing mirror of the site.
 *
 * DEV ONLY. `app/routes.ts` excludes `**\/studio*.tsx` from a production build,
 * and the endpoint it talks to is an `apply: 'serve'` Vite plugin, so neither
 * half of this exists in the deployed worker.
 *
 * The page in the middle is not a mock of the site, it IS the site, in a frame
 * of the same origin. A change is written to its file and Vite reloads the page
 * with it. Until a pull request is merged on GitHub, nothing of it is live.
 *
 * Nothing here may import a file of `content/`: saving one would then reload
 * the studio in the middle of a sentence. The texts come from the plugin.
 */
import {useCallback, useEffect, useMemo, useState} from 'react';
import type {MetaFunction} from 'react-router';
import {StudioContext, StudioFiles, useStudio, type Place} from '~/studio/files';
import {STUDIO_CSS} from '~/studio/studio-css';
import {StudioStart} from '~/studio/StudioStart';
import {StudioWords} from '~/studio/StudioWords';
import {StudioChapters} from '~/studio/StudioChapters';
import {StudioTokens} from '~/studio/StudioTokens';
import {StudioMedia} from '~/studio/StudioMedia';
import {StudioLegal} from '~/studio/StudioLegal';
import {StudioData} from '~/studio/StudioData';
import {StudioHero} from '~/studio/StudioHero';

export const meta: MetaFunction = () => [
  {title: 'OpenDrone Studio'},
  // Belt and braces: this route cannot reach production, but if it somehow did,
  // it should not be indexable.
  {name: 'robots', content: 'noindex, nofollow'},
];

const TABS = {start: 'Start', words: 'Words', chapters: 'Chapters', data: 'Data', legal: 'Legal', design: 'Design', media: 'Pictures', hero: 'Hero'} as const;
type Tab = keyof typeof TABS;

/** The open tab, file and text stand in the address, so a reload comes back to them. */
function placeOf(hash: string): Place {
  const [tab, file, path] = hash.slice(1).split('|').map(decodeURIComponent);
  return {tab: tab && tab in TABS ? tab : 'start', file: file || undefined, path: path || undefined};
}

export default function Studio() {
  const store = useMemo(() => new StudioFiles(), []);
  const [place, setPlace] = useState<Place | null>(null);

  useEffect(() => {
    const read = () => setPlace(placeOf(window.location.hash));
    read();
    window.addEventListener('hashchange', read);
    void store.load();
    // The plugin says when a file changed on disk, here or by somebody else.
    const reload = () => void store.load();
    import.meta.hot?.on('studio:changed', reload);
    return () => {
      window.removeEventListener('hashchange', read);
      import.meta.hot?.off('studio:changed', reload);
    };
  }, [store]);

  const open = useCallback(({tab, file, path}: Place) => {
    window.location.hash = [tab, file, path].map((part) => encodeURIComponent(part ?? '')).join('|').replace(/\|+$/, '');
  }, []);
  const studio = useMemo(() => ({store, open}), [store, open]);

  return (
    <div className="studio">
      <style dangerouslySetInnerHTML={{__html: STUDIO_CSS}} />
      <StudioContext value={studio}>{place ? <Shell place={place} /> : null}</StudioContext>
    </div>
  );
}

function Shell({place}: {place: Place}) {
  const {store, open} = useStudio();
  const tab = place.tab as Tab;
  const waiting = store.waiting();
  const stuck = waiting.filter((name) => store.files[name]!.problem);
  const count = store.changes().length;

  return (
    <>
      <header className="studio-bar">
        <span className="studio-brand">
          OpenDrone <b>Studio</b>
        </span>
        <nav className="studio-tabs">
          {(Object.keys(TABS) as Tab[]).map((name) => (
            <button key={name} type="button" className={name === tab ? 'is-on' : undefined} onClick={() => open({tab: name})}>
              {TABS[name]}
            </button>
          ))}
        </nav>
        <span className="studio-status" role="status">
          {store.offline ? 'The studio is not running. What you type is kept in this browser.' : stuck.length ? 'Not saved' : waiting.length ? 'Saving…' : store.loaded ? 'Saved on this Mac' : 'Opening…'}
        </span>
        <span className="studio-actions">
          <button type="button" className={count ? 'is-primary' : undefined} onClick={() => open({tab: 'start'})}>
            {count} {count === 1 ? 'change' : 'changes'}
          </button>
        </span>
      </header>

      {stuck.map((name) => {
        const {problem, conflicts, disk} = store.files[name]!;
        const what = name.endsWith('.json') || !disk ? 'whole file as it is' : 'lines you both changed, as they are';
        return (
          <div key={name} className="studio-problem">
            <p>
              <b>{name}</b>: {problem}
            </p>
            {conflicts ? (
              <>
                {conflicts.map((c) => (
                  <dl key={c.path}>
                    <dt>Theirs</dt>
                    <dd>{c.path ? c.theirs : disk ? `the ${what} on disk` : 'the file is gone'}</dd>
                    <dt>Yours</dt>
                    <dd>{c.path ? c.mine : `the ${what} here`}</dd>
                  </dl>
                ))}
                <button type="button" onClick={() => store.settle(name, true)}>Keep yours</button>
                <button type="button" onClick={() => store.settle(name, false)}>Take theirs</button>
              </>
            ) : (
              <button type="button" onClick={() => store.edit(name, store.files[name]!.from)}>Undo</button>
            )}
          </div>
        );
      })}

      {!store.loaded ? null : tab === 'words' ? (
        <StudioWords file={place.file} path={place.path} />
      ) : tab === 'chapters' ? (
        <StudioChapters />
      ) : tab === 'data' ? (
        <StudioData file={place.file} />
      ) : tab === 'legal' ? (
        <StudioLegal file={place.file} />
      ) : tab === 'design' ? (
        <StudioTokens />
      ) : tab === 'media' ? (
        <StudioMedia />
      ) : tab === 'hero' ? (
        <StudioHero />
      ) : (
        <StudioStart />
      )}
    </>
  );
}
