import assert from 'node:assert/strict';
import {test} from 'node:test';
import {parseChangelist} from './changelist.ts';

test('parses intro and rows, strips LCSC codes', () => {
  const md = `# Changes for the next revision

Known changes. The current boards ship as they are.

| Change | Why |
| --- | --- |
| Gate driver A (C41414478) -> B (C44606223) | Lower part cost |
| Move the hole | |
`;
  const c = parseChangelist(md);
  assert.equal(c.intro, 'Known changes. The current boards ship as they are.');
  assert.deepEqual(c.rows, [
    {change: 'Gate driver A -> B', why: 'Lower part cost'},
    {change: 'Move the hole', why: ''},
  ]);
});
