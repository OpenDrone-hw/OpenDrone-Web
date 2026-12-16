import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {loadReviews, productReviews, resetReviewsMemo, reviewsFromApp, reviewsFromMetafields, reviewsSource, shortName, summarize} from './reviews.ts';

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

const own = (id: string, date: string, extra: Record<string, unknown> = {}) => ({
  id, handle: 'openfc-lite', variant: '30×30', sku: 'X', rating: 2, title: '', body: 'OSD blank', name: 'Marek', verified: true, date,
  tags: {experience: 'veteran', use: 'sailing', flown: 'yes', firmware: '4.5.2', revision: null}, reply: 'Found it.', reply_date: '2026-12-11', photos: [], source: 'own',
  fixed: {issue_url: 'https://github.com/o/r/issues/80', revision: '2026.6.3'}, ...extra,
});

describe('reviews from the app', () => {
  const ENV = {APP_API_URL: 'https://app.example', APP_PROJECT: 'p', SHOPIFY_STORE_DOMAIN: 'x.myshopify.com', SHOPIFY_ADMIN_API_TOKEN: 't'};
  const both = (appAnswer: () => Response) => {
    const urls: string[] = [];
    const fetcher = (async (url: string) => {
      urls.push(String(url));
      return String(url).includes('/api/ops/')
        ? appAnswer()
        : new Response(JSON.stringify({data: {shop: {metafield: {value: grid}}, products: {nodes: [{handle: 'openfc-lite', metafield: {value: fc}}]}}}));
    }) as unknown as typeof fetch;
    return {urls, fetcher};
  };
  const answer = (reviews: unknown[]) => () =>
    new Response(JSON.stringify({ok: true, data: {version: '1', hold_days: 3, reviews}}), {headers: {'content-type': 'application/json'}});

  it('stays on Judge.me unless the source is exactly app or both', async () => {
    for (const v of [undefined, '', 'judgeme', 'App', '1']) assert.equal(reviewsSource({REVIEWS_SOURCE: v}), 'judgeme');
    resetReviewsMemo();
    const {urls, fetcher} = both(answer([own('o', '2026-12-10T00:00:00Z')]));
    const set = await loadReviews(ENV, null, fetcher, 1000);
    assert.deepEqual(Object.keys(set), ['reviews']);
    assert.equal(set.reviews.length, 3);
    assert.ok(urls.every((u) => !u.includes('/api/ops/')));
  });

  it('reads tags, the reply date and the fix, and drops what it does not know', () => {
    const {reviews, holdDays} = reviewsFromApp({hold_days: 5, reviews: [own('o', '2026-12-10T00:00:00Z'), own('bad', 'never'), own('zero', '2026-12-10', {rating: 0}), null, own('evil', '2026-12-09', {fixed: {issue_url: 'javascript:x', revision: '1'}})]});
    assert.equal(holdDays, 5);
    assert.deepEqual(reviews.map((r) => r.id), ['o', 'evil']);
    assert.deepEqual(reviews[0]!.tags, {experience: 'veteran', flown: 'yes', firmware: '4.5.2'});
    assert.deepEqual(reviews[0]!.fixed, {issueUrl: 'https://github.com/o/r/issues/80', revision: '2026.6.3'});
    assert.equal(reviews[0]!.replyDate, '2026-12-11');
    assert.equal(reviews[1]!.fixed, null);
  });

  it('shows an imported review once: by external id, or by its words when there is none', async () => {
    resetReviewsMemo();
    const imported = [
      own('i1', '2026-12-01T10:00:00Z', {source: 'judgeme', external_id: 'c', body: 'changed'}),
      own('i2', '2026-11-16T12:02:03Z', {source: 'judgeme', handle: null, rating: 5, body: 'Excellent workmanship.', name: 'Pablo Carracedo García'}),
    ];
    const {fetcher} = both(answer([...imported, own('o', '2026-12-10T00:00:00Z')]));
    const set = await loadReviews({...ENV, REVIEWS_SOURCE: 'both'}, null, fetcher, 1000);
    assert.deepEqual(set.reviews.map((r) => r.id), ['b', 'o', 'i1', 'i2']);
    assert.equal(set.reviews[3]!.name, 'Pablo C.');
    assert.equal(set.holdDays, 3);
    assert.ok(set.reviews.every((r) => !('imported' in r) && !('externalId' in r)));
  });

  it('keeps an import that names no product on its product page, with or without an external id', async () => {
    for (const extra of [{external_id: 'c'}, {date: '2026-12-01', rating: 3, body: 'OSD <b>blank</b> with LEDs on'}]) {
      resetReviewsMemo();
      const {fetcher} = both(answer([own('i1', '2026-12-01', {source: 'judgeme', handle: null, variant: null, ...extra})]));
      const set = await loadReviews({...ENV, REVIEWS_SOURCE: 'both'}, null, fetcher, 1000);
      assert.deepEqual(productReviews(set, 'openfc-lite').map((r) => [r.id, r.variant]), [['i1', '30×30']]);
      assert.equal(set.reviews.length, 3);
    }
  });

  it('reads the app alone with source app', async () => {
    resetReviewsMemo();
    const {urls, fetcher} = both(answer([own('o', '2026-12-10T00:00:00Z')]));
    assert.deepEqual((await loadReviews({...ENV, REVIEWS_SOURCE: 'app'}, null, fetcher, 1000)).reviews.map((r) => r.id), ['o']);
    assert.equal(urls.length, 1);
  });

  it('serves the edge copy when the app fails, and asks again only after a minute', async () => {
    resetReviewsMemo();
    const store = new Map<string, string>();
    const cache = {
      match: async (k: Request) => (store.has(k.url) ? new Response(store.get(k.url)) : undefined),
      put: async (k: Request, r: Response) => void store.set(k.url, await r.text()),
    } as unknown as Cache;
    const env = {...ENV, REVIEWS_SOURCE: 'app'};
    await loadReviews(env, cache, both(answer([own('o', '2026-12-10T00:00:00Z')])).fetcher, 0);
    resetReviewsMemo();
    const down = both(() => new Response('down', {status: 502}));
    assert.equal((await loadReviews(env, cache, down.fetcher, 60_001)).reviews.length, 1);
    assert.equal((await loadReviews(env, cache, down.fetcher, 60_002)).reviews.length, 1);
    assert.equal(down.urls.length, 1);
    resetReviewsMemo();
    assert.deepEqual(await loadReviews(env, null, down.fetcher, 0), {reviews: [], holdDays: 3});
    // The copy in memory serves a day, counted from the app's answer, not from the last failed try.
    resetReviewsMemo();
    const day = 86_400_000;
    await loadReviews(env, null, both(answer([own('o', '2026-12-10T00:00:00Z')])).fetcher, 0);
    assert.equal((await loadReviews(env, null, down.fetcher, day / 2)).reviews.length, 1);
    assert.equal((await loadReviews(env, null, down.fetcher, day - 1)).reviews.length, 1);
    assert.equal((await loadReviews(env, null, down.fetcher, day + 60_000)).reviews.length, 0);
    resetReviewsMemo();
  });
});
