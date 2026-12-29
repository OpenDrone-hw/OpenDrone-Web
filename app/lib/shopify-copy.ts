/**
 * Something the site reads from Shopify's Admin API and keeps for a while:
 * asked again after FRESH_SECONDS, and served for at most `staleSeconds`
 * while Shopify does not answer. In memory and in the Worker cache. An answer
 * that `parse` refuses drops both.
 */
import {adminGraphql, type AdminEnv} from './preorder-fulfilment.ts';

const FRESH_SECONDS = 600;

type Copy<T> = {at: number; value: T};

export function shopifyCopy<D, T>(name: string, query: string, parse: (data: D) => T, staleSeconds = FRESH_SECONDS) {
  let memo: Copy<T> | null = null;
  return {
    /** Test hook. */
    reset(): void {
      memo = null;
    },
    /** Never throws: null with no answer and no recent copy. `fresh` asks Shopify whatever is kept, and is null without an answer. */
    async load(
      env: Partial<AdminEnv>,
      cache: Cache | null = (globalThis as {caches?: {default?: Cache}}).caches?.default ?? null,
      fetcher: typeof fetch = fetch,
      now = Date.now(),
      fresh = false,
    ): Promise<T | null> {
      const age = (copy: Copy<T> | null) => (copy ? now - copy.at : Infinity);
      if (!fresh && memo && age(memo) < FRESH_SECONDS * 1000) return memo.value;
      const key = new Request(`https://${name}.invalid/v2`);
      const hit = cache && !fresh ? ((await cache.match(key).then((r) => r?.json()).catch(() => null)) as Copy<T> | null) : null;
      if (age(hit) < age(memo)) memo = hit;
      if (!fresh && memo && age(memo) < FRESH_SECONDS * 1000) return memo.value;
      if (!env.SHOPIFY_STORE_DOMAIN?.trim() || !env.SHOPIFY_ADMIN_API_TOKEN?.trim()) return null;
      let answered = false;
      try {
        const answer = await adminGraphql<D>(env as AdminEnv, query, {}, fetcher);
        answered = true;
        memo = {at: now, value: parse(answer)};
        if (cache) {
          await cache
            .put(key, new Response(JSON.stringify(memo), {headers: {'content-type': 'application/json', 'cache-control': `max-age=${staleSeconds}`}}))
            .catch(() => {});
        }
        return memo.value;
      } catch (error) {
        console.error(`[${name}]`, error instanceof Error ? error.message : 'error');
        if (answered) {
          // Shopify says it is not so any more: what is kept is wrong, not just old.
          memo = null;
          await cache?.delete(key).catch(() => false);
        }
        return !fresh && memo && age(memo) < staleSeconds * 1000 ? memo.value : null;
      }
    },
  };
}
