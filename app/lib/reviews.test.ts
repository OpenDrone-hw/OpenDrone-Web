import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {loadReviews, productReviews, resetReviewsMemo, reviewsFromMetafields, shortName, summarize} from './reviews.ts';

const shop = (id: string, date: string, extra: Record<string, unknown> = {}) => ({
  uuid: id,
  rating: 5,
  title: '',
  body: 'Excellent workmanship.',
  body_html: '<p>Excellent workmanship.</p>',
  reviewer_name: 'Pablo Carracedo García',
  is_anonymous_reviewer: false,
  verified_buyer: true,
  created_at: date,
  is_shop_review: true,
  product_url: '/',
  reply_content: null,
  pictures_urls: [],
  ...extra,
});

const grid = JSON.stringify({
  all_reviews: {reviews: [shop('a', '2026-11-16T12:02:03Z'), shop('b', '2026-12-16T08:40:49Z', {reviewer_name: 'Anonymous', is_anonymous_reviewer: true})]},
  store_reviews: {reviews: [shop('a', '2026-11-16T12:02:03Z')]},
});
const fc = JSON.stringify({
  reviews: [
    shop('c', '2026-12-01T10:00:00Z', {
      rating: 3,
      is_shop_review: false,
      product_url: '/products/openfc-lite?variant=1',
      product_variant_title: '30×30',
      body: 'OSD <b>blank</b> with LEDs on',
      reply_content: '<p>Known issue, see #80.</p><p>Fixed in 2026.6.3.</p>',
      pictures_urls: [{huge: 'https://judgeme.imgix.net/x.jpg'}, 'javascript:alert(1)'],
    }),
  ],
});

describe('reviews', () => {
  it('reads every published review once, newest first', () => {
    const reviews = reviewsFromMetafields(grid, [{handle: 'openfc-lite', value: fc}, {handle: 'openesc', value: null}]);
    assert.deepEqual(reviews.map((r) => r.id), ['b', 'c', 'a']);
  });

  it('keeps a product review on its product and a shop review on none', () => {
    const set = {reviews: reviewsFromMetafields(grid, [{handle: 'openfc-lite', value: fc}])};
    const [review] = productReviews(set, 'openfc-lite');
    assert.equal(review!.variant, '30×30');
    assert.equal(set.reviews.find((r) => r.id === 'a')!.handle, null);
  });

  it('names a review of a frame bought under the old option value 3F', () => {
    const raw = shop('f', '2026-12-01T10:00:00Z', {is_shop_review: false, product_url: '/products/openframe', product_variant_title: '3" Freestyle'});
    const [review] = reviewsFromMetafields(null, [{handle: 'openframe', value: JSON.stringify({reviews: [raw]})}]);
    assert.equal(review!.variant, '3F');
  });

  it('keeps the product of an out-of-store review the shop list has no link for', () => {
    const raw = shop('d', '2027-04-20T10:00:00Z', {is_shop_review: false, product_url: '/'});
    const reviews = reviewsFromMetafields(JSON.stringify({all_reviews: {reviews: [raw]}}), [{handle: 'openesc', value: JSON.stringify({reviews: [raw]})}]);
    assert.deepEqual(reviews.map((r) => r.handle), ['openesc']);
  });

  it('shows a first name and an initial, never a full name, and nothing for an anonymous reviewer', () => {
    assert.equal(shortName('Pablo Carracedo García'), 'Pablo C.');
    assert.equal(shortName('PoisonDwarf'), 'PoisonDwarf');
    assert.equal(shortName('Anonymous'), null);
    assert.equal(shortName('Jan', true), null);
  });

  it('keeps text only: the body as written, the reply without HTML, photos only over https', () => {
    const [review] = reviewsFromMetafields(null, [{handle: 'openfc-lite', value: fc}]);
    assert.equal(review!.body, 'OSD <b>blank</b> with LEDs on');
    assert.equal(review!.reply, 'Known issue, see #80.\n\nFixed in 2026.6.3.');
    assert.deepEqual(review!.photos, ['https://judgeme.imgix.net/x.jpg']);
  });

  it('breaks a line of a reply once, whichever side of the <br> the source breaks on, and keeps blank lines', () => {
    const reply = (html: string) =>
      reviewsFromMetafields(null, [{handle: 'x', value: JSON.stringify({reviews: [shop('r', '2026-12-01T10:00:00Z', {reply_content: html})]})}])[0]!.reply;
    for (const br of ['<br>', '<br />\n', '\n<br />', '<br/>\r\n']) assert.equal(reply(`<p>one${br}two</p>`), 'one\ntwo', JSON.stringify(br));
    assert.equal(reply('one<br />\n<br />\ntwo'), 'one\n\ntwo');
    assert.equal(reply('<p>one\n<br />two</p>\n\n<p>three</p>'), 'one\ntwo\n\nthree');
  });

  it('skips broken entries and survives broken JSON', () => {
    assert.deepEqual(reviewsFromMetafields('{not json', [{handle: 'x', value: JSON.stringify({reviews: [{uuid: 'z', rating: 9, created_at: '2026'}]})}]), []);
  });

  it('summarises average and count', () => {
    const reviews = reviewsFromMetafields(grid, [{handle: 'openfc-lite', value: fc}]);
    assert.deepEqual(summarize(reviews), {value: 4.33, count: 3});
    assert.equal(summarize([]), null);
  });

  it('loads once, serves the memory copy, and is empty without Shopify access', async () => {
    resetReviewsMemo();
    assert.deepEqual(await loadReviews({}, null), {reviews: []});
    let calls = 0;
    const fetcher = (async () => {
      calls += 1;
      return new Response(JSON.stringify({data: {shop: {metafield: {value: grid}}, products: {nodes: [{handle: 'openfc-lite', metafield: {value: fc}}]}}}));
    }) as typeof fetch;
    const env = {SHOPIFY_STORE_DOMAIN: 'x.myshopify.com', SHOPIFY_ADMIN_API_TOKEN: 't'};
    assert.equal((await loadReviews(env, null, fetcher, 1000)).reviews.length, 3);
    assert.equal((await loadReviews(env, null, fetcher, 2000)).reviews.length, 3);
    assert.equal(calls, 1);
    resetReviewsMemo();
  });

  it('keeps the last good copy when Shopify fails', async () => {
    resetReviewsMemo();
    const env = {SHOPIFY_STORE_DOMAIN: 'x.myshopify.com', SHOPIFY_ADMIN_API_TOKEN: 't'};
    const ok = (async () => new Response(JSON.stringify({data: {shop: {metafield: {value: grid}}, products: {nodes: []}}}))) as typeof fetch;
    const down = (async () => new Response('', {status: 502})) as typeof fetch;
    await loadReviews(env, null, ok, 0);
    assert.equal((await loadReviews(env, null, down, 10 * 60_000 + 1)).reviews.length, 2);
    resetReviewsMemo();
  });
});
