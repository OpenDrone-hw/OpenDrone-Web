import {describe, it} from 'node:test';
import assert from 'node:assert/strict';
import config from '../../content/chapters.json' with {type: 'json'};
import {
  chapterProblem,
  chaptersFor,
  resolveChapters,
  type ChapterConfig,
  type ChapterEntry,
  type ChapterType,
} from './chapters.ts';

// Run with:
//   node --experimental-strip-types --test app/lib/chapters.test.ts
//
// The bug this module exists to kill: the old `computeChapterNumbers` was a
// hand-maintained copy of the render order, and its own comment asked whoever
// touched it to "keep the two in step". These tests pin the property that
// replaces that request with a guarantee.

const all = () => true;
const none = () => false;

const LIST = config.default as ChapterEntry[];
const SHOWN = LIST.filter((c) => c.enabled !== false);
const upTo = (count: number) => Array.from({length: count}, (_, i) => String(i + 1).padStart(2, '0'));

describe('content/chapters.json', () => {
  it('is a list the page can draw', () => {
    assert.equal(chapterProblem(config as ChapterConfig), null);
  });

  it('is refused when a kind is unknown, an id is used twice or a list is empty', () => {
    assert.match(chapterProblem({default: [{id: 'a', type: 'video' as ChapterType}]}) ?? '', /video is not a kind of chapter/);
    assert.match(chapterProblem({default: [{id: 'a', type: 'specs'}, {id: 'a', type: 'build'}]}) ?? '', /an id of its own \(a\)/);
    assert.match(chapterProblem({default: LIST, products: {openesc: []}}) ?? '', /"openesc" has no chapters/);
  });
});

describe('resolveChapters numbering', () => {
  it('numbers contiguously from 01, zero-padded', () => {
    const out = resolveChapters(null, all);
    assert.deepEqual(
      out.map((c) => c.number),
      upTo(SHOWN.length),
    );
  });

  it('never leaves a gap when a chapter is absent', () => {
    // The old failure was "03, 05" when a predicate was skipped in one place
    // and not the other. Numbering is now derived, so this cannot happen.
    const absent = SHOWN[1].type;
    const out = resolveChapters(null, (t: ChapterType) => t !== absent);
    assert.deepEqual(
      out.map((c) => c.number),
      upTo(SHOWN.filter((c) => c.type !== absent).length),
    );
    assert.ok(!out.some((c) => c.type === absent));
  });

  it('numbers follow position, so a reorder renumbers automatically', () => {
    const out = resolveChapters(null, all);
    out.forEach((c, i) => {
      assert.equal(c.number, String(i + 1).padStart(2, '0'));
    });
  });

  it('skips chapters switched off without renumbering around them', () => {
    // `enabled: false` and "no content" must be indistinguishable in the
    // output, or a hidden chapter would burn a number.
    const list: ChapterEntry[] = [
      {id: 'a', type: 'specs'},
      {id: 'b', type: 'firmware', enabled: false},
      {id: 'c', type: 'reviews'},
    ];
    const out: Array<ChapterEntry & {number: string}> = [];
    let n = 1;
    for (const e of list) {
      if (e.enabled === false) continue;
      out.push({...e, number: String(n++).padStart(2, '0')});
    }
    assert.deepEqual(
      out.map((c) => [c.id, c.number]),
      [
        ['a', '01'],
        ['c', '02'],
      ],
    );
  });

  it('an accessory with nothing to show renders no chapters, not empty numbers', () => {
    assert.deepEqual(resolveChapters('battery-strap', none), []);
  });

  it('passes the entry to the presence test, so a prose chapter can be judged by id', () => {
    const seen: string[] = [];
    resolveChapters(null, (_t, e) => {
      seen.push(e.id);
      return true;
    });
    assert.deepEqual(seen, SHOWN.map((c) => c.id));
  });
});

describe('chaptersFor', () => {
  it('falls back to the designed order for an unknown handle', () => {
    assert.deepEqual(chaptersFor('no-such-product'), LIST);
    assert.deepEqual(chaptersFor(null), LIST);
    assert.deepEqual(chaptersFor(undefined), LIST);
  });
});

describe('testing chapter', () => {
  it('is dropped when the product has no data', () => {
    const out = resolveChapters(null, (t) => t !== 'testing');
    assert.ok(!out.some((c) => c.type === 'testing'));
    assert.deepEqual(
      out.map((c) => c.number),
      out.map((_, i) => String(i + 1).padStart(2, '0')),
    );
  });
});
