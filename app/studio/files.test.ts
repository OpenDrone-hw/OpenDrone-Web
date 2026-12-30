import {describe, it} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {mergeFile} from '../../studio/merge.ts';
import {StudioFiles, type Server} from './files.ts';
import {buildIndex, find, like} from './match.ts';

const HOME = 'content/copy/home.json';
const LEGAL = 'app/content/legal/en/privacy.md';
const TEXT = '{\n  "a": "one",\n  "b": "two",\n  "c": "three"\n}\n';

/** A disk and a browser of its own, with the merge the real server uses. */
function shop(folder = 'here', kept: Record<string, string> = {}) {
  const disk: Record<string, string> = {[HOME]: TEXT, [LEGAL]: 'one\n\ntwo\n\nthree\n', 'content/team.json': '["x"]\n'};
  const openTabs = new Set<string>();
  const server: Server & {up: boolean; refuse?: string} = {
    up: true,
    state: async () => {
      if (!server.up) throw new Error('down');
      return {own: true, folder, shopAdmin: null, files: Object.fromEntries(Object.entries(disk).map(([f, text]) => [f, {text, base: f === HOME ? TEXT : text, head: text}]))};
    },
    save: async (file, from, to, settled) => {
      if (!server.up) throw new Error('down');
      if (server.refuse) return {status: 422, body: {error: server.refuse}};
      const {text, conflicts} = await mergeFile(file, from, to, disk[file] ?? '', settled?.disk === (disk[file] ?? '') ? settled?.keep : undefined);
      if (conflicts.length) return {status: 409, body: {error: 'both', disk: disk[file] ?? '', conflicts}};
      disk[file] = text;
      return {status: 200, body: {text}};
    },
  };
  /** Open it again, or in a second tab beside the one that is open. */
  const open = async (beside = false) => {
    if (!beside) openTabs.clear();
    const store = new StudioFiles(server, kept, 1, {hold: (name) => (openTabs.add(name), () => void openTabs.delete(name)), open: async () => [...openTabs]});
    await store.load();
    return store;
  };
  return {disk, kept, server, open};
}
const saved = () => new Promise((done) => setTimeout(done, 60));

describe('the files of the studio', () => {
  it('writes a changed text without a click and lists it with the old one', async () => {
    const {disk, open} = shop();
    const store = await open();
    store.set(HOME, 'b', 'zwei');
    await saved();
    assert.equal(disk[HOME], TEXT.replace('two', 'zwei'));
    assert.deepEqual(store.waiting(), []);
    assert.deepEqual(store.changes().map(({file, path, from, to}) => [file, path, from, to]), [[HOME, 'b', 'two', 'zwei']]);
    store.undo(store.changes()[0]!);
    await saved();
    assert.equal(disk[HOME], TEXT);
  });

  it('keeps what is typed while the server is off, over a reload too', async () => {
    const {disk, server, open} = shop();
    const store = await open();
    server.up = false;
    store.set(HOME, 'a', 'eins');
    await saved();
    assert.equal(store.offline, true);
    server.up = true;
    const again = await open();
    await saved();
    assert.equal(disk[HOME], TEXT.replace('one', 'eins'));
    assert.deepEqual(again.waiting(), []);
  });

  it('keeps what is typed when the first load fails', async () => {
    const {disk, server, open} = shop();
    const store = await open();
    server.up = false;
    store.set(HOME, 'a', 'eins');
    await open();
    server.up = true;
    await open();
    await saved();
    assert.equal(disk[HOME], TEXT.replace('one', 'eins'));
  });

  it('keeps what two tabs did not save apart, and finds both again', async () => {
    const {disk, kept, server, open} = shop();
    const [one, two] = [await open(), await open(true)];
    server.up = false;
    one.set(HOME, 'a', 'eins');
    two.set(HOME, 'c', 'drei');
    await saved();
    assert.equal(Object.keys(kept).length, 2);
    // A tab that is open keeps its own: the third one takes nothing over.
    server.up = true;
    server.refuse = 'not now';
    assert.deepEqual((await open(true)).waiting(), []);
    server.refuse = undefined;
    const again = await open();
    await saved();
    // The studio reads again after every change on disk.
    await again.load();
    await saved();
    assert.equal(disk[HOME], TEXT.replace('one', 'eins').replace('three', 'drei'));
    assert.deepEqual([again.waiting(), kept], [[], {}]);
  });

  it('brings a text back only in the folder it was typed in', async () => {
    const one = shop('one');
    const two = shop('two', one.kept);
    const store = await one.open();
    one.server.up = false;
    store.set(HOME, 'a', 'eins');
    await saved();
    one.server.up = true;
    const there = await two.open();
    await saved();
    assert.deepEqual([there.waiting(), two.disk[HOME], Object.keys(one.kept).length], [[], TEXT, 1]);
    // The page that was open, when the other folder runs behind it: also nothing there, and all of it at home.
    const {state} = one.server;
    one.server.state = two.server.state;
    await store.load();
    await saved();
    assert.deepEqual([store.waiting(), one.disk[HOME], Object.keys(one.kept).length], [[], TEXT, 1]);
    one.server.state = state;
    await store.load();
    await saved();
    assert.deepEqual([one.disk[HOME], one.kept], [TEXT.replace('one', 'eins'), {}]);
  });

  it('keeps what is open when the server answers with an error', async (t) => {
    const {server} = shop();
    let answer = Response.json(await server.state());
    t.mock.method(globalThis, 'fetch', async () => answer);
    const store = new StudioFiles(undefined, {}, 1, {hold: () => () => {}, open: async () => []});
    await store.load();
    const {files} = store;
    answer = Response.json({error: 'git is busy'}, {status: 500});
    await store.load();
    assert.deepEqual([store.offline, store.files], [true, files]);
    assert.ok(files[HOME]);
  });

  it('says what is wrong with a newer text while an older one is saved', async () => {
    const {server, open} = shop();
    const store = await open();
    const {save} = server;
    server.save = async (...args) => {
      const answer = await save(...args);
      store.edit('content/team.json', '["y", ');
      return answer;
    };
    const problems: Array<string | undefined> = [];
    store.edit('content/team.json', '["y"]\n');
    store.subscribe(() => problems.push(store.files['content/team.json']!.problem));
    await saved();
    assert.ok(problems.length > 1);
    for (const problem of problems) assert.match(problem ?? '', /not valid JSON/);
  });

  it('knows a change that is taken back is still in the pull request', async () => {
    const {disk, server, open} = shop();
    const {files} = await server.state();
    server.state = async () => ({own: true, folder: 'here', shopAdmin: null, files: {...files, [HOME]: {text: TEXT, base: TEXT, head: TEXT.replace('one', 'eins')}}});
    const store = await open();
    assert.deepEqual([store.changes(), store.unsent(), store.takenBack()], [[], true, [HOME]]);
    assert.equal(disk[HOME], TEXT);
  });

  it('keeps what somebody else changed in the same file', async () => {
    const {disk, open} = shop();
    const store = await open();
    disk[HOME] = TEXT.replace('one', 'theirs');
    disk[LEGAL] = 'theirs\n\ntwo\n\nthree\n';
    store.set(HOME, 'b', 'mine');
    store.edit(LEGAL, 'one\n\ntwo\n\nmine\n');
    await saved();
    assert.equal(disk[HOME], TEXT.replace('one', 'theirs').replace('two', 'mine'));
    assert.equal(disk[LEGAL], 'theirs\n\ntwo\n\nmine\n');
  });

  it('waits for a person when both changed the same text', async () => {
    for (const mine of [true, false]) {
      const {disk, open} = shop();
      const store = await open();
      disk[HOME] = TEXT.replace('two', 'theirs').replace('three', 'theirs too');
      store.set(HOME, 'b', 'mine');
      await saved();
      assert.match(disk[HOME]!, /"b": "theirs"/);
      store.set(HOME, 'a', 'mine too');
      await saved();
      assert.deepEqual([store.files[HOME]!.problem, store.files[HOME]!.conflicts], ['both', [{path: 'b', theirs: 'theirs', mine: 'mine'}]]);
      store.settle(HOME, mine);
      await saved();
      assert.equal(disk[HOME], TEXT.replace('one', 'mine too').replace('two', mine ? 'mine' : 'theirs').replace('three', 'theirs too'));
      assert.deepEqual([store.waiting(), store.files[HOME]!.text], [[], disk[HOME]]);
    }
  });

  it('keeps the other lines of both in a legal page', async () => {
    for (const mine of [true, false]) {
      const {disk, open} = shop();
      const store = await open();
      disk[LEGAL] = 'theirs\n\ntheirs\n\nthree\n';
      store.edit(LEGAL, 'one\n\nmine\n\nmine too\n');
      await saved();
      store.settle(LEGAL, mine);
      await saved();
      assert.equal(disk[LEGAL], `theirs\n\n${mine ? 'mine' : 'theirs'}\n\nmine too\n`);
    }
  });

  it('keeps what was typed when somebody takes the file away, and asks', async () => {
    for (const mine of [true, false]) {
      const {disk, kept, open} = shop();
      const store = await open();
      store.set(HOME, 'b', 'mine');
      delete disk[HOME];
      await store.load();
      await saved();
      assert.deepEqual([store.files[HOME]!.conflicts?.length, Object.keys(kept).length], [1, 1]);
      const again = await open();
      await saved();
      again.settle(HOME, mine);
      await saved();
      await again.load();
      assert.equal(disk[HOME], mine ? TEXT.replace('two', 'mine') : undefined);
      assert.deepEqual([again.files[HOME]?.text, again.waiting(), kept], [disk[HOME], [], {}]);
    }
  });

  it('asks again when the file changed once more before the choice', async () => {
    const {disk, open} = shop();
    const store = await open();
    disk[HOME] = TEXT.replace('two', 'theirs');
    store.set(HOME, 'b', 'mine');
    await saved();
    disk[HOME] = TEXT.replace('two', 'theirs, later');
    store.settle(HOME, true);
    await saved();
    assert.match(disk[HOME]!, /theirs, later/);
    assert.deepEqual(store.files[HOME]!.conflicts, [{path: 'b', theirs: 'theirs, later', mine: 'mine'}]);
  });

  it('keeps a refused or half-typed text in the editor and says why', async () => {
    const {disk, server, open} = shop();
    const store = await open();
    store.edit('content/team.json', '["x"');
    await saved();
    assert.equal(disk['content/team.json'], '["x"]\n');
    assert.match(store.files['content/team.json']!.problem ?? '', /not valid JSON/);
    server.refuse = 'has a batch without positive units';
    store.edit('content/team.json', '["y"]\n');
    await saved();
    assert.equal(store.files['content/team.json']!.problem, server.refuse);
    assert.deepEqual(store.waiting(), ['content/team.json']);
  });
});

describe('one file changed on two sides', () => {
  it('changes one line of a file for one number', async () => {
    const text = fs.readFileSync(new URL('../../content/preorders.json', import.meta.url), 'utf8');
    const other = text.replace('"endsOn": "', '"endsOn":  "');
    const mine = text.replace(/"units": \d+/, '"units": 1');
    assert.notEqual(mine, text);
    const {text: merged} = await mergeFile('content/preorders.json', text, mine, other);
    const lines = (t: string) => t.split('\n');
    assert.equal(lines(merged).filter((l, i) => l !== lines(other)[i]).length, 1);
  });
  it('asks when the rows stand in another order, and not when only a text in one changed', async () => {
    const box = [{qty: '4×', item: 'Mounts'}, {qty: '4×', item: 'O-rings'}, {qty: '1×', item: 'Cable'}];
    const text = (rows: object[], name = 'x') => `${JSON.stringify({name, box: rows}, null, 2)}\n`;
    const more = [{...box[0], qty: '8×'}, box[1]!, box[2]!];
    const swapped = [box[1]!, box[0]!, box[2]!];
    for (const [mine, theirs] of [[more, swapped], [swapped, more]]) {
      const {text: merged, conflicts} = await mergeFile('content/a.json', text(box), text(mine!), text(theirs!));
      assert.deepEqual([merged, conflicts.length], [text(theirs!), 1]);
    }
    // Only one side touched the list, or another row of it changed: both stay.
    assert.equal((await mergeFile('content/a.json', text(box), text(swapped), text(box, 'y'))).text, text(swapped, 'y'));
    const other = [box[0]!, box[1]!, {...box[2], item: 'Cable, 100 mm'}];
    assert.equal((await mergeFile('content/a.json', text(box), text(more), text(other))).text, text([more[0]!, box[1]!, other[2]!]));
  });

  it('sees a row that has no text in it yet', async () => {
    const text = (rows: unknown[], name: string) => `${JSON.stringify({name, note: 'n', more: 'm', rows}, null, 2)}\n`;
    const {text: merged, conflicts} = await mergeFile('content/a.json', text(['a'], 'x'), text(['a', {}], 'x'), text(['a'], 'theirs'));
    assert.deepEqual([JSON.parse(merged), conflicts], [JSON.parse(text(['a', {}], 'theirs')), []]);
  });

  it('takes rows from both sides, and stops when a file is gone', async () => {
    const base = `${JSON.stringify({a: ['1', '2', '3', '4', '5', '6'], b: 'x'}, null, 2)}\n`;
    const {text, conflicts} = await mergeFile('content/a.json', base, base.replace('"1"', '"0",\n    "1"'), base.replace('"x"', '"y"'));
    assert.deepEqual(conflicts, []);
    assert.deepEqual(JSON.parse(text), {a: ['0', '1', '2', '3', '4', '5', '6'], b: 'y'});
    assert.equal((await mergeFile('content/a.json', base, base.replace('"x"', '"z"'), '')).conflicts.length, 1);
  });
});

describe('a text of the page and its file', () => {
  const file = (o: object) => ({from: JSON.stringify(o), text: JSON.stringify(o)});
  const files = {
    [HOME]: file({lead: 'Read *more* on the [shop page](/shop).', left: '{count} left in {{batch}}', same: 'Shop'}),
    'content/copy/chrome.json': file({same: 'Shop'}),
    'content/products/openfc-lite.json': file({specs: [['Input', '3–6S* LiPo (9.0–25.2 V)'], ['Size', '26.9 × 26.9 mm']]}),
  };
  const index = buildIndex(files);
  it('is found by its words, through markup and filled-in numbers', () => {
    assert.deepEqual(find(index, 'Read more on the  shop page.', []), [{file: HOME, path: 'lead'}]);
    assert.deepEqual(find(index, '12 left in batch 2', []), [{file: HOME, path: 'left'}]);
    assert.deepEqual(find(index, 'Not in a file', []), []);
  });
  it('is looked for in the file of the page first', () => {
    assert.equal(find(index, 'Shop', [HOME])[0]!.file, HOME);
    assert.equal(find(index, 'Shop', [])[0]!.file, 'content/copy/chrome.json');
  });
  it('is found when the page shows it shorter', () => {
    const file = 'content/products/openfc-lite.json';
    assert.deepEqual(like(index, '3-6S*', [file]), [{file, path: 'specs.0.1'}]);
    assert.deepEqual(find(index, '26.9x26.9 mm', [file]), [{file, path: 'specs.1.1'}]);
  });
});
