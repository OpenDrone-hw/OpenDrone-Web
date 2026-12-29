#!/usr/bin/env node
// npm run studio: the studio on http://localhost:3112/studio, in a folder of its own.
//
// The folder is a Git worktree (~/.opendrone-studio, or STUDIO_DIR), so work of others in this
// checkout never mixes with a text somebody is writing. Each start puts it on the newest main and
// keeps what is not in the shop yet. While its pull request is open it stays on that branch.
// `npm run studio -- --here` opens the studio on the checkout it is started in, as it is, without
// the pull request button.
import {execFileSync, spawn} from 'node:child_process';
import {copyFileSync, existsSync, writeFileSync, readFileSync} from 'node:fs';
import {homedir} from 'node:os';
import path from 'node:path';
import {git, needsInstall, pullRequest, toNewestMain} from '../studio/pull-request.ts';

const PORT = process.env.STUDIO_PORT ?? '3112';
const URL = `http://localhost:${PORT}/studio`;
const say = (line) => process.stdout.write(`studio: ${line}\n`);
const checkout = path.resolve(import.meta.dirname, '..');
const here = process.argv.includes('--here');

const answer = await fetch(`http://localhost:${PORT}/__studio/state`).then((r) => r.status, () => 0);
if (answer) {
  if (answer !== 200) {
    say(`port ${PORT} is in use by something else`);
    process.exit(1);
  }
  say(`it is running already: ${URL}`);
  if (process.platform === 'darwin') execFileSync('open', [URL]);
  process.exit(0);
}

let root = checkout;
if (!here) {
  root = process.env.STUDIO_DIR ?? path.join(homedir(), '.opendrone-studio');
  const main = path.dirname((await git(checkout, 'rev-parse', '--path-format=absolute', '--git-common-dir')).trim());
  if (!existsSync(root)) {
    await git(checkout, 'fetch', '-q', 'origin', 'main');
    await git(checkout, 'worktree', 'add', '-q', '--lock', '--reason', 'the studio (npm run studio)', '--detach', root, 'origin/main');
    say(`made ${root}`);
  } else {
    const pr = await pullRequest(root).catch((error) => {
      say(error.message);
      process.exit(1);
    });
    if (pr?.state === 'OPEN') say(`pull request #${pr.number} is open, going on in it`);
    else {
      const {conflicts} = await toNewestMain(root, pr?.state === 'MERGED');
      if (conflicts.length) say(`not on the newest shop: it changed the same texts in ${conflicts.join(', ')}`);
    }
  }
  if (!existsSync(path.join(main, '.env'))) {
    say(`no .env in ${main}: create it first (README "Run it locally")`);
    process.exit(1);
  }
  copyFileSync(path.join(main, '.env'), path.join(root, '.env'));
  if (await needsInstall(root)) {
    say('installing');
    execFileSync('npm', ['ci', '--no-audit', '--no-fund'], {cwd: root, stdio: 'inherit'});
    writeFileSync(path.join(root, 'node_modules/.studio-lock'), readFileSync(path.join(root, 'package-lock.json')));
  }
}

say(URL);
const child = spawn('npm', ['run', '--silent', 'dev:like-live', '--', '--port', PORT, '--strictPort', '--open', '/studio'], {
  cwd: root,
  stdio: 'inherit',
  env: {...process.env, STUDIO: here ? '0' : '1'},
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('exit', (code) => process.exit(code ?? 0));
