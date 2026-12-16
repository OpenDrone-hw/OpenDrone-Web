import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {isReviewLinkPath, redactReviewPath, withReviewOrigin} from './review-path.ts';

const URL_ = 'https://opendrone.be/review/r1.7.abc';
const post = (headers: Record<string, string>, url = URL_) => new Request(url, {method: 'POST', body: 'a=1', headers});

describe('review link path', () => {
  it('is a path with a token, never the public list', () => {
    assert.equal(isReviewLinkPath('/review/r1.7.abc'), true);
    assert.equal(isReviewLinkPath('/review/r1.7.abc/stop'), true);
    assert.equal(isReviewLinkPath('/review/r1.7.abc.data'), true);
    for (const p of ['/reviews', '/reviews/', '/review', '/review/', '/products/review/x']) assert.equal(isReviewLinkPath(p), false, p);
  });

  it('leaves no token in a logged path or URL', () => {
    assert.equal(redactReviewPath('/review/r1.7.abc/stop'), '/review');
    assert.equal(redactReviewPath(`${URL_}?edit=SKU`), 'https://opendrone.be/review');
    assert.equal(redactReviewPath('https://opendrone.be/reviews?sort=low'), 'https://opendrone.be/reviews?sort=low');
  });

  it('restores a null origin only when the browser says same-origin, on a review link', async () => {
    const fixed = withReviewOrigin(post({Origin: 'null', 'Sec-Fetch-Site': 'same-origin'}));
    assert.equal(fixed.headers.get('Origin'), 'https://opendrone.be');
    assert.equal(await fixed.text(), 'a=1');
    const kept: Array<[Record<string, string>, string?]> = [
      [{Origin: 'null', 'Sec-Fetch-Site': 'cross-site'}],
      [{Origin: 'null', 'Sec-Fetch-Site': 'same-site'}],
      [{Origin: 'null'}],
      [{Origin: 'null', 'Sec-Fetch-Site': 'same-origin'}, 'https://opendrone.be/cart'],
    ];
    for (const [headers, url] of kept) assert.equal(withReviewOrigin(post(headers, url)).headers.get('Origin'), 'null');
    assert.equal(withReviewOrigin(post({Origin: 'https://evil.example', 'Sec-Fetch-Site': 'same-origin'})).headers.get('Origin'), 'https://evil.example');
  });
});
