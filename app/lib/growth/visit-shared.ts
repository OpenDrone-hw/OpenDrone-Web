/** What the browser half (visits.ts) and the Worker half (visit-server.ts) of the own visit statistics share. */

/** 16 random bytes as base64url: a visit, an event. */
export const VISIT_ID = /^[A-Za-z0-9_-]{22}$/;

/** The cart form field that carries the visit to the cart action. */
export const VISIT_FIELD = 'attr_visit';

/** The cart attributes it becomes: the visit of the first add, and the visit that went to checkout. */
export const VISIT_ATTRIBUTE = {added: '_visit', checkout: '_visit_checkout'} as const;

/** The whole feature: only an explicit "1" turns it on. */
export function visitStatsOn(env: {VISIT_STATS_ENABLED?: string} | null | undefined): boolean {
  return env?.VISIT_STATS_ENABLED === '1';
}

export function randomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
