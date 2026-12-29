/**
 * One file, changed by two sides at once: what the studio sends and what stands
 * on disk or on main by then. Both changes are kept; only the same text changed
 * on both sides is a conflict, and then nothing is written.
 */
import {execFile} from 'node:child_process';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {promisify} from 'node:util';
import {setAt, spans} from '../app/studio/leaves.ts';

const run = promisify(execFile);

/** `theirs` and `mine` of the texts both sides changed; `path` is empty for a file merged by lines. */
export type Conflict = {path: string; theirs: string; mine: string};
export type Merge = {text: string; conflicts: Conflict[]};
/** Whose text a person kept where both changed the same, and the text on disk they saw then. */
export type Settled = {keep: 'mine' | 'theirs'; disk: string};
type Keep = Settled['keep'] | undefined;

/** How many values two rows have in common, each at its own place. */
function common(a: unknown, b: unknown): number {
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return a === b ? 1 : 0;
  return Object.entries(a).reduce((n, [key, value]) => n + common(value, (b as Record<string, unknown>)[key]), 0);
}

/** Whether row `at` is the row it was: it is more like that one than like any other. */
function sameRow(before: unknown[], after: unknown[], at: number): boolean {
  if (JSON.stringify(before[at]) === JSON.stringify(after[at])) return true;
  const alike = before.map((row) => common(row, after[at]));
  return alike[at]! > 0 && alike.every((n, i) => i === at || n < alike[at]!);
}

/**
 * Merge by value when only texts were changed on this side, so two texts on
 * neighbouring lines never clash. Null when a row came or went where one of
 * them stands: then its number says nothing about which row it is. The same
 * number of rows in another order says nothing either: a person decides.
 */
function mergeValues(base: string, mine: string, theirs: string, keep: Keep): Merge | null {
  const [b, m, t] = [spans(base), spans(mine), spans(theirs)];
  const isValue = (v: unknown) => v === null || typeof v !== 'object';
  const fields = (side: typeof b) => [...side].filter(([, s]) => isValue(s.value)).map(([p]) => p);
  // Lists and records count too: an empty one has no text in it.
  const shape = (side: typeof b) => [...side].map(([p, s]) => p + (isValue(s.value) ? '' : Array.isArray(s.value) ? '[]' : '{}')).join('\n');
  if (shape(b) !== shape(m)) return null;
  let text = theirs;
  const conflicts: Conflict[] = [];
  for (const at of fields(b)) {
    const [was, now] = [b.get(at)!.value, m.get(at)!.value];
    if (now === was) continue;
    const keys = at.split('.');
    const sameRows = keys.every((_, n) => {
      const [before, after] = [b, t].map((side) => side.get(keys.slice(0, n).join('.'))?.value);
      return !Array.isArray(before) || (Array.isArray(after) && after.length === before.length);
    });
    if (!sameRows || !t.has(at)) return null;
    const other = t.get(at)!.value;
    if (other === now) continue;
    const moved = keys.slice(0, -1).some((key, n) => {
      const [before, ours, after] = [b, m, t].map((side) => side.get(keys.slice(0, n).join('.'))?.value);
      if (!Array.isArray(before) || JSON.stringify(before) === JSON.stringify(after)) return false;
      return [ours, after].some((rows) => !sameRow(before, rows as unknown[], Number(key)));
    });
    if (moved) return {text: theirs, conflicts: [{path: '', theirs, mine}]};
    if (other === was || keep === 'mine') text = setAt(text, at, now);
    else if (!keep) conflicts.push({path: at, theirs: String(other), mine: String(now)});
  }
  return {text, conflicts};
}

/** Merge by line, as Git does. */
async function mergeLines(base: string, mine: string, theirs: string, keep?: Keep): Promise<Merge> {
  const dir = await mkdtemp(path.join(tmpdir(), 'studio-merge-'));
  try {
    const files = ['theirs', 'base', 'mine'].map((name) => path.join(dir, name));
    await Promise.all([theirs, base, mine].map((text, i) => writeFile(files[i]!, text)));
    // For Git the file on disk is "ours": it comes first.
    const {stdout} = await run('git', ['merge-file', '-p', ...(keep ? [keep === 'mine' ? '--theirs' : '--ours'] : []), ...files], {maxBuffer: 20_000_000});
    return {text: stdout, conflicts: []};
  } catch {
    return {text: theirs, conflicts: [{path: '', theirs, mine}]};
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
}

/**
 * With `keep` there is no conflict left: only where both changed the same text
 * one side wins. Where the whole file is the conflict, that is the whole file.
 */
export async function mergeFile(file: string, base: string, mine: string, theirs: string, keep?: Keep): Promise<Merge> {
  const merged = await merge(file, base, mine, theirs, keep);
  return keep && merged.conflicts.length ? {text: keep === 'mine' ? mine : theirs, conflicts: []} : merged;
}

async function merge(file: string, base: string, mine: string, theirs: string, keep: Keep): Promise<Merge> {
  if (mine === base || mine === theirs) return {text: theirs, conflicts: []};
  if (theirs === base) return {text: mine, conflicts: []};
  // The file is gone on one side: a person decides.
  if (!base || !mine || !theirs) return {text: theirs, conflicts: [{path: '', theirs, mine}]};
  if (!file.endsWith('.json')) return mergeLines(base, mine, theirs, keep);
  const byValue = mergeValues(base, mine, theirs, keep);
  if (byValue) return byValue;
  const byLine = await mergeLines(base, mine, theirs);
  try {
    JSON.parse(byLine.text);
    return byLine;
  } catch {
    return {text: theirs, conflicts: [{path: '', theirs, mine}]};
  }
}
