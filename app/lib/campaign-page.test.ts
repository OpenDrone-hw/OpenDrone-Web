import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {readFileSync} from 'node:fs';
import {campaignStages} from './campaign-page.ts';

const read = <T,>(path: string): T => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as T;

describe('the stages of the pre-order batch', () => {
  it('reads everything before the current stage as done and the rest as next', () => {
    assert.deepEqual(campaignStages({stages: ['a', 'b', 'c'], stage: 'b'}).map((s) => s.state), ['done', 'now', 'next']);
  });

  it('refuses a stage that is not in the list', () => {
    assert.throws(() => campaignStages({stages: ['a'], stage: 'z'}), /not one of a/);
  });

  it('has a word for every stage of content/campaign.json', () => {
    const copy = read<Record<string, unknown>>('../../content/copy/preorder.json');
    for (const {key} of campaignStages(read<Parameters<typeof campaignStages>[0]>('../../content/campaign.json'))) assert.ok(copy[`stage_${key}`], key);
  });
});
