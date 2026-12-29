import {useCallback, useEffect, useState} from 'react';
import {call, useStudio, type FileChange, type Place} from './files';
import {inWords, leafLabel} from './leaves';

/**
 * The first page: what can be changed where, what is changed, and the button
 * that makes a pull request of it.
 */

type PullRequest = {number: number; url: string; state: 'OPEN' | 'MERGED' | 'CLOSED'; draft: boolean; checks: 'none' | 'running' | 'red' | 'green'};
type Job = {step: string | null; failed: string[]; error: string | null; pr: PullRequest | null; merged: PullRequest | null};

const HERE: Array<{what: string; where: string; to: Place}> = [
  {what: 'Texts of every page, product and guide', where: 'Words', to: {tab: 'words', file: 'content/copy/home.json'}},
  {what: 'One line on top of every page', where: 'Words', to: {tab: 'words', file: 'content/copy/site.json', path: 'announcement'}},
  {what: 'Chapters of a product page: order, on or off, your own', where: 'Chapters', to: {tab: 'chapters'}},
  {what: 'Batches, builds, accessories, team', where: 'Data', to: {tab: 'data'}},
  {what: 'Legal pages in English, Dutch and French', where: 'Legal', to: {tab: 'legal'}},
  {what: 'Colours and sizes', where: 'Design', to: {tab: 'design'}},
  {what: 'Light and camera of the 3D drone', where: 'Hero', to: {tab: 'hero'}},
];
/** Where a change is made. */
function placeOf({file, path}: FileChange): Place {
  if (file.endsWith('.md')) return {tab: 'legal', file};
  if (/^content\/\w+\//.test(file)) return {tab: 'words', file, path};
  if (file === 'content/chapters.json') return {tab: 'chapters'};
  if (file.startsWith('public/models/')) return {tab: 'hero'};
  return file === 'content/theme.json' ? {tab: 'design'} : {tab: 'data', file: file.replace(/^content\/|\.json$/g, '')};
}
const CHECKS = {none: '', running: 'GitHub is checking it.', red: 'A check on GitHub failed.', green: 'All checks passed.'};

export function StudioStart() {
  const {store, open} = useStudio();
  const [job, setJob] = useState<Job | null>(null);
  const [title, setTitle] = useState<string | null>(null);
  const [moved, setMoved] = useState<string | null>(null);
  const [approved, setApproved] = useState('');
  const changes = store.changes();
  const waiting = store.waiting();

  const nameOf = (file: string) => {
    const text = store.files[file]?.text ?? '';
    const head = file.endsWith('.json') ? (JSON.parse(store.files[file]!.from) as {$title?: string; name?: string}) : null;
    return head?.$title ?? head?.name ?? (text ? file.replace(/^content\/|^app\/content\/|^public\/models\/|\.(json|md)$/g, '') : file);
  };
  // Taken back here, but still in the pull request.
  const takenBack = store.takenBack();
  const names = [...new Set((changes.length ? changes.map((c) => c.file) : takenBack).map(nameOf))];
  // A yes counts for the legal texts as they are now: another letter asks again.
  const legal = changes.filter((c) => c.file.startsWith('app/content/legal/'));
  const legalText = JSON.stringify(legal.map((c) => [c.file, c.to]));
  const legalYes = !legal.length || approved === legalText;
  const suggested = `Studio: ${names.slice(0, 3).join(', ')}${names.length > 3 ? ' and more' : ''}`;

  const ask = useCallback(async (path: string, body?: unknown) => {
    const {status, body: answer} = await call<Job>(path, body);
    if (status === 200) setJob(answer);
    else setJob((j) => ({step: null, failed: [], pr: j?.pr ?? null, merged: null, error: answer.error ?? `${status}`}));
    return status === 200;
  }, []);
  const busy = Boolean(job?.step);
  useEffect(() => {
    if (!store.own) return;
    void ask('/pull-request');
    const timer = setInterval(() => void ask('/pull-request'), busy ? 1000 : 20_000);
    return () => clearInterval(timer);
  }, [ask, busy, store.own]);
  // Sent, or on a newer shop: what counts as changed is another list now.
  useEffect(() => {
    if (!busy) void store.load();
  }, [busy, store]);

  const pr = job?.pr;
  const inPr = pr?.state === 'OPEN';
  const make = (draft: boolean) => {
    setMoved(null);
    void ask('/pull-request', {title: title ?? suggested, draft, approved: legalYes ? Object.fromEntries(legal.map((c) => [c.file, c.to])) : {}});
  };

  const lines = (c: FileChange): Array<[string, string]> => {
    if (Array.isArray(c.from) && Array.isArray(c.to)) {
      const [from, to] = [c.from, c.to].map((list) => list.map(inWords));
      const [gone, added] = [from!.filter((x) => !to!.includes(x)), to!.filter((x, i) => !from!.includes(x) || to!.indexOf(x) !== i)];
      return gone.length || added.length ? [[gone.join('\n'), added.join('\n')]] : [['', 'In another order']];
    }
    if (c.path === '' && !c.file.endsWith('.json')) {
      const [from, to] = [c.from, c.to].map((t) => (t as string).split('\n'));
      return [[from!.filter((x) => !to!.includes(x)).join('\n'), to!.filter((x) => !from!.includes(x)).join('\n')]];
    }
    return [[inWords(c.from), inWords(c.to)]];
  };

  return (
    <div className="studio-start">
      <section>
        <h1>What you can change here</h1>
        <table>
          <tbody>
            {HERE.map((h) => (
              <tr key={h.what}>
                <td>{h.what}</td>
                <td>
                  <button type="button" onClick={() => open(h.to)}>
                    {h.where}
                  </button>
                </td>
              </tr>
            ))}
            {[
              ['Prices, photos and stock', '/products'],
              ['News posts', '/content/articles'],
              ['Discounts and price steps', '/discounts'],
            ].map(([what, at]) => (
              <tr key={what}>
                <td>{what}</td>
                <td>{store.shopAdmin ? <a href={`${store.shopAdmin}${at}`} target="_blank" rel="noreferrer">Shopify</a> : 'Shopify'}</td>
              </tr>
            ))}
            <tr>
              <td>Specs of a board</td>
              <td>
                <a href="https://github.com/OpenDrone-hw" target="_blank" rel="noreferrer">README of the board</a>
              </td>
            </tr>
          </tbody>
        </table>
      </section>

      <section>
        <h1>{changes.length ? `${changes.length} ${changes.length === 1 ? 'change' : 'changes'}` : 'Nothing changed'}</h1>
        {waiting.length ? <p className="studio-problem">Not saved: {waiting.map(nameOf).join(', ')}</p> : null}
        {changes.length ? (
          <table className="studio-changes">
            <thead>
              <tr>
                <th>Where</th>
                <th>In the shop</th>
                <th>New</th>
                <th aria-label="Undo" />
              </tr>
            </thead>
            <tbody>
              {changes.map((c) => (
                <tr key={`${c.file} ${c.path}`}>
                  <td>
                    <button type="button" onClick={() => open(placeOf(c))}>
                      {nameOf(c.file)}
                    </button>
                    <small>
                      {c.file.endsWith('.json') ? leafLabel(c.path, store.files[c.file]!.from) : null}
                      {c.sent && inPr ? ` · in #${pr.number}` : ''}
                    </small>
                  </td>
                  {lines(c).map(([from, to]) => [
                    <td key="from">{from}</td>,
                    <td key="to">{to}</td>,
                  ])}
                  <td>
                    <button type="button" onClick={() => store.undo(c)} disabled={busy}>
                      Undo
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}

        {!store.own ? (
          <p className="studio-hint">This folder belongs to other work, so changes only go in its files. For a pull request: npm run studio.</p>
        ) : (
          <>
            {job?.merged ? (
              <p>
                <a href={job.merged.url} target="_blank" rel="noreferrer">
                  Pull request #{job.merged.number}
                </a>{' '}
                is merged and live a few minutes later. This is the newest shop.
              </p>
            ) : null}
            {pr ? (
              <p>
                <a href={pr.url} target="_blank" rel="noreferrer">
                  Pull request #{pr.number}
                </a>
                {pr.state === 'MERGED' ? ' is merged, but the shop changed the same texts since. Undo yours to go on.' : pr.state === 'CLOSED' ? ' is closed and not in the shop.' : `${pr.draft ? ', a draft' : ''}: not in the shop yet. ${CHECKS[pr.checks]} Merge it on GitHub to put it live.`}
              </p>
            ) : null}
            {inPr && takenBack.length ? <p>Taken back here, but still in #{pr.number}: {takenBack.map(nameOf).join(', ')}</p> : null}
            {legal.length ? (
              <label className="studio-legal">
                <input type="checkbox" checked={legalYes} onChange={(e) => setApproved(e.target.checked ? legalText : '')} disabled={busy} />
                The legal text is approved as it is here. Everybody can read it on GitHub as soon as it is sent.
              </label>
            ) : null}
            {store.unsent() || (changes.length && !inPr) ? (
              <div className="studio-send">
                <input value={title ?? suggested} onChange={(e) => setTitle(e.target.value)} aria-label="Title of the pull request" disabled={busy} />
                <button type="button" className="is-primary" disabled={busy || waiting.length > 0 || !legalYes} onClick={() => make(false)}>
                  {busy ? `${job!.step}…` : inPr ? `Add to #${pr.number}` : 'Make pull request'}
                </button>
              </div>
            ) : null}
            {busy ? null : (
              <button
                type="button"
                className="studio-undo"
                onClick={() => {
                  void ask('/newest', {}).then(async (ok) => {
                    if (!ok) return;
                    await store.load();
                    setMoved('This is the newest shop.');
                  });
                }}
                hidden={inPr}
              >
                Get the newest shop
              </button>
            )}
            {moved ? <p className="studio-hint">{moved}</p> : null}
          </>
        )}
        {job?.error ? <p className="studio-problem">{job.error}</p> : null}
        {job?.failed.length ? (
          <div className="studio-problem">
            <p>The tests do not agree with this, so nothing was sent:</p>
            <ul>
              {job.failed.slice(0, 8).map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
            {pr || legal.length ? null : (
              <button type="button" onClick={() => make(true)}>
                Send it as a draft, for somebody to repair
              </button>
            )}
          </div>
        ) : null}
      </section>
    </div>
  );
}

