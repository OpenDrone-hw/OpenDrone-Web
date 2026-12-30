import {after, describe, it} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {EventEmitter} from 'node:events';
import fs from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Readable} from 'node:stream';
import type {ViteDevServer} from 'vite';
import {baseOf, changedFiles, changeTable, inTurn, isEditable, pullRequest, send, toNewestMain, toSend} from '../../studio/pull-request.ts';

// A GitHub of its own: a bare repository, and a `gh` that keeps one pull request in a file.
const dir = fs.mkdtempSync(path.join(tmpdir(), 'studio-pr-'));
const [remote, work, bin, prFile, down] = ['remote.git', 'work', 'bin', 'pr.json', 'down'].map((name) => path.join(dir, name));
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim();
const HOME = 'content/copy/home.json';
const LEGAL = 'app/content/legal/en/privacy.md';
const write = (root: string, file: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), {recursive: true});
  fs.writeFileSync(path.join(root, file), text);
};
const read = (file: string) => fs.readFileSync(path.join(work!, file), 'utf8');
const pr = () => JSON.parse(fs.readFileSync(prFile!, 'utf8')) as {state: string; title: string; body: string; draft: boolean; head: string};
const setPr = (change: object) => fs.writeFileSync(prFile!, JSON.stringify({...pr(), ...change}));

fs.mkdirSync(bin!);
fs.writeFileSync(
  path.join(bin!, 'gh'),
  `#!/usr/bin/env node
const fs = require('node:fs'), file = ${JSON.stringify(prFile)}, a = process.argv.slice(2), of = (n) => a[a.indexOf(n) + 1];
if (fs.existsSync(${JSON.stringify(down)})) { console.error('HTTP 502: Bad Gateway'); process.exit(1); }
const now = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file)) : null;
if (a[1] === 'create') fs.writeFileSync(file, JSON.stringify({state: 'OPEN', head: of('--head'), title: of('--title'), body: of('--body'), draft: a.includes('--draft')}));
else if (a[1] === 'edit') fs.writeFileSync(file, JSON.stringify({...now, title: of('--title'), body: of('--body')}));
else if (a[1] === 'view' && now?.head === a[2]) console.log(JSON.stringify({number: 7, url: 'https://example.com/7', state: now.state, isDraft: now.draft, statusCheckRollup: [], headRefOid: require('node:child_process').execFileSync('git', ['-C', ${JSON.stringify(remote)}, 'rev-parse', now.head], {encoding: 'utf8'}).trim()}));
else { console.error('no pull requests found for branch "' + a[2] + '"'); process.exit(1); }
`,
  {mode: 0o755},
);
process.env.PATH = `${bin}:${process.env.PATH}`;
process.env.STUDIO = '1';
const {state, studioPlugin} = await import('../../studio/vite-plugin-studio.ts');
Object.assign(process.env, {GIT_AUTHOR_NAME: 'x', GIT_AUTHOR_EMAIL: 'x@example.com', GIT_COMMITTER_NAME: 'x', GIT_COMMITTER_EMAIL: 'x@example.com'});
execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote!]);
execFileSync('git', ['clone', '-q', remote!, work!], {stdio: 'ignore'});
write(work!, HOME, '{\n  "$title": "Home",\n  "a": "one",\n  "b": "two"\n}\n');
write(work!, 'app/code.ts', 'export {};\n');
write(work!, LEGAL, 'one\n');
write(work!, 'content/copy/site.json', '{\n  "announcement_until": ""\n}\n');
git(work!, 'checkout', '-q', '-B', 'main');
git(work!, 'add', '.');
git(work!, 'commit', '-q', '-m', 'start');
git(work!, 'push', '-q', 'origin', 'main');
git(work!, 'switch', '-q', '--detach', 'origin/main');
after(() => fs.rmSync(dir, {recursive: true, force: true}));

const push = async (title: string, now?: Date) => send(work!, title, false, await toSend(work!, false, {}), now);

/** Somebody else puts something on main. */
const onMain = (file: string, change: (text: string) => string) => {
  const other = path.join(dir, `other-${Date.now()}`);
  execFileSync('git', ['clone', '-q', remote!, other], {stdio: 'ignore'});
  write(other, file, change(fs.existsSync(path.join(other, file)) ? fs.readFileSync(path.join(other, file), 'utf8') : ''));
  git(other, 'add', '.');
  git(other, 'commit', '-q', '-m', 'other');
  git(other, 'push', '-q', 'origin', 'main');
};

describe('the pull request of the studio', () => {
  it('may only touch content, legal pages and the hero settings', () => {
    for (const file of [HOME, 'content/preorders.json', 'app/content/legal/nl/privacy.md', 'public/models/od3/studio.json']) assert.ok(isEditable(file), file);
    for (const file of ['app/root.tsx', 'content/../.env', 'content/copy/../../package.json', '.env', 'content/a/b/c.json', 'app/content/legal/de/x.md', '/etc/hosts.json', 'public/models/od3/chunks.json']) assert.ok(!isEditable(file), file);
  });

  it('puts the changed texts, and nothing else, on a branch', async () => {
    write(work!, HOME, read(HOME).replace('one', 'eins | 1'));
    write(work!, 'app/code.ts', 'export const x = 1;\n');
    git(work!, 'add', 'app/code.ts');
    const main = git(remote!, 'rev-parse', 'main');
    const made = await push('A new word', new Date('2026-12-28T14:05:00Z'));
    assert.deepEqual(made, {number: 7, url: 'https://example.com/7', state: 'OPEN', draft: false, checks: 'none', head: git(remote!, 'rev-parse', 'studio-20261228-1405')});
    assert.equal(pr().head, 'studio-20261228-1405');
    assert.match(pr().body, /\| Home, a \| one \| eins \\\| 1 \|/);
    assert.equal(git(remote!, 'diff', '--name-only', 'main', 'studio-20261228-1405'), HOME);
    assert.equal(git(remote!, 'rev-parse', 'main'), main, 'main did not move');
    git(work!, 'restore', '--staged', '--worktree', 'app/code.ts');
  });

  it('adds a later change to the pull request that is open', async () => {
    write(work!, HOME, read(HOME).replace('two', 'zwei'));
    assert.deepEqual((await changedFiles(work!, await baseOf(work!, true))).map((f) => [f.file, f.head === f.disk]), [[HOME, false]]);
    await push('Two new words');
    assert.equal(pr().title, 'Two new words');
    assert.match(pr().body, /eins[\s\S]*zwei/);
    assert.equal(git(remote!, 'branch', '--list').split('\n').length, 2);
    // Taken back: it goes out of the pull request as well.
    write(work!, HOME, read(HOME).replace('zwei', 'two').replace('eins | 1', 'one'));
    assert.deepEqual((await state(work!)).files[HOME], {text: read(HOME), base: read(HOME), head: read(HOME).replace('two', 'zwei').replace('one', 'eins | 1')});
    write(work!, HOME, read(HOME).replace('one', 'eins | 1'));
    await push('One new word');
    assert.doesNotMatch(pr().body, /zwei/);
    assert.match(git(remote!, 'show', `${pr().head}:${HOME}`), /"two"/);
    write(work!, HOME, read(HOME).replace('two', 'zwei'));
    await push('Two new words');
  });

  it('stops when GitHub does not answer, and does not take that for no pull request', async () => {
    const before = [git(work!, 'branch', '--show-current'), git(work!, 'rev-parse', 'HEAD')];
    write(work!, HOME, read(HOME).replace('zwei', 'zwo'));
    fs.writeFileSync(down!, '');
    await assert.rejects(push('Down'), /GitHub did not say whether there is a pull request\. HTTP 502/);
    fs.rmSync(down!);
    assert.deepEqual([git(work!, 'branch', '--show-current'), git(work!, 'rev-parse', 'HEAD')], before);
    git(work!, 'checkout', '-q', '--', HOME);
    git(work!, 'switch', '-q', '-c', 'without-one');
    assert.equal(await pullRequest(work!), null);
    git(work!, 'switch', '-q', before[0]!);
    git(work!, 'branch', '-q', '-D', 'without-one');
  });

  it('still has to send what a failed push left behind', async () => {
    const [text, hook] = [read(HOME), path.join(remote!, 'hooks/pre-receive')];
    write(work!, HOME, text.replace('zwei', 'zwo'));
    fs.writeFileSync(hook, '#!/bin/sh\nexit 1\n', {mode: 0o755});
    await assert.rejects(push('Not there yet'));
    fs.rmSync(hook);
    assert.equal(git(work!, 'show', `HEAD:${HOME}`), read(HOME).trim());
    assert.equal((await state(work!)).files[HOME]!.head, text);
    await push('There now');
    assert.equal((await state(work!)).files[HOME]!.head, read(HOME));
    assert.match(git(remote!, 'show', `${pr().head}:${HOME}`), /zwo/);
    write(work!, HOME, text);
    await push('Two new words');
  });

  it('starts again from the shop once it is merged, with what came after it', async () => {
    onMain(HOME, () => read(HOME).replace('"b": "zwei"', '"b": "zwei",\n  "c": "three"'));
    setPr({state: 'MERGED'});
    write(work!, HOME, read(HOME).replace('zwei', 'zwei!'));
    const {conflicts} = await toNewestMain(work!, await pullRequest(work!));
    assert.deepEqual(conflicts, []);
    assert.equal(git(work!, 'rev-parse', 'HEAD'), git(remote!, 'rev-parse', 'main'));
    assert.deepEqual(JSON.parse(read(HOME)), {$title: 'Home', a: 'eins | 1', b: 'zwei!', c: 'three'});
  });

  it('moves nothing when the shop changed the same text', async () => {
    const before = [git(work!, 'rev-parse', 'HEAD'), read(HOME)];
    onMain(HOME, (text) => text.replace('zwei', 'due'));
    assert.deepEqual(await toNewestMain(work!, null), {conflicts: [HOME]});
    assert.deepEqual([git(work!, 'rev-parse', 'HEAD'), read(HOME)], before);
  });

  it('sends nothing when a text changed while the tests ran', async () => {
    write(work!, HOME, read(HOME).replace('three', 'drei'));
    const parcel = await toSend(work!, false, {});
    write(work!, HOME, read(HOME).replace('drei', 'drei, untested'));
    const before = git(work!, 'rev-parse', 'HEAD');
    await assert.rejects(send(work!, 'Three', false, parcel), /changed while the tests ran/);
    assert.equal(git(work!, 'rev-parse', 'HEAD'), before);
    git(work!, 'checkout', '-q', '--', HOME);
  });

  it('sends a legal page only with a yes, and never as a draft', async () => {
    write(work!, LEGAL, 'two\n');
    await assert.rejects(toSend(work!, true, {[LEGAL]: 'two\n'}), /never goes to GitHub as a draft/);
    await assert.rejects(toSend(work!, false, {}), /Say first that the text is approved/);
    assert.deepEqual((await toSend(work!, false, {[LEGAL]: 'two\n'})).files.map((f) => f.file), [LEGAL]);
    // Another letter on disk than the one a person said yes to.
    write(work!, LEGAL, 'two!\n');
    await assert.rejects(toSend(work!, false, {[LEGAL]: 'two\n'}), /Say first that the text is approved/);
    git(work!, 'checkout', '-q', '--', LEGAL);
  });

  it('moves to the newest shop before or after a save, never in the middle of one', async () => {
    onMain(HOME, (text) => text.replace('"a":', '"new": "four",\n  "a":'));
    write(work!, HOME, read(HOME).replace('zwei!', 'due'));
    const saving = inTurn(async () => {
      const text = read(HOME);
      await new Promise((done) => setTimeout(done, 700));
      write(work!, HOME, text.replace('three', 'drei'));
    });
    const [{conflicts}] = await Promise.all([toNewestMain(work!, null), saving]);
    assert.deepEqual(conflicts, []);
    assert.match(read(HOME), /drei/);
    assert.match(read(HOME), /"new": "four"/);
  });

  it('leaves a file away that was taken away', async () => {
    const file = 'content/copy/site.json';
    fs.rmSync(path.join(work!, file));
    assert.deepEqual(await toNewestMain(work!, null), {conflicts: []});
    assert.equal(fs.existsSync(path.join(work!, file)), false);
    // Nobody saw that in the list of changes.
    await assert.rejects(toSend(work!, false, {}), /gone from the folder of the studio.*site\.json/);
    git(work!, 'checkout', '-q', '--', file);
  });

  it('makes a branch of its own in a folder that stands on main', async () => {
    git(work!, 'switch', '-q', '-C', 'main');
    const main = git(remote!, 'rev-parse', 'main');
    await push('From main', new Date('2026-12-29T10:00:00Z'));
    assert.equal(git(remote!, 'rev-parse', 'main'), main);
    assert.equal(pr().head, 'studio-20261229-1000');
  });

  it('keeps a commit that never got to GitHub when the pull request is merged without it', async () => {
    const hook = path.join(remote!, 'hooks/pre-receive');
    write(work!, HOME, read(HOME).replace('four', 'five'));
    await push('Merged');
    // Somebody else adds to it on GitHub.
    const other = path.join(dir, 'other-repair');
    execFileSync('git', ['clone', '-q', '-b', pr().head, remote!, other], {stdio: 'ignore'});
    write(other, LEGAL, 'one, repaired\n');
    git(other, 'commit', '-q', '-am', 'repair');
    git(other, 'push', '-q', 'origin', 'HEAD');
    // The next one from here does not get there, and then it is merged.
    const mine = read(HOME).replace('due', 'zwei');
    write(work!, HOME, mine);
    fs.writeFileSync(hook, '#!/bin/sh\nexit 1\n', {mode: 0o755});
    await assert.rejects(push('Only here'));
    fs.rmSync(hook);
    git(other, 'push', '-q', 'origin', 'HEAD:main');
    setPr({state: 'MERGED'});
    assert.deepEqual(await toNewestMain(work!, await pullRequest(work!)), {conflicts: []});
    assert.equal(git(work!, 'rev-parse', 'HEAD'), git(remote!, 'rev-parse', 'main'));
    assert.deepEqual((await changedFiles(work!, 'HEAD')).map((f) => [f.file, f.disk]), [[HOME, mine]]);
    assert.equal(read(LEGAL), 'one, repaired\n');
  });

  it('writes the old and new text of every change', () => {
    assert.equal(
      changeTable([{file: 'app/content/legal/en/privacy.md', base: 'a', head: 'a', disk: 'b'}]).split('\n').at(-1),
      '| app/content/legal/en/privacy.md | | see the file |',
    );
  });
});

describe('a save', () => {
  /** The studio's own server, without a browser: what `POST /save` answers. */
  const save = (() => {
    let answer!: (req: unknown, res: unknown, next: () => void) => void;
    const server = {watcher: new EventEmitter(), ws: {send: () => {}}, middlewares: {use: (fn: typeof answer) => (answer = fn)}} as unknown as ViteDevServer;
    const plugin = studioPlugin();
    (plugin.configResolved as (config: object) => void)({root: work});
    (plugin.configureServer as unknown as {handler: (server: ViteDevServer) => void}).handler(server);
    return async (file: string, from: string, to: string, folder?: string) => {
      const id = folder ?? (await state(work!)).folder;
      return new Promise<{status: number; body: {error?: string; text?: string}}>((done) => {
        const req = Object.assign(Readable.from([Buffer.from(JSON.stringify({file, from, to, folder: id}))]), {url: '/__studio/save', method: 'POST', headers: {host: 'localhost:1', 'content-type': 'application/json'}});
        const res = {statusCode: 0, setHeader: () => {}, end: (text: string) => done({status: res.statusCode, body: JSON.parse(text) as object})};
        answer(req, res, () => {});
      });
    };
  })();

  it('keeps both changes when two tabs save the same file at once', async () => {
    const from = read(HOME);
    const answers = await Promise.all([save(HOME, from, from.replace('eins', 'uno')), save(HOME, from, from.replace('drei', 'tre'))]);
    assert.deepEqual(answers.map((a) => a.status), [200, 200]);
    assert.match(read(HOME), /uno[\s\S]*tre/);
  });

  it('refuses a text that was typed for another folder', async () => {
    const from = read(HOME);
    const {status, body} = await save(HOME, from, from.replace('Home', 'House'), 'another');
    assert.equal(status, 409);
    assert.match(body.error ?? '', /another folder/);
    assert.equal(read(HOME), from);
  });

  it('refuses a last day that is not written as a day', async () => {
    const file = 'content/copy/site.json';
    const from = read(file);
    for (const day of ['31 Jan 2027', '2027-02-31', '2027-1-31']) {
      const {status, body} = await save(file, from, from.replace('""', JSON.stringify(day)));
      assert.equal(status, 422, day);
      assert.match(body.error ?? '', /written like 2027-01-31/);
    }
    assert.equal(read(file), from);
    assert.equal((await save(file, from, from.replace('""', '"2027-02-28"'))).status, 200);
  });
});
