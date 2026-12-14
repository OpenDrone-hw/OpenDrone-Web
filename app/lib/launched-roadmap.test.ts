import {describe, it} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {launchedStatusFlags, roadmapProductUrl, ROADMAP_SKUS} from './launched-roadmap.ts';
import {ROADMAP, resolveRoadmap} from './roadmap-data.ts';
import {parseCatalog, selectVariant, toCards} from './catalog.ts';
import {parseCampaignConfig} from './preorder-campaign.ts';

const config = parseCampaignConfig(
  JSON.parse(fs.readFileSync(new URL('../../content/preorders.json', import.meta.url), 'utf8')),
);

const status = (flags: Record<string, never> | ReturnType<typeof launchedStatusFlags>, id: string) =>
  resolveRoadmap(flags).find((r) => r.id === id)?.status;

describe('roadmapProductUrl', () => {
  const cards = toCards(parseCatalog(JSON.parse(fs.readFileSync(
    new URL('../../test/fixtures/catalog.json', import.meta.url), 'utf8',
  ))));
  const item = (id: string) => ROADMAP.find((r) => r.id === id)!;

  it('lands on the named board even when a different variant comes first', () => {
    for (const id of ['openfc_lite_30', 'openfc_lite_mini_20', 'openrx_mono', 'openrx_lite', 'openrx_gemini']) {
      const url = new URL(roadmapProductUrl(item(id), cards)!, 'https://opendrone.be');
      const product = cards.find((p) => `/products/${p.handle}` === url.pathname)!;
      const options = [...url.searchParams].map(([name, value]) => ({name, value}));
      assert.equal(selectVariant(product.variants.nodes, options)?.sku, ROADMAP_SKUS[id], id);
    }
  });

  it('preserves the quoted frame size without choosing a batch', () => {
    const nodes = [3, 5].map((size) => ({
      ...cards[0].variants.nodes[0],
      sku: `OPENFRAME-${size}`,
      selectedOptions: [{name: 'Batch', value: 'Buy now'}, {name: 'Model', value: `${size}" Freestyle`}],
    }));
    const frames = [{...cards[0], handle: 'openframe', variants: {nodes}}];
    assert.equal(roadmapProductUrl(item('openframe'), frames), '/products/openframe?Model=3%22+Freestyle');
    assert.equal(roadmapProductUrl(item('openframe_5'), frames), '/products/openframe?Model=5%22+Freestyle');
  });

  it('keeps the design link for a missing model or concept, and the family link for motors', () => {
    assert.equal(roadmapProductUrl(item('openrx_lite_ufl'), cards), null);
    assert.equal(roadmapProductUrl(item('openesc_30'), []), null);
    assert.equal(roadmapProductUrl({...item('openrx_mono'), status: 'planned'}, cards), null);
    assert.equal(roadmapProductUrl(item('motors'), cards), '/products/openmotor');
  });
});

describe('launchedStatusFlags', () => {
  it('files the boards with a paid first batch under beta on an open shop', () => {
    const flags = launchedStatusFlags({}, true, config);
    for (const id of ['openfc_lite_30', 'openfc_lite_mini_20', 'openesc_20', 'openesc_30']) {
      assert.equal(status(flags, id), 'beta', id);
    }
  });

  it('leaves funding-target boards and unlisted entries alone', () => {
    const flags = launchedStatusFlags({}, true, config);
    for (const id of ['openrx_lite', 'openrx_gemini', 'openframe', 'motors']) {
      assert.equal(status(flags, id), ROADMAP.find((r) => r.id === id)?.status, id);
    }
  });

  it('changes nothing while the shop is closed', () => {
    assert.deepEqual(launchedStatusFlags({}, false, config), {});
  });

  it('never lowers a status the topics already give', () => {
    const link = ROADMAP.find((r) => r.id === 'openesc_30')!.link!;
    const flags = launchedStatusFlags({[link]: 'launched'}, true, config);
    assert.equal(flags[link], 'launched');
  });

  it('maps every SKU to a campaign SKU', () => {
    for (const sku of Object.values(ROADMAP_SKUS)) {
      assert.ok(config.skus[sku], sku);
    }
  });
});
