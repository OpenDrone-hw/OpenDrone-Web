import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {isReviewLinkPath, loggableError, redactReviewPath, withReviewOrigin} from './review-path.ts';

const URL_ = 'https://opendrone.be/review/r1.7.abc';
const post = (headers: Record<string, string>, url = URL_) => new Request(url, {method: 'POST', body: 'a=1', headers});

describe('review link path', () => {
  it('is a path with a token, never the public list', () => {
    assert.equal(isReviewLinkPath('/review/r1.7.abc'), true);
    assert.equal(isReviewLinkPath('/review/r1.7.abc/stop'), true);
    assert.equal(isReviewLinkPath('/review/r1.7.abc.data'), true);
    for (const p of ['/reviews', '/reviews/', '/review', '/review/', '/products/review/x']) assert.equal(isReviewLinkPath(p), false, p);
  });

  it('is the same page in any case, encoded or with a bad escape, as React Router matches it', () => {
    for (const p of ['/Review/r1.7.abc', '/REVIEW/x/stop', '/%72eview/x', '/r%65VIEW%2Fx', '//review/x', '/%72eview/x%zz']) {
      assert.equal(isReviewLinkPath(p), true, p);
      assert.equal(redactReviewPath(`https://opendrone.be${p}?a=1`), 'https://opendrone.be/review', p);
      assert.equal(redactReviewPath(p), '/review', p);
    }
    assert.equal(isReviewLinkPath('/%72eviews/x'), false);
  });

  it('logs an error without path or token, and any other error as it is', () => {
    const token = `r1.7.${'a'.repeat(43)}`;
    for (const path of [`/review/${token}/anything`, `/%72eview/${token}/x`]) {
      const error = new Error(`You made a POST request to "${path}" but did not provide an \`action\``);
      for (const e of [error, {status: 405, error}]) {
        const line = String(loggableError(e, `https://opendrone.be${path}`));
        assert.match(line, /did not provide/);
        assert.doesNotMatch(line, /r1\.|aaaa/);
      }
    }
    assert.doesNotMatch(String(loggableError(new Error(`bad ${token}`), 'https://opendrone.be/__manifest')), /aaaa/);
    const plain = new Error('x');
    assert.equal(loggableError(plain, 'https://opendrone.be/cart'), plain);
  });

  it('leaves no token in a logged path or URL', () => {
    assert.equal(redactReviewPath('/review/r1.7.abc/stop'), '/review');
    assert.equal(redactReviewPath(`${URL_}?edit=SKU`), 'https://opendrone.be/review');
    assert.equal(redactReviewPath('https://opendrone.be/reviews?sort=low'), 'https://opendrone.be/reviews?sort=low');
  });

  it('restores a null origin on a review link unless the browser says the POST is from another site', async () => {
    const fixed = withReviewOrigin(post({Origin: 'null', 'Sec-Fetch-Site': 'same-origin'}));
    assert.equal(fixed.headers.get('Origin'), 'https://opendrone.be');
    assert.equal(await fixed.text(), 'a=1');
    // Safari before 16.4 sends no Sec-Fetch-Site.
    assert.equal(withReviewOrigin(post({Origin: 'null'})).headers.get('Origin'), 'https://opendrone.be');
    const kept: Array<[Record<string, string>, string?]> = [
      [{Origin: 'null', 'Sec-Fetch-Site': 'cross-site'}],
      [{Origin: 'null', 'Sec-Fetch-Site': 'same-site'}],
      [{Origin: 'null'}, 'https://opendrone.be/cart'],
      [{Origin: 'null', 'Sec-Fetch-Site': 'same-origin'}, 'https://opendrone.be/cart'],
    ];
    for (const [headers, url] of kept) assert.equal(withReviewOrigin(post(headers, url)).headers.get('Origin'), 'null');
    assert.equal(withReviewOrigin(post({Origin: 'https://evil.example', 'Sec-Fetch-Site': 'same-origin'})).headers.get('Origin'), 'https://evil.example');
  });
});
