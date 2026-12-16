import assert from 'node:assert/strict';
import fs from 'node:fs';
import {describe, it, mock} from 'node:test';
import type {AppEnv} from './commerce/app-api.ts';
import {asksFirmware, checkValues, cleanForm, closeEdit, loadReviewForm, openEdit, openItems, ownReviewsEnabled, packForm, standingErrors, standingProblem, startValues, stopReviews, submitReviewForm, tokenShaped} from './review-form.ts';

const ENV = {APP_API_URL: 'https://app.example', APP_PROJECT: 'p', SESSION_SECRET: 's', REVIEWS_SOURCE: 'app'} as AppEnv & {REVIEWS_SOURCE: string};
const TOKEN = `r1.7.${'a'.repeat(43)}`;
const item = (sku: string, handle: string, review: unknown = null) => ({sku, handle, title: sku, variant: null, image: null, revision: null, review});
const waiting = {id: '1', rating: 4, title: 'Kept title', body: 'Good', tags: {flown: 'yes', experience: 'some'}, state: 'waiting', publish_on: '2026-12-19T10:00:00Z'};
const FORM = {
  order_ref_short: '#1',
  name: 'Jo',
  items: [item('FC', 'openfc-lite'), item('STRAP', 'battery-strap'), item('RX', 'openrx', waiting)],
  questions: [{key: 'flown', label_key: 'x', options: ['yes', 'no']}, {key: 'firmware', label_key: 'x', options: null}, {key: 'unknown'}],
};
const form = cleanForm(FORM)!;

type Call = {name: string; args: Record<string, unknown>};
function app(answers: Record<string, unknown>) {
  const calls: Call[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    const name = url.split('/').pop()!;
    calls.push({name, args: JSON.parse(String(init.body)) as Record<string, unknown>});
    if (!(name in answers)) throw new Error('down');
    return new Response(JSON.stringify(answers[name]), {headers: {'content-type': 'application/json'}});
  }) as unknown as typeof fetch;
  return {calls, fetcher};
}
function post(fields: Record<string, string>, origin = 'https://opendrone.be', path = '') {
  return new Request(`https://opendrone.be/review/${TOKEN}${path}`, {method: 'POST', body: new URLSearchParams({form: packForm(form), ...fields}), headers: {Origin: origin}});
}
const no = (code: string) => ({ok: false, error: {code, detail: ''}});

describe('review form', () => {
  it('is open only with the app source and an app address', () => {
    assert.equal(ownReviewsEnabled({}), false);
    assert.equal(ownReviewsEnabled({REVIEWS_SOURCE: 'judgeme', APP_API_URL: 'x'}), false);
    assert.equal(ownReviewsEnabled({REVIEWS_SOURCE: 'both'}), false);
    assert.equal(ownReviewsEnabled({REVIEWS_SOURCE: 'both', APP_API_URL: 'x'}), true);
  });

  it('refuses a malformed link without asking the app, and answers the same for an unknown one', async () => {
    const {calls, fetcher} = app({'reviews.form': no('not_found')});
    assert.equal(tokenShaped(TOKEN), true);
    assert.deepEqual(await loadReviewForm(ENV, 'r1.7.x', fetcher), {state: 'invalid'});
    assert.equal(calls.length, 0);
    assert.deepEqual(await loadReviewForm(ENV, TOKEN, fetcher), {state: 'invalid'});
    assert.deepEqual(await loadReviewForm(ENV, TOKEN, app({}).fetcher), {state: 'down'});
    assert.deepEqual(await loadReviewForm(ENV, TOKEN, app({'reviews.form': no('unauthorized')}).fetcher), {state: 'down'});
  });

  it('keeps known questions and images the page may load, and survives its own hidden field', () => {
    assert.deepEqual(form.questions, ['flown', 'firmware']);
    const images = ['https://cdn.shopify.com/a.jpg', '/shop-media/a.jpg', '//evil.example/a.jpg', 'https://evil.example/a.jpg', 'javascript:x'];
    const cleaned = cleanForm({items: images.map((image, i) => ({sku: `s${i}`, image}))})!;
    assert.deepEqual(cleaned.items.map((i) => i.image), [images[0], images[1], null, null, null]);
    assert.deepEqual(cleanForm(JSON.parse(packForm(form))), form);
    assert.equal(cleanForm({items: []}), null);
  });

  it('asks firmware of boards only', () => {
    assert.deepEqual(form.items.map((i) => asksFirmware(form, i)), [true, false, true]);
  });

  it('opens what is not reviewed, with earlier answers to the shared questions', () => {
    assert.deepEqual(openItems(form), [0, 1]);
    assert.equal(startValues(form, [0]).experience, 'some');
    assert.equal(startValues(form, [0]).name, 'Jo');
  });

  const two = cleanForm({
    ...FORM,
    items: [item('FC', 'openfc-lite', {...waiting, name: 'Jo', tags: {experience: 'first', use: 'racing'}}), item('RX', 'openrx', {...waiting, name: '', tags: {experience: 'veteran'}}), item('STRAP', 'battery-strap')],
  })!;

  it('edits a review with its own answers and name, not those of the first product', () => {
    const edited = openEdit(two, startValues(two, openItems(two)), 'RX');
    assert.equal(edited.experience, 'veteran');
    assert.equal(edited.use, '');
    assert.equal(edited.name, '');
    assert.deepEqual(Object.keys(edited.items), ['1']);
    // An app that does not send the name yet: the one of the order.
    assert.equal(openEdit(form, startValues(form, [0, 1]), 'RX').name, 'Jo');
    const published = cleanForm({...FORM, items: [item('RX', 'openrx', {...waiting, state: 'published'})]})!;
    assert.deepEqual(openEdit(published, startValues(published, []), 'RX').items, {});
  });

  it('keeps what was typed for another product through edit, save and cancel', async () => {
    const pack = (extra: Record<string, string>) => {
      const body = new URLSearchParams({form: packForm(two), open_2: '1', rating_2: '4', body_2: 'typed for the strap', name: 'New name', experience: 'first', use: 'racing', ...extra});
      return new Request(`https://opendrone.be/review/${TOKEN}`, {method: 'POST', body, headers: {Origin: 'https://opendrone.be'}});
    };
    const {calls, fetcher} = app({'reviews.submit': {ok: true, data: {saved: []}}});
    const edit = await submitReviewForm(pack({edit: 'RX'}), ENV, TOKEN, fetcher);
    assert.ok(edit.state === 'form' && edit.view.problem === null);
    assert.equal(calls.length, 0);
    assert.equal(edit.view.values.items[2]!.body, 'typed for the strap');
    assert.equal(edit.view.values.items[1]!.body, 'Good');
    assert.equal(edit.view.values.name, 'New name'); // changed by hand: kept
    assert.equal(edit.view.values.experience, 'veteran'); // untouched: the edited review's own

    const cancelled = closeEdit(two, edit.view.values);
    assert.deepEqual(Object.keys(cancelled.items), ['2']);
    assert.equal(cancelled.items[2]!.body, 'typed for the strap');

    await submitReviewForm(pack({open_1: '1', rating_1: '2', body_1: 'edited'}), ENV, TOKEN, fetcher);
    assert.deepEqual((calls[0]!.args.items as Array<{sku: string; body: string}>).map((i) => [i.sku, i.body]), [['RX', 'edited'], ['STRAP', 'typed for the strap']]);
  });

  it('names the field that is wrong and skips a product left alone', () => {
    const v = {rating: 0, body: '', flown: '', firmware: '', problem: false};
    const all = (items: Record<number, typeof v>, name = '') => checkValues({name, experience: '', use: '', items});
    assert.deepEqual(all({0: v, 1: v}), {problem: 'none_rated', errors: {rating_0: 'rating_missing'}});
    assert.deepEqual(all({0: {...v, rating: 5}, 1: v}), {problem: null, errors: {}});
    assert.deepEqual(all({0: {...v, rating: 5}}, 'jo@example.com').errors, {name: 'name_email'});
    assert.deepEqual(all({0: {...v, rating: 5}, 1: {...v, body: 'x'}}).errors, {rating_1: 'rating_missing'});
    assert.deepEqual(all({0: {...v, rating: 5, body: 'x'.repeat(4001), firmware: 'x'.repeat(41)}}, 'x'.repeat(41)).errors, {body_0: 'body_long', firmware_0: 'firmware_long', name: 'name_long'});
  });

  it('drops the error of a changed field, and the message with the last one', () => {
    const errors = {rating_0: 'rating_missing', firmware_1: 'firmware_long'} as const;
    const one = standingErrors('check_fields', errors, ['rating_0', 'body_0']);
    assert.deepEqual(one, {firmware_1: 'firmware_long'});
    assert.equal(standingProblem('check_fields', one), 'check_fields');
    assert.equal(standingProblem('check_fields', standingErrors('check_fields', errors, ['rating_0', 'firmware_1'])), null);
    // Stars on any product answer "rate at least one"; other fields do not.
    assert.deepEqual(standingErrors('none_rated', {rating_0: 'rating_missing'}, ['rating_2']), {});
    assert.deepEqual(standingErrors('none_rated', {rating_0: 'rating_missing'}, ['name']), {rating_0: 'rating_missing'});
    assert.equal(standingProblem('down', {}), 'down');
  });

  it('sends the rated products only, as plain text, and keeps a title on edit', async () => {
    const {calls, fetcher} = app({'reviews.submit': {ok: true, data: {saved: []}}});
    const out = await submitReviewForm(post({open_0: '1', rating_0: '2', body_0: ' a\r\nb\u0007\u202e\ufffd\tc ', flown_0: 'maybe', firmware_0: '4.5', open_1: '1', rating_1: '0', open_2: '1', rating_2: '3', name: ' Jo\n '}), ENV, TOKEN, fetcher);
    assert.deepEqual(out, {state: 'saved'});
    assert.deepEqual(calls[0]!.args, {
      project: 'p',
      token: TOKEN,
      name: 'Jo',
      items: [
        {sku: 'FC', rating: 2, title: '', body: 'a\nb c', tags: {firmware: '4.5'}},
        {sku: 'RX', rating: 3, title: 'Kept title', body: '', tags: {}},
      ],
    });
  });

  it('gives the typed text back when the app is down or the POST came from elsewhere, and never logs the token', async () => {
    const warn = mock.method(console, 'warn', () => {});
    const fields = {open_0: '1', rating_0: '1', body_0: 'typed'};
    const down = await submitReviewForm(post(fields), ENV, TOKEN, app({}).fetcher);
    assert.ok(down.state === 'form' && down.view.problem === 'down' && down.view.values.items[0]!.body === 'typed');
    const {calls, fetcher} = app({'reviews.submit': {ok: true, data: {}}});
    const foreign = await submitReviewForm(post(fields, 'https://evil.example'), ENV, TOKEN, fetcher);
    assert.ok(foreign.state === 'form' && foreign.view.problem === 'reload');
    assert.equal(calls.length, 0);
    const limited = await submitReviewForm(post(fields), ENV, TOKEN, app({'reviews.submit': no('rate_limited')}).fetcher);
    assert.ok(limited.state === 'form' && limited.view.problem === 'too_many');
    assert.ok(warn.mock.calls.length > 0);
    assert.doesNotMatch(JSON.stringify(warn.mock.calls.map((c) => c.arguments)), /r1\./);
    warn.mock.restore();
  });

  it('leaves out a review published meanwhile, names it, saves the rest and loses no text', async () => {
    const warn = mock.method(console, 'warn', () => {});
    const closed = {ok: true, data: {...FORM, items: [FORM.items[0], FORM.items[1], item('RX', 'openrx', {...waiting, state: 'published'})]}};
    const submits: Array<Array<{sku: string}>> = [];
    const appWith = (second: unknown) =>
      (async (url: string, init: RequestInit) => {
        const {items} = JSON.parse(String(init.body)) as {items: Array<{sku: string}>};
        if (url.endsWith('reviews.submit')) submits.push(items);
        const answer = url.endsWith('reviews.form') ? closed : items.some((i) => i.sku === 'RX') ? no('conflict') : second;
        return new Response(JSON.stringify(answer), {headers: {'content-type': 'application/json'}});
      }) as unknown as typeof fetch;
    const fields = {open_0: '1', rating_0: '5', body_0: 'for the FC', open_2: '1', rating_2: '1', body_2: 'too late'};

    const out = await submitReviewForm(post(fields), ENV, TOKEN, appWith({ok: true, data: {saved: [{sku: 'FC', id: 1, publish_on: '2026-12-22'}]}}));
    assert.ok(out.state === 'form' && out.view.problem === 'rest_saved');
    assert.deepEqual(submits.map((s) => s.map((i) => i.sku)), [['FC', 'RX'], ['FC']]);
    assert.deepEqual(out.view.unsaved, {2: 'too late'});
    assert.deepEqual([out.view.form.items[0]!.review!.body, out.view.form.items[0]!.review!.publishOn], ['for the FC', '2026-12-22']);
    assert.deepEqual(Object.keys(out.view.values.items), ['1']);

    // The second call fails: the rest stays typed, and the lost text goes along with the next try.
    const down = await submitReviewForm(post(fields), ENV, TOKEN, appWith(no('rate_limited')));
    assert.ok(down.state === 'form' && down.view.problem === 'too_many');
    assert.equal(down.view.values.items[0]!.body, 'for the FC');
    assert.deepEqual(down.view.unsaved, {2: 'too late'});
    const next = await submitReviewForm(post({open_0: '1', unsaved_2: 'too late'}), ENV, TOKEN, appWith({}));
    assert.ok(next.state === 'form' && next.view.unsaved[2] === 'too late');

    // Only the published one was sent.
    const alone = await submitReviewForm(post({open_2: '1', rating_2: '1', body_2: 'too late'}), ENV, TOKEN, appWith({}));
    assert.ok(alone.state === 'form' && alone.view.problem === 'already_published' && alone.view.unsaved[2] === 'too late');
    warn.mock.restore();
  });

  it('never lets React Router navigate on a review page: it would ask /__manifest for the token', () => {
    const read = (file: string) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    for (const file of ['components/ReviewForm.tsx', 'routes/review.$token.tsx', 'routes/review.$token_.stop.tsx', 'routes/review.$token_.$.tsx']) {
      const used = [...read(file).matchAll(/import \{([^}]*)\} from 'react-router'/g)].flatMap((m) => m[1]!.split(',').map((n) => n.replace('type', '').trim()));
      assert.deepEqual(used.filter((n) => !['data', 'redirect', 'AppLoadContext', 'useRouteLoaderData'].includes(n)), [], file);
    }
  });

  it('stops the mails by a same-origin POST only', async () => {
    const {calls, fetcher} = app({'reviews.optout': {ok: true, data: {ok: true}}});
    assert.equal(await stopReviews(post({}, 'https://evil.example', '/stop'), ENV, TOKEN, fetcher), 'reload');
    assert.equal(calls.length, 0);
    assert.equal(await stopReviews(post({}, undefined, '/stop'), ENV, TOKEN, fetcher), 'done');
    assert.equal(await stopReviews(post({}, undefined, '/stop'), ENV, TOKEN, app({'reviews.optout': no('not_found')}).fetcher), 'invalid');
  });
});
