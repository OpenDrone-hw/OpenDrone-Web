import assert from 'node:assert/strict';
import fs from 'node:fs';
import {describe, it} from 'node:test';
import {bySku, catalogHasPreorders, toRootCards, withoutBuyNow, type Catalog} from './catalog.ts';
import {applyCampaign, parseCampaignConfig, type CampaignConfig} from './preorder-campaign.ts';
import {mapShopifyCatalog} from './shopify-storefront.ts';
import {choiceCatalogData, CHOICE_IDS, CHOICE_POLICY} from './batch-choice-fixture.ts';
import {regionFor} from './region.ts';
import {paidBatchMessage} from './shopify-cart-action.ts';
import {barOffers, boardsInStock, geoBarText, type GeoAvailabilityRegion} from './geo-availability.ts';
import {preordersWithSteps} from '../../test/preorders-with-steps.ts';

/**
 * The integration of the three PRs (batch 2 confirmed, buy now or pre-order,
 * regions): the offers a visitor sees follow `Region.lanes`, one region
 * answer for every surface.
 */

const CONFIG: CampaignConfig = {
  ...parseCampaignConfig(preordersWithSteps()),
  choiceFrom: '2026-11-20T10:00:00Z',
};
const NOW = new Date('2026-11-21T12:00:00Z');
const FC = 'OPENFC-LITE-2020';

const live = (): Catalog =>
  applyCampaign(
    mapShopifyCatalog(choiceCatalogData(), 'open-drone-test.myshopify.com', JSON.stringify(CHOICE_POLICY), '1', 'default', true),
    CONFIG,
    {},
    NOW,
    'EU',
  );

describe('batch model: offers follow region.lanes', () => {
  it('Buy now lane only for a known EU country', () => {
    for (const [country, buyNow] of [['BE', true], ['DE', true], ['GB', false], ['CH', false], ['NO', false], ['US', false], ['CA', false], ['AU', false], [null, false]] as const) {
      assert.equal(regionFor(country, country ? 'geo' : 'default', true).lanes.buyNow, buyNow, String(country));
    }
  });

  it('an EU catalog read for a buyer without the lane holds no Buy now offer, only the pre-order', () => {
    const catalog = live();
    assert.equal(bySku(catalog, FC)!.variant.offer, 'buy_now', 'fixture: the EU catalog sells batch 1');
    const plain = withoutBuyNow(catalog);
    const variant = bySku(plain, FC)!.variant;
    assert.equal(variant.offer, 'preorder');
    assert.equal(variant.merchandise_id, CHOICE_IDS[FC].preorder);
    assert.equal(variant.preorder_offer, undefined);
    assert.equal(variant.price, bySku(catalog, FC)!.variant.preorder_offer!.price, 'the pre-order price, never retail');
    assert.ok(plain.products.every((p) => p.variants.every((v) => v.offer !== 'buy_now')));
    assert.equal(catalogHasPreorders(plain), true);
  });

  it('leaves a catalog without Buy now untouched (same object)', () => {
    const plain = withoutBuyNow(live());
    assert.equal(withoutBuyNow(plain), plain);
  });
});

describe('batch model: the ordinary shop names no batch', () => {
  it('the bar names no pre-order or batch month for a stock-only catalog', () => {
    for (const locale of ['en', 'nl', 'fr'] as const) {
      for (const region of ['eu', 'import', 'intl', 'us', 'fallback'] as GeoAvailabilityRegion[]) {
        for (const short of [false, true]) {
          const text = geoBarText(region, locale, short, 'stock');
          assert.equal(text !== null, region === 'eu' || region === 'us', `${locale} ${region}`);
          assert.doesNotMatch(text ?? '', /pre-?order|précommande|2027|march|maart|mars|batch/i, `${locale} ${region} ${short}`);
        }
      }
    }
  });
});

describe('availability bar follows the offers the buyer can see', () => {
  it('checks both offers on one board and scopes the line to the product page', () => {
    const cards = toRootCards(live());
    assert.equal(barOffers(cards), 'mixed');
    assert.equal(barOffers(cards, 'openfc-lite'), 'mixed');
    assert.equal(barOffers(cards, 'openmotor'), 'preorder');
    // Lite and Gemini are not made: they do not hide what the other receivers offer.
    const rx = structuredClone(cards.find((p) => p.handle === 'openmotor')!);
    rx.handle = 'openrx';
    rx.variants.nodes = ['Lite', 'Lite-UFL'].map((value) => ({...rx.variants.nodes[0], availableForSale: value !== 'Lite', selectedOptions: [{name: 'Model', value}]}));
    assert.equal(barOffers([rx], 'openrx'), 'preorder');
    assert.equal(barOffers(toRootCards(withoutBuyNow(live()))), 'preorder');
    assert.equal(barOffers(cards, 'unknown'), null);
  });

  it('names only the boards that are in stock', () => {
    const cards = toRootCards(live());
    const line = (products: typeof cards, short = false) => geoBarText('eu', 'en', short, 'mixed', undefined, false, boardsInStock(products));
    assert.match(line(cards)!, /^FC and ESC in stock, /);
    for (const variant of cards.find((p) => p.handle === 'openesc')!.variants.nodes) variant.availableForSale = false;
    assert.equal(barOffers(cards), 'mixed');
    assert.match(line(cards)!, /^FC in stock, /);
    assert.match(line(cards, true)!, /^FC in stock, /);
    assert.match(line(cards.filter((p) => p.handle !== 'openfc-lite'))!, /^In stock, /);
  });

  it('never promotes an unavailable variant or an empty catalog', () => {
    const board = toRootCards(live()).find((p) => p.handle === 'openfc-lite')!;
    for (const variant of board.variants.nodes) variant.preorderOffer = null;
    assert.equal(barOffers([board]), 'stock');
    board.variants.nodes[0].availableForSale = false;
    assert.equal(barOffers([board], board.handle), null);
    for (const variant of board.variants.nodes) variant.campaign!.paidLeft = 0;
    assert.equal(barOffers([board]), null);
    assert.equal(barOffers([]), null);
  });
});

describe('batch model: a country the shop cannot sell to', () => {
  it('the bar takes the buy box words, never a ship date (source guard)', () => {
    const layout = fs.readFileSync(new URL('../components/PageLayout.tsx', import.meta.url), 'utf8');
    assert.match(layout, /note=\{[^}]*notSoldNote\(/);
    const bar = fs.readFileSync(new URL('../components/AvailabilityBanner.tsx', import.meta.url), 'utf8');
    assert.match(bar, /note \?\? geoBarText\(/);
  });
  it('blocked and unreachable countries have neither lane', () => {
    for (const country of ['RU', 'KP', 'ZW', 'PR']) {
      const region = regionFor(country, 'geo', true);
      assert.deepEqual(region.lanes, {buyNow: false, preorder: false}, country);
      assert.equal(region.shipping.available, false, country);
    }
  });
});

describe('batch model: no funding condition left in customer words', () => {
  it('the paid-batch limit message names no target', () => {
    for (const left of [1, 5]) for (const inCart of [0, 2]) assert.doesNotMatch(paidBatchMessage(left, 'In stock in Belgium', inCart), /target|funding/i);
  });
});

describe('batch model: failures read as what they are', () => {
  const page = fs.readFileSync(new URL('../routes/products.$handle.tsx', import.meta.url), 'utf8');
  it('a refused Buy now explains itself even when the Buy now card is gone (source guard)', () => {
    assert.match(page, /\{expressRefusal && choiceOn \? <p className="cart-alert" role="alert">/);
    assert.doesNotMatch(page, /\{offerChoice && expressRefusal \?/);
  });
  it('a 503 (cart or catalog down a moment) shows its own message, not "unexpected error" (source guard)', () => {
    const root = fs.readFileSync(new URL('../root.tsx', import.meta.url), 'utf8');
    assert.match(root, /errorStatus === 503 && errorMessage \?/);
  });
  it('only a visit to /markets tolerates an unavailable header catalog (source guard)', () => {
    const root = fs.readFileSync(new URL('../root.tsx', import.meta.url), 'utf8');
    assert.match(root, /request\.method !== 'GET' \|\| !onMarkets\(new URL\(request\.url\)\) \|\| error instanceof Response\) throw error/);
    assert.match(root, /onMarkets\(currentUrl\) !== onMarkets\(nextUrl\)\) return true/);
    assert.match(root, /familyProducts: catalog \? toRootCards\(catalog\) : \[\]/);
  });
});

describe('batch model: flag off is the page it was', () => {
  it('the add-on slot (partner tick row, full build link) needs BATCH_CHOICE (source guard)', () => {
    const page = fs.readFileSync(new URL('../routes/products.$handle.tsx', import.meta.url), 'utf8');
    assert.match(page, /const addonShown = Boolean\(choiceOn && /);
  });
});

describe('batch model: ordinary shop chrome (source guards; the browser suite renders it)', () => {
  const read = (rel: string) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
  it('header, footer and the home build block drop pre-order words once nothing is pre-order', () => {
    assert.match(read('../components/Header.tsx'), /headerMenuGroups\(ordinaryShop\)/);
    assert.match(read('../components/Footer.tsx'), /root\?\.ordinaryShop \? SHOP_LINKS\.filter\(\(link\) => link\.to !== '\/preorder'\)/);
    const hero = read('../components/HeroBuildChoice.tsx');
    assert.match(hero, /ordinary \? say\('choice_add_in_stock'/);
    assert.match(hero, /ordinary\s+\? say\('choice_status_in_stock'/);
    assert.match(read('../routes/preorder.tsx'), /!catalogHasPreorders\(catalog\)\) throw redirect\('\/products', 302\)/);
    assert.match(read('../root.tsx'), /ordinaryShop: batchChoiceOn\(context\.env\) && catalog !== null && catalog\.products\.length > 0 && !catalogHasPreorders\(catalog\)/);
  });
});
