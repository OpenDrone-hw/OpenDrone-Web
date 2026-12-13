import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {PRODUCT_CONTENT} from './product-content.ts';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const home = JSON.parse(read('../../content/copy/home.json')) as Record<string, string>;

test('each OpenESC scene gives the same input ceiling as its product page', () => {
  for (const [model, tier, limit] of [['od3', '20×20', '25.2 V'], ['od5', '30×30', '33.6 V']]) {
    const {beats} = JSON.parse(read(`../../public/models/${model}/studio.json`)) as {beats: Array<{id: string; note: string}>};
    const note = beats.find((beat) => beat.id === 'esc')?.note;
    assert.equal(note, `4-in-1, AM32, ${limit} max`);
    assert.equal(PRODUCT_CONTENT.openesc.variants?.[tier].subtitle, `${note}, ${tier.replace('×', 'x')}`);
  }
});

test('the build card shows "parts, not a drone" in words taken from build_help', () => {
  assert.match(home.build_note, /^Parts, not a ready-to-fly drone\./);
  const rest = home.build_note.replace(/^Parts, not a ready-to-fly drone\. /, '');
  assert.ok(home.build_help.includes(rest), 'second sentence is verbatim from build_help');
  assert.match(read('../components/HeroBuildGuide.tsx'), /<Txt id="home\.build_note" as="p" className="hero-build-ship" \/>/);
});
