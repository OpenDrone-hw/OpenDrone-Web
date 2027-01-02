import {describe, it} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {changesIn, leafLabel, rowsOf, setAt, spans, wordsIn} from './leaves.ts';

const read = (file: string) => fs.readFileSync(new URL(`../../content/${file}`, import.meta.url), 'utf8');
const PRODUCT = `{
  "$route": "/products/x",
  "fileNumber": "01",
  "lead": "Six \\"mosfets\\".",
  "specs": [
    ["Continuous", "40 A"],
    ["Input", null]
  ],
  "steps": [{"title": "One", "text": ["a", "b"]}, {"title": "Two", "text": ["c"]}],
  "off": 10,
  "list": []
}
`;

describe('spans', () => {
  it('reads every content file the way JSON.parse does', () => {
    const dir = new URL('../../content/', import.meta.url);
    for (const file of fs.readdirSync(dir, {recursive: true, encoding: 'utf8'}).filter((f) => f.endsWith('.json'))) {
      const text = read(file);
      assert.deepEqual(spans(text).get('')!.value, JSON.parse(text), file);
    }
  });
});

describe('setAt', () => {
  it('changes the characters of one value and no other, whatever the layout', () => {
    for (const file of ['preorders.json', 'team.json', 'copy/home.json', 'products/openesc.json']) {
      const text = read(file);
      const [path, {value}] = [...spans(text)].find(([p, s]) => typeof s.value === 'string' && !p.startsWith('$'))!;
      const next = setAt(text, path, `${value as string} x`);
      assert.equal(next.length, text.length + 2, file);
      assert.equal(setAt(next, path, value), text, file);
    }
  });
  it('writes a list in the indent of its place', () => {
    assert.match(setAt('{\n  "a": [\n    "x"\n  ]\n}\n', 'a', ['x', 'y']), /^\{\n {2}"a": \[\n {4}"x",\n {4}"y"\n {2}\]\n\}\n$/);
  });
  it('refuses a path that is not there', () => {
    assert.throws(() => setAt(PRODUCT, 'leed', 'x'), /nothing at leed/);
  });
});

describe('wordsIn', () => {
  it('leaves the part of a box line alone, and only there', () => {
    const text = JSON.stringify({inTheBox: [{qty: '4×', part: 'o-rings', item: 'O-rings, M3'}], pins: [{part: 'Gyro'}]});
    assert.deepEqual(wordsIn(text).map((l) => l.path), ['inTheBox.0.qty', 'inTheBox.0.item', 'pins.0.part']);
  });
  it('lists the sentences and leaves codes, addresses and numbers out', () => {
    assert.deepEqual(wordsIn(PRODUCT).map((l) => l.path), ['lead', 'specs.0.0', 'specs.0.1', 'specs.1.0', 'steps.0.title', 'steps.0.text.0', 'steps.0.text.1', 'steps.1.title', 'steps.1.text.0']);
  });
});

describe('the line on top of every page', () => {
  it('keeps its link in the list, filled in or not', () => {
    for (const link of ['', '/newsletter', 'https://example.com']) assert.ok(wordsIn(JSON.stringify({announcement_link: link})).length, link);
  });
});

describe('changesIn', () => {
  const change = (path: string, value: unknown) => changesIn(JSON.parse(PRODUCT), JSON.parse(setAt(PRODUCT, path, value)));
  it('names one text that changed', () => {
    assert.deepEqual(change('specs.0.1', '45 A'), [{path: 'specs.0.1', from: '40 A', to: '45 A'}]);
  });
  it('reads a row that is moved, added or taken out as one change of the list', () => {
    for (const value of [['b', 'a'], ['a'], ['a', 'b', 'b']]) assert.deepEqual(change('steps.0.text', value), [{path: 'steps.0.text', from: ['a', 'b'], to: value}]);
  });
});

describe('rows and names', () => {
  it('finds the lists a text is a row of; a spec is one row, not two', () => {
    assert.deepEqual(rowsOf(PRODUCT, 'steps.0.text.1'), [{list: 'steps.0.text', index: 1, length: 2}, {list: 'steps', index: 0, length: 2}]);
    assert.deepEqual(rowsOf(PRODUCT, 'specs.0.1'), [{list: 'specs', index: 0, length: 2}]);
    assert.deepEqual(rowsOf(PRODUCT, 'lead'), []);
  });
  it('names a text so a person knows which one it is', () => {
    assert.equal(leafLabel('specs.0.1', PRODUCT), 'specs: Continuous');
    assert.equal(leafLabel('specs.0.0', PRODUCT), 'specs 1, its name');
    assert.equal(leafLabel('steps.1.title', PRODUCT), 'steps 2, title');
    assert.equal(leafLabel('lead', PRODUCT), 'lead');
  });
});
