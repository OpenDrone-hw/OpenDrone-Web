/**
 * The "Orders, changes and returns" FAQ on /support. The entries listed in `faq_self_service` describe order
 * self-service, which only exists while the app's customer API is configured (selfServiceEnabled, the same gate as the
 * account's order pages): without it they are left out and the lede points to a ticket, so the page never describes
 * a feature that is off. Plain TypeScript, no imports: the browser and the node:test suites both load it.
 */
export type FaqText = (key: string) => string;

/** The FAQ entry numbers to show, in order. */
export function faqEntries(t: FaqText, selfService: boolean): number[] {
  const count = Number(t('faq_count')) || 0;
  const gated = new Set(
    t('faq_self_service')
      .split(',')
      .map((n) => Number(n.trim()))
      .filter((n) => Number.isInteger(n) && n > 0),
  );
  return Array.from({length: count}, (_, i) => i + 1).filter((i) => selfService || !gated.has(i));
}

/** The FAQ's lede: the account while self-service is on, a ticket while it is off. */
export const faqLedeKey = (selfService: boolean) => (selfService ? 'faq_lede' : 'faq_lede_off');
