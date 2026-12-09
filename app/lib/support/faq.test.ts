import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {it} from 'node:test';
import {faqEntries, faqLedeKey} from './faq.ts';

const copy = JSON.parse(readFileSync(new URL('../../../content/copy/support.json', import.meta.url), 'utf8')) as Record<string, string>;
const t = (key: string) => copy[key] ?? '';

it('shows the self-service FAQ only while the account order pages work', () => {
  const all = faqEntries(t, true);
  assert.equal(all.length, Number(copy.faq_count));
  const off = faqEntries(t, false);
  // Off: only "Where is my order?" stays; nothing that needs the app.
  assert.deepEqual(off, [1]);
  for (const i of off) assert.doesNotMatch(`${t(`faq_${i}_q`)} ${t(`faq_${i}_a`)}`, /choose|Order more|Paid with another email/);
  assert.equal(faqLedeKey(false), 'faq_lede_off');
  assert.match(t('faq_lede_off'), /ticket/);
});

it('promises nothing the shop does not do', () => {
  const text = Object.entries(copy).filter(([k]) => /^faq_\d+_a$/.test(k)).map(([, v]) => v).join('\n');
  assert.doesNotMatch(text, /second order|ships with the first|Add items from the order/);
  assert.match(copy.faq_3_a, /new order with its own payment and shipping/);
  assert.doesNotMatch(text, /once the order is paid/);
});
