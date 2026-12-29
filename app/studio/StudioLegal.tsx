import {useRef} from 'react';
import {useStudio} from './files';
import {Preview} from './Preview';

/** The Legal tab: the legal pages in three languages, as Markdown beside the page. */

const FILE = /^app\/content\/legal\/(en|nl|fr)\/([\w-]+)\.md$/;
const LANGUAGES = {en: 'English', nl: 'Dutch', fr: 'French'} as const;

export function StudioLegal({file}: {file?: string}) {
  const {store, open} = useStudio();
  const frame = useRef<HTMLIFrameElement>(null);
  const docs = Object.keys(store.files).filter((f) => FILE.test(f));
  const current = file && docs.includes(file) ? file : docs[0]!;
  const [, language, name] = FILE.exec(current)!;
  const changed = (f: string) => store.files[f]!.text !== store.files[f]!.base;
  // The three languages say the same thing: one changed alone is easy to forget.
  const others = changed(current) ? docs.filter((f) => f !== current && f.endsWith(`/${name}.md`) && !changed(f)) : [];

  return (
    <div className="studio-grid is-pair">
      <aside className="studio-rail">
        {(Object.keys(LANGUAGES) as Array<keyof typeof LANGUAGES>).map((lang) => (
          <details key={lang} open={lang === language}>
            <summary>{LANGUAGES[lang]}</summary>
            <ul className="studio-pages">
              {docs
                .filter((f) => FILE.exec(f)![1] === lang)
                .map((f) => (
                  <li key={f}>
                    <button type="button" className={f === current ? 'is-on' : undefined} onClick={() => open({tab: 'legal', file: f})}>
                      {FILE.exec(f)![2]!.replace(/-/g, ' ')}
                    </button>
                  </li>
                ))}
            </ul>
          </details>
        ))}
      </aside>
      <div className="studio-write">
        {others.length ? (
          <p className="studio-token-note">
            Not changed yet in{' '}
            {others.map((f, i) => (
              <span key={f}>
                {i ? ' and ' : ''}
                <button type="button" onClick={() => open({tab: 'legal', file: f})}>
                  {LANGUAGES[FILE.exec(f)![1] as keyof typeof LANGUAGES]}
                </button>
              </span>
            ))}
            .
          </p>
        ) : null}
        <textarea className="studio-doc" value={store.files[current]!.text} onChange={(e) => store.edit(current, e.target.value)} spellCheck aria-label={current} />
      </div>
      <Preview route={`/${language}/${name}`} frame={frame} />
    </div>
  );
}
