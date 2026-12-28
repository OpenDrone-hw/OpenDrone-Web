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

/**
 * Merge by value when only texts were changed on this side, so two texts on
 * neighbouring lines never clash. Null when a row came or went where one of
 * them stands: then its number says nothing about which row it is.
 */
function mergeValues(base: string, mine: string, theirs: string): Merge | null {
  const [b, m, t] = [spans(base), spans(mine), spans(theirs)];
  const isValue = (v: unknown) => v === null || typeof v !== 'object';
  const fields = (side: typeof b) => [...side].filter(([, s]) => isValue(s.value)).map(([p]) => p);
  if (fields(b).join('\n') !== fields(m).join('\n')) return null;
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
    if (other === was) text = setAt(text, at, now);
    else conflicts.push({path: at, theirs: String(other), mine: String(now)});
  }
  return {text, conflicts};
}

/** Merge by line, as Git does. */
async function mergeLines(base: string, mine: string, theirs: string): Promise<Merge> {
  const dir = await mkdtemp(path.join(tmpdir(), 'studio-merge-'));
  try {
    const files = ['theirs', 'base', 'mine'].map((name) => path.join(dir, name));
    await Promise.all([theirs, base, mine].map((text, i) => writeFile(files[i]!, text)));
    const {stdout} = await run('git', ['merge-file', '-p', ...files], {maxBuffer: 20_000_000});
    return {text: stdout, conflicts: []};
  } catch {
    return {text: theirs, conflicts: [{path: '', theirs, mine}]};
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
}

export async function mergeFile(file: string, base: string, mine: string, theirs: string): Promise<Merge> {
  if (mine === base || mine === theirs) return {text: theirs, conflicts: []};
  if (theirs === base) return {text: mine, conflicts: []};
  // The file is gone on one side: a person decides.
  if (!base || !mine || !theirs) return {text: theirs, conflicts: [{path: '', theirs, mine}]};
  if (!file.endsWith('.json')) return mergeLines(base, mine, theirs);
  const byValue = mergeValues(base, mine, theirs);
  if (byValue) return byValue;
  const byLine = await mergeLines(base, mine, theirs);
  try {
    JSON.parse(byLine.text);
    return byLine;
  } catch {
    return {text: theirs, conflicts: [{path: '', theirs, mine}]};
  }
}
