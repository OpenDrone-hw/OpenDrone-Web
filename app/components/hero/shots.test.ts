import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {describe, it} from 'node:test';
import {SHOTS, captionAlpha, focusAt, holdCentre, playhead, shotScroll, timeline} from './shots.ts';

const segs = timeline(SHOTS);

describe('hero film timeline', () => {
  it('runs from 0 to 1 without gaps, in shot order', () => {
    assert.equal(segs[0].start, 0);
    assert.ok(Math.abs(segs[segs.length - 1].end - 1) < 1e-9);
    for (let i = 0; i < segs.length; i++) {
      assert.ok(segs[i].start <= segs[i].travelEnd && segs[i].travelEnd <= segs[i].end, `shot ${SHOTS[i].id}`);
      if (i) assert.equal(segs[i].start, segs[i - 1].end);
    }
  });

  it('holds the first shot at the top and the last at the bottom', () => {
    assert.deepEqual([playhead(segs, 0).holding, playhead(segs, 1).holding], [0, SHOTS.length - 1]);
    assert.equal(playhead(segs, -1).holding, 0);
    assert.equal(playhead(segs, 2).holding, SHOTS.length - 1);
  });

  it('travels between neighbours with an eased progress', () => {
    const s = segs[2];
    const ph = playhead(segs, (s.start + s.travelEnd) / 2);
    assert.deepEqual([ph.from, ph.to, ph.holding], [1, 2, -1]);
    assert.ok(Math.abs(ph.t - 0.5) < 1e-9);
  });

  it('shows a caption only around its hold', () => {
    for (const [i, s] of segs.entries()) {
      if (!SHOTS[i].beat) continue;
      assert.equal(captionAlpha(s, (s.start + s.travelEnd) / 2 - (s.travelEnd - s.start) * 0.2), 0, `${SHOTS[i].id} in travel`);
      assert.equal(captionAlpha(s, holdCentre(s)), 1, `${SHOTS[i].id} mid hold`);
    }
  });

  it('crossfades the dim between two different subjects through dark', () => {
    const i = SHOTS.findIndex((s) => s.id === 'esc');
    const s = segs[i];
    const mid = playhead(segs, (s.start + s.travelEnd) / 2);
    assert.ok(focusAt(SHOTS, mid).amount < 1e-6);
    assert.equal(focusAt(SHOTS, playhead(segs, holdCentre(s))).shot, i);
  });
});

describe('hero deep links', () => {
  it('land on the hold of the named shot, aliases included', () => {
    const at = (id: string) => holdCentre(segs[SHOTS.findIndex((s) => s.id === id)]);
    assert.equal(shotScroll('fc'), at('fc'));
    assert.equal(shotScroll('motors'), at('motor'));
    assert.equal(shotScroll('radio'), at('rx'));
    for (const h of ['build', 'build-guide', 'kit', 'parts']) assert.equal(shotScroll(h), at('built'), h);
    assert.equal(shotScroll('nope'), null);
  });
});

describe('hero shots against the shipped assemblies', () => {
  for (const size of ['od3', 'od5']) {
    const dir = new URL(`../../../public/models/${size}/`, import.meta.url);
    const explode = JSON.parse(readFileSync(new URL('explode.json', dir), 'utf8')) as {
      units: Array<{id: string; kind: string}>;
      groups: Record<string, string[]>;
    };
    const studio = JSON.parse(readFileSync(new URL('studio.json', dir), 'utf8')) as {beats: Array<{id: string; title: string; note: string}>};
    const kind = new Map(explode.units.map((u) => [u.id, u.kind]));
    it(`${size}: every focus group, frame kind and beat exists`, () => {
      for (const shot of SHOTS) {
        if (shot.focus) {
          const ids = explode.groups[shot.focus];
          assert.ok(ids?.length, `${size} ${shot.id}: group ${shot.focus}`);
          for (const k of shot.frameKinds ?? []) assert.ok(ids.some((id) => kind.get(id) === k), `${size} ${shot.id}: kind ${k}`);
        }
        if (shot.beat) {
          const b = studio.beats.find((x) => x.id === shot.beat);
          assert.ok(b?.title && b.note, `${size} ${shot.id}: beat copy`);
        }
      }
    });
  }
});
