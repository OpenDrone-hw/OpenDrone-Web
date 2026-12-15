import assert from 'node:assert/strict';
import fs from 'node:fs';
import {test} from 'node:test';
import {campaignHttpStatus, skuHealth} from './campaign-health.ts';
import {appCampaignStatus} from './commerce/app-campaign-status.ts';
import {parseCampaignConfig} from './preorder-campaign.ts';
import type {Catalog} from './catalog.ts';

const CONFIG = parseCampaignConfig(JSON.parse(fs.readFileSync('content/preorders.json', 'utf8')));
const SKUS = Object.keys(CONFIG.skus);
const CANCELLED = CONFIG.cancelled ?? [];
const LIVE = SKUS.find((sku) => !CANCELLED.includes(sku))!;

/** Every campaign SKU open except the cancelled ones, which are sold out; `closed` also sold out. */
const word = (closed?: string) => (sku: string) =>
  CANCELLED.includes(sku) || sku === closed ? 'sold_out' : 'preorder';

test('content/preorders.json cancels OpenRX Lite (without U.FL) and OpenRX Gemini', () => {
  assert.deepEqual([...CANCELLED].sort(), ['OPENRX-GEMINI', 'OPENRX-LITE']);
});

test('Shopify mode: cancelled SKUs sold out, every live SKU open: 200, cancelled still reported', () => {
  const read = word();
  const h = skuHealth(SKUS, CANCELLED, (sku) => ({word: read(sku), ordered: 0}));
  assert.equal(h.allOpen, true);
  assert.equal(campaignHttpStatus(h.allOpen, true), 200);
  for (const sku of CANCELLED) assert.deepEqual(h.skus[sku], {open: false, availability: 'sold_out', ordered: 0, cancelled: true});
  assert.equal(h.skus[LIVE].cancelled, undefined);
});

test('Shopify mode: a live SKU closed: 503', () => {
  const read = word(LIVE);
  const h = skuHealth(SKUS, CANCELLED, (sku) => ({word: read(sku), ordered: 0}));
  assert.equal(h.allOpen, false);
  assert.equal(campaignHttpStatus(h.allOpen, true), 503);
});

test('Shopify mode: holds not ok still answers 503', () => {
  assert.equal(campaignHttpStatus(true, false), 503);
});

const catalog = (closed?: string) =>
  ({
    campaign_counts: 'verified',
    products: [{variants: SKUS.map((sku) => ({sku, availability: word(closed)(sku), campaign: {ordered: 1}}))}],
  }) as unknown as Catalog;

test('app mode: cancelled SKUs sold out, every live SKU open: 200, cancelled still reported', () => {
  const s = appCampaignStatus(catalog(), null, SKUS, CANCELLED);
  assert.equal(campaignHttpStatus(s.allOpen, true), 200);
  for (const sku of CANCELLED) assert.equal(s.skus[sku].cancelled, true);
});

test('app mode: a live SKU closed: 503', () => {
  const s = appCampaignStatus(catalog(LIVE), null, SKUS, CANCELLED);
  assert.equal(campaignHttpStatus(s.allOpen, true), 503);
});

test('app mode: the app not answering is still 503', () => {
  assert.equal(appCampaignStatus(null, 'down', SKUS, CANCELLED).allOpen, false);
});

test('content/preorders.json cancels only SKUs its campaign lists', () => {
  for (const sku of CANCELLED) assert.ok(CONFIG.skus[sku], sku);
});

test('the parser refuses a cancelled list that is not SKU strings', () => {
  const body = JSON.parse(fs.readFileSync('content/preorders.json', 'utf8')) as Record<string, unknown>;
  assert.throws(() => parseCampaignConfig({...body, cancelled: 'OPENRX-LITE'}), /cancelled must be a list of SKUs/);
  assert.throws(() => parseCampaignConfig({...body, cancelled: [1]}), /cancelled must be a list of SKUs/);
});
