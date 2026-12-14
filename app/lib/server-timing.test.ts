import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {createTimings, loaderTimingName} from './server-timing.ts';

describe('server timing', () => {
  it('reports each name once, with its longest wait', async () => {
    let t = 0;
    const timing = createTimings(() => t);
    await timing.time('catalog', async () => {
      t += 30;
    });
    await timing.time('catalog', async () => {
      t += 10;
    });
    await assert.rejects(timing.time('paid', async () => {
      t += 5;
      throw new Error('down');
    }));
    assert.equal(timing.header(), 'catalog;dur=30.0, paid;dur=5.0');
  });

  it('is empty when nothing was timed', () => {
    assert.equal(createTimings().header(), '');
  });

  it('names a loader by its route', () => {
    assert.equal(loaderTimingName('root'), 'loader-root');
    assert.equal(loaderTimingName('routes/products.$handle'), 'loader-products._handle');
  });
});
