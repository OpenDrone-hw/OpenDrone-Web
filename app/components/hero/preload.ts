/*
 * Hero asset downloads, without three.js: one shared cache of the model
 * folders' JSON and GLB bytes, so a page can start the downloads before the
 * scene's JavaScript has arrived (they run in parallel with it), warm the next
 * drone while the visitor reads, and the loader (assets.ts) then finds the
 * bytes already there. Import this module freely: it pulls in no 3D code.
 *
 *   preloadAssembly('od5', 'high', {chunks: 1})  first screen: JSON and the first chunk,
 *                                    alongside the scene's JavaScript
 *   preloadAssembly('od5', 'low')    every chunk in build order
 *   preloadAssembly('od3', 'idle')   when the main thread is idle: the other drone
 *   preloadScene()                   the loader and three.js themselves (a JS chunk)
 *
 * Priorities: 'high' fetches now at high fetch priority (the first chunk goes
 * out alone so it lands first, then three at a time); 'low' fetches now at low
 * priority; 'idle' waits for requestIdleCallback (or 1.5 s) before each
 * request. A later 'high' or 'low' request for a file still waiting on idle
 * starts it at once. Failed requests leave the cache, so a retry refetches.
 */

export type Priority = 'high' | 'low' | 'idle';
export type Chunk = {id: string; label: string; file: string; bytes: number};

// /public is served with a long max-age and these files are not content
// hashed: Vite's base is the per-deployment path, a free build id.
const V = encodeURIComponent((import.meta.env.BASE_URL || '/').replace(/[^a-z0-9]/gi, '').slice(-24) || 'dev');
export const modelUrl = (folder: string, file: string) => `/models/${folder}/${file}?v=${V}`;

/** Build order: a drone is put together frame first. */
export const ORDER = ['frame', 'esc', 'fc', 'rx', 'video', 'drive'];
const rank = (c: Chunk, order: readonly string[]) => {
  const id = c.id.toLowerCase();
  const i = order.findIndex((k) => id === k || id.includes(`open${k}`) || id.endsWith(`-${k}`));
  return i < 0 ? order.length : i;
};
export const sortChunks = (chunks: readonly Chunk[], order: readonly string[] = ORDER) =>
  [...chunks].sort((a, b) => rank(a, order) - rank(b, order));

/** Run `fn` when the main thread is idle (or after `timeout` ms at the latest). */
export function whenIdle(fn: () => void, timeout = 1500) {
  if (typeof requestIdleCallback === 'function') {
    const id = requestIdleCallback(fn, {timeout});
    return () => cancelIdleCallback(id);
  }
  const t = setTimeout(fn, Math.min(timeout, 300));
  return () => clearTimeout(t);
}

type Entry<T> = {promise: Promise<T>; start: (priority: 'high' | 'low') => void; started: boolean};
const cache = new Map<string, Entry<unknown>>();

/** A download that fails after a stall instead of hanging forever. */
async function download(url: string, priority: 'high' | 'low', ms: number, as: 'json' | 'bytes') {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(new DOMException('timed out', 'TimeoutError')), ms);
  try {
    const r = await fetch(url, {signal: c.signal, priority} as RequestInit);
    if (!r.ok) throw new Error(`${url} ${r.status}`);
    return as === 'json' ? await r.json() : await r.arrayBuffer();
  } finally {
    clearTimeout(t);
  }
}

function get<T>(url: string, priority: Priority, ms: number, as: 'json' | 'bytes'): Promise<T> {
  let e = cache.get(url) as Entry<T> | undefined;
  if (!e) {
    let go!: (p: 'high' | 'low') => void;
    const promise = new Promise<T>((resolve, reject) => {
      go = (p) => {
        download(url, p, ms, as).then(resolve as (v: unknown) => void, (err: unknown) => {
          cache.delete(url);
          reject(err);
        });
      };
    });
    const entry: Entry<T> = {
      promise,
      started: false,
      start(p) {
        if (entry.started) return;
        entry.started = true;
        go(p);
      },
    };
    void promise.catch(() => {});
    cache.set(url, entry as Entry<unknown>);
    e = entry;
  }
  const entry = e;
  if (priority === 'idle') whenIdle(() => entry.start('low'));
  else entry.start(priority);
  return entry.promise;
}

export const fetchModelJson = <T>(folder: string, file: string, priority: Priority = 'high') =>
  get<T>(modelUrl(folder, file), priority, 20_000, 'json');
export const fetchModelBytes = (folder: string, file: string, priority: Priority = 'low') =>
  get<ArrayBuffer>(modelUrl(folder, file), priority, 45_000, 'bytes');

/**
 * Every chunk of a folder, downloading in build order: the first alone (on a
 * shared link parallel downloads all finish late), then at most three at a
 * time. Returns one promise per chunk, in the given order.
 */
export function chunkDownloads(folder: string, chunks: readonly Chunk[], priority: Priority): Array<Promise<ArrayBuffer>> {
  const out: Array<Promise<ArrayBuffer>> = [];
  const gates: Array<() => void> = [];
  const started = chunks.map(
    (_, i) =>
      new Promise<void>((r) => {
        gates[i] = r;
      }),
  );
  let next = 0;
  let inFlight = 0;
  let firstPending = true;
  const launch = () => {
    while (next < chunks.length && inFlight < (firstPending ? 1 : 3)) {
      const i = next++;
      inFlight++;
      gates[i]();
      const p = fetchModelBytes(folder, chunks[i].file, priority === 'high' ? (i === 0 ? 'high' : 'low') : priority);
      void p
        .catch(() => {})
        .finally(() => {
          inFlight--;
          if (i === 0) firstPending = false;
          launch();
        });
    }
  };
  chunks.forEach((c, i) => out.push(started[i].then(() => fetchModelBytes(folder, c.file, 'low'))));
  launch();
  return out;
}

const warmed = new Map<string, Promise<void>>();
/**
 * Start (or upgrade) the downloads a drone needs: its JSON, then its chunks in
 * build order (`chunks`: only the first N, e.g. 1 for the first frame while
 * the scene's JavaScript is still on the wire). Idempotent and safe to call
 * early and often; resolves when those bytes are in memory (nothing is parsed
 * or sent to the GPU).
 */
export function preloadAssembly(folder: string, priority: Priority = 'low', opts: {order?: readonly string[]; chunks?: number} = {}): Promise<void> {
  const key = `${folder}|${priority}|${opts.chunks ?? 'all'}`;
  let w = warmed.get(key);
  if (!w) {
    w = (async () => {
      for (const f of ['twill-normal.png', 'twill-aniso.png']) void fetchModelBytes('carbon', f, priority).catch(() => {});
      const [manifest] = await Promise.all([
        fetchModelJson<{chunks: Chunk[]}>(folder, 'chunks.json', priority),
        fetchModelJson(folder, 'studio.json', priority),
        fetchModelJson(folder, 'explode.json', priority),
      ]);
      const list = sortChunks(manifest.chunks, opts.order).slice(0, opts.chunks ?? Infinity);
      await Promise.all(chunkDownloads(folder, list, priority));
    })();
    w.catch(() => warmed.delete(key));
    warmed.set(key, w);
  }
  return w;
}

/** The scene's JavaScript (three.js, the GLB loader, the studio): one lazy chunk. */
export const preloadScene = () => import('./assets').then(() => undefined);
