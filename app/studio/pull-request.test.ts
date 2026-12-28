import {after, describe, it} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {baseOf, changedFiles, changeTable, isEditable, send, toNewestMain} from '../../studio/pull-request.ts';

// A GitHub of its own: a bare repository, and a `gh` that keeps one pull request in a file.
const dir = fs.mkdtempSync(path.join(tmpdir(), 'studio-pr-'));
const [remote, work, bin, prFile] = ['remote.git', 'work', 'bin', 'pr.json'].map((name) => path.join(dir, name));
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim();
const HOME = 'content/copy/home.json';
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
const now = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file)) : null;
if (a[1] === 'create') fs.writeFileSync(file, JSON.stringify({state: 'OPEN', head: of('--head'), title: of('--title'), body: of('--body'), draft: a.includes('--draft')}));
else if (a[1] === 'edit') fs.writeFileSync(file, JSON.stringify({...now, title: of('--title'), body: of('--body')}));
else if (a[1] === 'view' && now?.head === a[2]) console.log(JSON.stringify({number: 7, url: 'https://example.com/7', state: now.state, isDraft: now.draft, statusCheckRollup: []}));
else process.exit(1);
`,
  {mode: 0o755},
);
process.env.PATH = `${bin}:${process.env.PATH}`;
Object.assign(process.env, {GIT_AUTHOR_NAME: 'x', GIT_AUTHOR_EMAIL: 'x@example.com', GIT_COMMITTER_NAME: 'x', GIT_COMMITTER_EMAIL: 'x@example.com'});
execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote!]);
execFileSync('git', ['clone', '-q', remote!, work!], {stdio: 'ignore'});
write(work!, HOME, '{\n  "$title": "Home",\n  "a": "one",\n  "b": "two"\n}\n');
write(work!, 'app/code.ts', 'export {};\n');
git(work!, 'checkout', '-q', '-B', 'main');
git(work!, 'add', '.');
git(work!, 'commit', '-q', '-m', 'start');
git(work!, 'push', '-q', 'origin', 'main');
git(work!, 'switch', '-q', '--detach', 'origin/main');
after(() => fs.rmSync(dir, {recursive: true, force: true}));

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
    const main = git(remote!, 'rev-parse', 'main');
    const made = await send(work!, 'A new word', false, new Date('2026-12-28T14:05:00Z'));
    assert.deepEqual(made, {number: 7, url: 'https://example.com/7', state: 'OPEN', draft: false, checks: 'none'});
    assert.equal(pr().head, 'studio-20261228-1405');
    assert.match(pr().body, /\| Home, a \| one \| eins \\\| 1 \|/);
    assert.equal(git(remote!, 'diff', '--name-only', 'main', 'studio-20261228-1405'), HOME);
    assert.equal(git(remote!, 'rev-parse', 'main'), main, 'main did not move');
    git(work!, 'checkout', '-q', 'app/code.ts');
  });

  it('adds a later change to the pull request that is open', async () => {
    write(work!, HOME, read(HOME).replace('two', 'zwei'));
    assert.deepEqual((await changedFiles(work!, await baseOf(work!, true))).map((f) => [f.file, f.head === f.disk]), [[HOME, false]]);
    await send(work!, 'Two new words', false);
    assert.equal(pr().title, 'Two new words');
    assert.match(pr().body, /eins[\s\S]*zwei/);
    assert.equal(git(remote!, 'branch', '--list').split('\n').length, 2);
    // Taken back: it goes out of the pull request as well.
    write(work!, HOME, read(HOME).replace('zwei', 'two'));
    await send(work!, 'One new word', false);
    assert.doesNotMatch(pr().body, /zwei/);
    assert.match(git(remote!, 'show', `${pr().head}:${HOME}`), /"two"/);
    write(work!, HOME, read(HOME).replace('two', 'zwei'));
    await send(work!, 'Two new words', false);
  });

  it('starts again from the shop once it is merged, with what came after it', async () => {
    onMain(HOME, () => read(HOME).replace('"b": "zwei"', '"b": "zwei",\n  "c": "three"'));
    setPr({state: 'MERGED'});
    write(work!, HOME, read(HOME).replace('zwei', 'zwei!'));
    const {conflicts} = await toNewestMain(work!, true);
    assert.deepEqual(conflicts, []);
    assert.equal(git(work!, 'rev-parse', 'HEAD'), git(remote!, 'rev-parse', 'main'));
    assert.deepEqual(JSON.parse(read(HOME)), {$title: 'Home', a: 'eins | 1', b: 'zwei!', c: 'three'});
  });

  it('moves nothing when the shop changed the same text', async () => {
    const before = [git(work!, 'rev-parse', 'HEAD'), read(HOME)];
    onMain(HOME, (text) => text.replace('zwei', 'due'));
    assert.deepEqual(await toNewestMain(work!, false), {conflicts: [HOME]});
    assert.deepEqual([git(work!, 'rev-parse', 'HEAD'), read(HOME)], before);
  });

  it('writes the old and new text of every change', () => {
    assert.equal(
      changeTable([{file: 'app/content/legal/en/privacy.md', base: 'a', head: 'a', disk: 'b'}]).split('\n').at(-1),
      '| app/content/legal/en/privacy.md | | see the file |',
    );
  });
});
