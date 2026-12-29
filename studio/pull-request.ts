/**
 * The Git side of the studio: what changed, and the pull request it becomes.
 *
 * `npm run studio` (scripts/studio.mjs) gives the studio a worktree of its own.
 * It stands on the newest main until there is something to send. Then the
 * changed content files go on a branch, to GitHub, into a pull request, after
 * the tests. Nothing here merges: a person does that on GitHub.
 */
import {execFile} from 'node:child_process';
import {existsSync} from 'node:fs';
import {mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {promisify} from 'node:util';
import {changesIn, inWords} from '../app/studio/leaves.ts';
import {mergeFile} from './merge.ts';

const exec = promisify(execFile);
const MAIN = 'origin/main';

/** The files the studio may change: content, the legal pages and the settings of the hero scene. */
const EDITABLE = [
  /^content\/(?:[A-Za-z0-9_-]+\/)?[A-Za-z0-9_-]+\.json$/,
  /^app\/content\/legal\/(?:en|nl|fr)\/[A-Za-z0-9_-]+\.md$/,
  /^public\/models\/[A-Za-z0-9_-]+\/studio\.json$/,
];
export const isEditable = (file: string) => EDITABLE.some((re) => re.test(file));

export async function git(root: string, ...args: string[]): Promise<string> {
  const {stdout} = await exec('git', ['-C', root, ...args], {maxBuffer: 50_000_000});
  return stdout;
}

async function gh(root: string, ...args: string[]): Promise<string> {
  const {stdout} = await exec('gh', args, {cwd: root, maxBuffer: 20_000_000});
  return stdout.trim();
}

const lines = (text: string) => text.split('\n').filter(Boolean);
const versionAt = (root: string, commit: string, file: string) => git(root, 'show', `${commit}:${file}`).catch(() => '');
const onDisk = (root: string, file: string) => readFile(path.join(root, file), 'utf8').catch(() => '');

let queue: Promise<unknown> = Promise.resolve();

/**
 * One thing at a time in this folder. A save reads a file, merges and writes
 * it, and Git moves all of them: nothing of the one lands in the middle of the
 * other. Never call it from inside itself.
 */
export function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const turn = queue.then(work);
  queue = turn.catch(() => undefined);
  return turn;
}

export type ChangedFile = {file: string; base: string; head: string; disk: string};

/** The commit the changes count from: where this branch left main, or the last commit outside the studio's own worktree. */
export async function baseOf(root: string, own: boolean): Promise<string> {
  return own ? (await git(root, 'merge-base', 'HEAD', MAIN)).trim() : 'HEAD';
}

/** Every editable file that differs from `base`, with the version there, in the last commit (or `head`) and on disk. */
export async function changedFiles(root: string, base: string, head = 'HEAD'): Promise<ChangedFile[]> {
  const [tracked, added] = await Promise.all([git(root, 'diff', '--name-only', base), git(root, 'ls-files', '--others', '--exclude-standard', 'content')]);
  const files = [...new Set([...lines(tracked), ...lines(added)])].filter(isEditable).sort();
  return Promise.all(
    files.map(async (file) => ({file, base: await versionAt(root, base, file), head: await versionAt(root, head, file), disk: await onDisk(root, file)})),
  );
}

export type PullRequest = {
  number: number;
  url: string;
  state: 'OPEN' | 'MERGED' | 'CLOSED';
  draft: boolean;
  checks: 'none' | 'running' | 'red' | 'green';
  /** The last commit GitHub has of it. */
  head: string;
};

const branchOf = async (root: string) => (await git(root, 'branch', '--show-current')).trim();

/** The commit GitHub has of this branch: a push that failed leaves the last commit here only. Before the first push the last commit. */
export async function sentCommit(root: string): Promise<string> {
  const branch = await branchOf(root);
  const sent = branch && (await git(root, 'rev-parse', '--verify', '-q', `refs/remotes/origin/${branch}`).catch(() => ''));
  return sent ? sent.trim() : 'HEAD';
}

/** The pull request of the branch the studio is on; null only when GitHub says it has none. */
export async function pullRequest(root: string): Promise<PullRequest | null> {
  const branch = await branchOf(root);
  if (!branch) return null;
  const answer = await gh(root, 'pr', 'view', branch, '--json', 'number,url,state,isDraft,headRefOid,statusCheckRollup').catch(({stderr, message}: {stderr?: string; message: string}) => {
    if (stderr?.startsWith('no pull requests found')) return '';
    // No network or no sign-in says nothing about it, and going on would leave an open one behind.
    throw new Error(`GitHub did not say whether there is a pull request. ${stderr?.trim() || message}`);
  });
  if (!answer) return null;
  const pr = JSON.parse(answer) as {number: number; url: string; state: PullRequest['state']; isDraft: boolean; headRefOid: string; statusCheckRollup: Array<{conclusion?: string; state?: string}> | null};
  const results = (pr.statusCheckRollup ?? []).map((c) => c.conclusion || c.state || '');
  const checks = !results.length
    ? 'none'
    : results.some((r) => /FAIL|ERROR|CANCEL|TIMED/.test(r))
      ? 'red'
      : results.every((r) => /SUCCESS|NEUTRAL|SKIPPED/.test(r))
        ? 'green'
        : 'running';
  return {number: pr.number, url: pr.url, state: pr.state, draft: pr.isDraft, checks, head: pr.headRefOid};
}

/**
 * Put the studio on the newest main and keep what is not on it yet. Nothing
 * moves when main changed the same text: the files stay as they are and the
 * answer names them. Of a merged pull request (`pr`) only what GitHub had of
 * it is in main: a later commit that never got there is still a change.
 */
export async function toNewestMain(root: string, pr: PullRequest | null): Promise<{conflicts: string[]}> {
  await git(root, 'fetch', '-q', 'origin', 'main');
  const merged = pr?.state === 'MERGED' ? pr.head : null;
  // Somebody else can have added a commit to it on GitHub.
  if (merged) await git(root, 'cat-file', '-e', `${merged}^{commit}`).catch(() => git(root, 'fetch', '-q', 'origin', merged));
  return inTurn(() => moveToMain(root, merged));
}

async function moveToMain(root: string, merged: string | null): Promise<{conflicts: string[]}> {
  const other = lines(await git(root, 'diff', '--name-only', 'HEAD')).filter((file) => !isEditable(file));
  if (other.length) throw new Error(`Files that are not the studio's are changed here: ${other.join(', ')}`);
  const files = await changedFiles(root, merged ? (await git(root, 'merge-base', 'HEAD', merged)).trim() : await baseOf(root, true));
  const kept = await Promise.all(
    files.map(async ({file, base, disk}) => ({file, ...(await mergeFile(file, base, disk, await versionAt(root, MAIN, file)))})),
  );
  const conflicts = kept.filter((k) => k.conflicts.length).map((k) => k.file);
  if (conflicts.length) return {conflicts};
  await git(root, 'switch', '-q', '--discard-changes', '--detach', MAIN);
  for (const {file, text} of kept) {
    if (text === (await versionAt(root, MAIN, file))) continue;
    // A file that was taken away stays away.
    if (!text) {
      await rm(path.join(root, file), {force: true});
      continue;
    }
    await mkdir(path.dirname(path.join(root, file)), {recursive: true});
    await writeFile(path.join(root, file), text);
  }
  return {conflicts: []};
}

/** The name of a file for a person: its `$title`, or the file's own name. */
export function nameOf(file: string, text: string): string {
  const title = file.endsWith('.json') ? (JSON.parse(text || '{}') as {$title?: string}).$title : undefined;
  return title ?? path.basename(file).replace(/\.(json|md)$/, '');
}

/** Old and new of every change, as the table of the pull request. */
export function changeTable(files: ChangedFile[]): string {
  const cell = (value: unknown) => inWords(value).replace(/\s+/g, ' ').replace(/\|/g, '\\|') || ' ';
  const rows = files.flatMap(({file, base, disk}) =>
    file.endsWith('.json') && base && disk
      ? changesIn(JSON.parse(base), JSON.parse(disk)).map((c) => `| ${nameOf(file, disk)}, ${c.path.replace(/\|/g, '\\|')} | ${cell(c.from)} | ${cell(c.to)} |`)
      : [`| ${file} | | ${base ? 'see the file' : 'new'} |`],
  );
  return ['| Where | Before | After |', '| --- | --- | --- |', ...rows].join('\n');
}

export type Tests = {ok: boolean; failed: string[]};

/** The repository's own tests; the names of the ones that fail, with what they say. */
export async function runTests(root: string): Promise<Tests> {
  try {
    await exec('npm', ['test', '--silent'], {cwd: root, maxBuffer: 100_000_000});
    return {ok: true, failed: []};
  } catch (error) {
    const {stdout = '', message} = error as {stdout?: string; message: string};
    const report = stdout.split('failing tests:')[1] ?? '';
    const failed = report
      .split(/\n(?=test at )/)
      .slice(1)
      .map((block) => {
        const name = /✖ (.+?) \([\d.]+ms\)/.exec(block)?.[1] ?? 'A test';
        const why = /Error[^:]*: ([\s\S]+?)\n\s+at /.exec(block)?.[1]?.replace('+ actual - expected', '').replace(/\s+/g, ' ').trim();
        return why ? `${name}: ${why.slice(0, 240)}` : name;
      });
    return {ok: false, failed: failed.length ? failed : [message.split('\n')[0]!]};
  }
}

const isLegal = ({file}: ChangedFile) => file.startsWith('app/content/legal/');

/** What goes to GitHub: the pull request it goes into, every file that differs from the shop, and what is not sent yet. */
export type Parcel = {pr: PullRequest | null; files: ChangedFile[]; fresh: ChangedFile[]};

/**
 * Look up what goes to GitHub, before the tests run on it. A finished pull
 * request is left behind first. The repository is public, so a legal page goes
 * only when a person approved exactly the text that is on disk now (`approved`,
 * by file), and never as a draft.
 */
export async function toSend(root: string, draft: boolean, approved: Record<string, string>): Promise<Parcel> {
  let pr = await pullRequest(root);
  if (pr && pr.state !== 'OPEN') {
    const {conflicts} = await toNewestMain(root, pr);
    if (conflicts.length) throw new Error(`The shop changed the same texts in the meantime: ${conflicts.join(', ')}`);
    pr = null;
  }
  const {files, fresh} = await inTurn(async () => ({
    files: await changedFiles(root, await baseOf(root, true)),
    // Against the last commit, not main: a change that is taken back has to go out of the pull request too.
    fresh: await changedFiles(root, 'HEAD'),
  }));
  if (!files.length && !fresh.length && !(await changedFiles(root, await sentCommit(root))).length) throw new Error('Nothing is changed.');
  // The list of changes shows texts: a file that is gone would go out unseen.
  const gone = new Set([...files, ...fresh].filter((f) => !f.disk).map((f) => f.file));
  if (gone.size) throw new Error(`These files are gone from the folder of the studio, and it does not take files away. Put them back first: ${[...gone].join(', ')}`);
  const pages = files.filter(isLegal);
  const legal = pages.map((f) => f.file).join(', ');
  if (legal && (draft || pr?.draft)) throw new Error(`A legal page never goes to GitHub as a draft, everybody can read it there. Undo it first: ${legal}`);
  if (pages.some(({file, disk}) => approved[file] !== disk)) throw new Error(`Everybody can read this on GitHub at once. Say first that the text is approved as it is now: ${legal}`);
  return {pr, files, fresh};
}

/** Branch, commit, push and pull request; a second time it adds to the one that is open. */
export async function send(root: string, title: string, draft: boolean, {pr, files, fresh}: Parcel, now = new Date()): Promise<PullRequest> {
  const branch = await inTurn(async () => {
    if (JSON.stringify(await changedFiles(root, 'HEAD')) !== JSON.stringify(fresh)) throw new Error('A text changed while the tests ran, so nothing was sent. Send it again.');
    // Never on main, whatever folder this is: a push there puts it live.
    if (['', 'main'].includes(await branchOf(root))) {
      const stamp = now.toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
      await git(root, 'switch', '-q', '-c', `studio-${stamp}`);
    }
    if (fresh.length) {
      const names = fresh.map((f) => f.file);
      await git(root, 'add', '--', ...names);
      // Only these, whatever else is staged in this folder.
      await git(root, 'commit', '-q', '-m', title, '--', ...names);
    }
    return branchOf(root);
  });
  await git(root, 'push', '-q', '-u', 'origin', `HEAD:refs/heads/${branch}`);
  const body = `${changeTable(files)}\n\nMade in the studio.`;
  if (pr) await gh(root, 'pr', 'edit', String(pr.number), '--title', title, '--body', body);
  else await gh(root, 'pr', 'create', '--base', 'main', '--head', branch, '--title', title, '--body', body, ...(draft ? ['--draft'] : []));
  const made = await pullRequest(root);
  if (!made) throw new Error('GitHub did not answer about the pull request. The branch is there.');
  return made;
}

/** Whether `npm ci` has to run: nothing is installed yet, or the versions changed. */
export async function needsInstall(root: string): Promise<boolean> {
  const installed = path.join(root, 'node_modules/.studio-lock');
  return !existsSync(installed) || (await onDisk(root, 'package-lock.json')) !== (await readFile(installed, 'utf8'));
}
