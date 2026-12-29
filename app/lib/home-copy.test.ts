import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const home = JSON.parse(read('../../content/copy/home.json')) as Record<string, string>;

test('the 5-inch scene names the OpenESC-30x30 rating: 60 A per motor', () => {
  const studio = read('../../public/models/od5/studio.json');
  assert.match(studio, /"note": "4in1, AM32, 60A per motor"/);
  const esc = read('../../content/products/openesc.json');
  assert.match(esc, /"subtitle": "[^"]*\b60A\b/, 'source of the figure');
  assert.match(read('../../public/models/od3/studio.json'), /"note": "4in1, AM32, 40A"/, '3-inch (20x20) unchanged');
});

test('the build card says what is not in it', () => {
  assert.ok(home.build_note.trim());
  assert.match(read('../components/HeroBuildGuide.tsx'), /<Txt id="home\.build_note" as="p" className="hero-build-ship" \/>/);
});
