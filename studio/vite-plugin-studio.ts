/**
 * The studio's server side: files, checks and the pull request. Dev only, by
 * construction rather than by promise.
 *
 * Three facts about this repo shape everything below.
 *
 * 1. In dev, `@cloudflare/vite-plugin` forwards requests into a workerd
 *    sandbox. Workerd has no filesystem and wrangler.toml sets no
 *    `nodejs_compat` flag, so a write handled anywhere downstream of that proxy
 *    cannot touch disk. This plugin therefore registers `order: 'pre'` and is
 *    listed BEFORE `cloudflare()` in vite.config.ts, and it never calls
 *    `next()` for a path it owns. It runs in
 *    the real Node process, which is the only place `node:fs` exists.
 *
 * 2. `apply: 'serve'` means the plugin is not part of `vite build` at all. There
 *    is no production code path to disable, because there is no production code.
 *
 * 3. The site itself never imports this file. It lives outside `app/`, so it
 *    cannot be pulled into the client or worker bundle by an accidental import.
 *
 * Everything it writes is a file `isEditable` (pull-request.ts) names, so every
 * edit shows up in `git diff`. No key passes through here: Git and `gh` use the
 * sign-in of this Mac, and nothing of it goes to the browser.
 */
import fs from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {loadEnv, type Plugin, type ViteDevServer} from 'vite';
import type {IncomingMessage, ServerResponse} from 'node:http';
import {changesIn} from '../app/studio/leaves.ts';
import {parseBuilds} from '../app/lib/build-recommendations.ts';
import type {ProductContent} from '../app/lib/product-content.ts';
import {salesModel} from '../app/lib/sales-model.ts';
import {mergeFile} from './merge.ts';
import {baseOf, changedFiles, isEditable, pullRequest, runTests, send as sendPullRequest, toNewestMain, type PullRequest} from './pull-request.ts';

/** URL prefix the studio talks to. Underscored so it cannot collide with a route. */
const API = '/__studio';

/** Hostnames that mean "this machine". */
const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/**
 * The absolute path of a file the studio may write, or null.
 *
 * `isEditable` is an exact shape, not a prefix, so `..` cannot pass it. The
 * second look is at the real filesystem: a symlink below `content/` would lead
 * outside the repository although its name is fine. "It is only dev" is no
 * reason to accept that: this process has the maintainer's permissions, and a
 * malicious page in a browser can POST to localhost.
 */
async function editablePath(repoRoot: string, rel: unknown): Promise<string | null> {
  if (typeof rel !== 'string' || !isEditable(rel)) return null;
  const abs = path.resolve(repoRoot, ...rel.split('/'));
  const real = await fs.realpath(abs).catch(() => fs.realpath(path.dirname(abs)).then((dir) => path.join(dir, path.basename(abs)), () => null));
  const root = await fs.realpath(repoRoot);
  return real === path.join(root, ...rel.split('/')) ? abs : null;
}

async function readBody(req: IncomingMessage, limitBytes = 2_000_000) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    // Bound the body so a runaway client cannot exhaust memory.
    if (size > limitBytes) throw new Error('body too large');
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function send(res: ServerResponse, status: number, body: unknown) {
  const json = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  // The studio is same-origin with the dev server. No CORS headers on purpose:
  // another origin should not be able to read the response.
  res.setHeader('cache-control', 'no-store');
  res.end(json);
}

/**
 * Serialise writes per target path.
 *
 * Rename-over-temp is only atomic against a CRASH. It does nothing about two
 * overlapping writes, and the first version of this file made that worse by
 * deriving the temp name from the target: both writers opened the same temp
 * file with O_TRUNC, the longer one's tail survived past the shorter one's
 * terminator, and the loser's rename hit ENOENT because the winner had already
 * moved the file away. Measured on 200 concurrent double-saves of one file:
 * 151 rounds left syntactically invalid JSON on disk and 198 returned a 500 for
 * a write that had partly landed.
 *
 * That is not theoretical for this studio. Cmd-S twice in quick succession, or
 * a token drag firing saves back to back, is exactly the shape. A corrupt
 * content file breaks the `import.meta.glob` and takes down every page that
 * imports it, and it fails the production build if committed.
 *
 * So: one promise chain per path, and a temp name nothing else can collide
 * with. Note macOS is case-insensitive, so the chain is keyed on the lowercased
 * path - otherwise `copy/A.json` and `copy/a.json` would be two chains writing
 * one file.
 */
const writeChains = new Map<string, Promise<unknown>>();

async function writeAtomic(abs: string, text: string) {
  const key = abs.toLowerCase();
  const prev = writeChains.get(key) ?? Promise.resolve();
  const next = prev.then(
    async () => {
      await fs.mkdir(path.dirname(abs), {recursive: true});
      const tmp = `${abs}.${process.pid}.${randomUUID()}.tmp`;
      try {
        await fs.writeFile(tmp, text, 'utf8');
        await fs.rename(tmp, abs);
      } catch (err) {
        // Never leave a stray temp file behind on a failed write.
        await fs.rm(tmp, {force: true}).catch(() => {});
        throw err;
      }
    },
    // A failed predecessor must not poison the queue for later writes.
    () => undefined,
  );
  writeChains.set(key, next.catch(() => undefined));
  await next;
}

/**
 * Keep the hero tuning tool out of the deployed site.
 *
 * `public/models/<design>/_studio.html` sits in `publicDir`, so Vite copies it
 * verbatim into `dist/client` and it would be served at
 * `opendrone.be/models/od3/_studio.html`. That predates the studio, but it is
 * still a developer tool on a public URL, and it now carries a save button
 * pointing at an endpoint that only exists in dev. The save would just 404, so
 * this is not a hole; it is a tool nobody outside the workshop should be handed.
 *
 * Deleting from the output rather than moving the file keeps the dev URL, the
 * asset pipeline that drops it beside its GLB, and `docs/hero-studio.md` all
 * working unchanged.
 */
export function heroStudioExcludePlugin(): Plugin {
  return {
    name: 'opendrone-studio-exclude-hero-tool',
    apply: 'build',
    async closeBundle() {
      const dir = path.resolve(process.cwd(), 'dist/client/models');
      const designs = await fs.readdir(dir).catch(() => [] as string[]);
      for (const d of designs) {
        const target = path.join(dir, d, '_studio.html');
        await fs
          .rm(target, {force: true})
          .then(() => undefined)
          .catch(() => undefined);
      }
    },
  };
}

export function studioPlugin(): Plugin {
  let repoRoot = process.cwd();

  return {
    name: 'opendrone-studio',
    apply: 'serve',
    configResolved(config) {
      repoRoot = config.root;
    },
    /**
     * A content file that the frame around every page reads (the cart drawer,
     * the header) cannot be replaced in a running page: its React contexts
     * would be new ones without a provider, and the page falls over. Such a
     * page loads again (app/entry.client.tsx); a page's own texts are replaced
     * in place, without its 3D scene starting over.
     */
    hotUpdate: {
      // After the other plugins, so nothing they add is still replaced in place.
      order: 'post',
      handler({file}) {
        if (this.environment.name !== 'client' || !isEditable(path.relative(repoRoot, file).split(path.sep).join('/'))) return undefined;
        const readers = new Set(this.environment.moduleGraph.getModulesByFile(file));
        for (const mod of readers) {
          if (mod.file === path.resolve(repoRoot, 'app/root.tsx')) {
            this.environment.hot.send({type: 'custom', event: 'studio:reload-page'});
            return [];
          }
          for (const importer of mod.importers) readers.add(importer);
        }
        return undefined;
      },
    },
    configureServer: {
      // `pre` puts this ahead of the Cloudflare plugin's workerd proxy, and the
      // plugin is also listed before `cloudflare()` in the plugins array: Vite
      // keeps registration order within the same `order` bucket.
      order: 'pre',
      handler(server: ViteDevServer) {
        // A file changed by the studio, by Git or by somebody else in this
        // folder: the open studio reads it again.
        let soon: ReturnType<typeof setTimeout> | undefined;
        server.watcher.on('all', (_event, abs) => {
          if (!isEditable(path.relative(repoRoot, abs).split(path.sep).join('/'))) return;
          clearTimeout(soon);
          soon = setTimeout(() => server.ws.send({type: 'custom', event: 'studio:changed'}), 150);
        });

        server.middlewares.use((req, res, next) => {
          const url = req.url ?? '';
          if (!url.startsWith(`${API}/`)) return next();

          /**
           * Three checks, because the obvious one is not enough.
           *
           * The first version only inspected Origin, compared it by hostname
           * alone, and accepted a request that had no Origin at all. That let
           * any page on any other localhost port write into `content/`, and it
           * accepted exactly the request shape a DNS-rebinding attack produces:
           * a cross-origin `<form enctype="text/plain">` POST is same-origin
           * from the browser's point of view after rebinding, and such
           * navigations do not reliably carry an Origin header.
           *
           * So: Host must be loopback (defeats rebinding, which relies on a
           * non-loopback Host), Origin if present must match this exact server
           * including port, and the body must be declared JSON, which no
           * simple-request form can send without triggering a preflight.
           */
          const host = (req.headers.host ?? '').split(':')[0];
          if (!LOOPBACK.has(host)) {
            return send(res, 403, {error: 'non-loopback host refused'});
          }

          const origin = req.headers.origin;
          if (origin) {
            let ok = false;
            try {
              const u = new URL(origin);
              ok = LOOPBACK.has(u.hostname) && u.host === req.headers.host;
            } catch {
              ok = false;
            }
            if (!ok) return send(res, 403, {error: 'cross-origin write refused'});
          }

          if (req.method === 'POST') {
            const ct = (req.headers['content-type'] ?? '').split(';')[0].trim();
            if (ct !== 'application/json') {
              return send(res, 415, {error: 'expected content-type: application/json'});
            }
          }

          void handle(req, res, url, repoRoot, server);
          return undefined;
        });
      },
    },
  };
}

/** What the studio is doing for a pull request, for the page that asks every second. */
type Job = {step: string | null; failed: string[]; error: string | null; pr: PullRequest | null; merged: PullRequest | null};
const job: Job = {step: null, failed: [], error: null, pr: null, merged: null};

/** `npm run studio` sets this: a worktree of its own, where a branch and a pull request may be made. */
const own = process.env.STUDIO === '1';

async function listFiles(repoRoot: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (dir: string) => {
    for (const e of await fs.readdir(path.join(repoRoot, dir), {withFileTypes: true})) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) await walk(rel);
      else if (isEditable(rel)) out.push(rel);
    }
  };
  await walk('content');
  await walk('app/content/legal');
  return out.sort();
}

/** Everything the studio shows: each file as it is on disk, and as it was where it is changed. */
async function state(repoRoot: string) {
  const [files, changed] = await Promise.all([listFiles(repoRoot), changedFiles(repoRoot, await baseOf(repoRoot, own))]);
  const before = new Map(changed.map((f) => [f.file, f]));
  const store = Object.values(loadEnv('development', repoRoot, ['PUBLIC_STORE_DOMAIN', 'SHOPIFY_STORE_DOMAIN'])).find((v) => v.endsWith('.myshopify.com'));
  return {
    own,
    shopAdmin: store ? `https://admin.shopify.com/store/${store.replace('.myshopify.com', '')}` : null,
    files: Object.fromEntries(
      await Promise.all(
        // The hero settings are in the list only once they are changed: their own panel edits them.
        [...new Set([...files, ...changed.filter((f) => f.disk).map((f) => f.file)])].map(async (file) => {
          const text = await fs.readFile(path.join(repoRoot, file), 'utf8');
          return [file, {text, base: before.get(file)?.base ?? text, head: before.get(file)?.head ?? text}] as const;
        }),
      ),
    ),
  };
}

/** Why a text may not be written, in the words of the check that knows; null when it may. */
async function problemWith(repoRoot: string, file: string, text: string): Promise<string | null> {
  if (!text.trim()) return 'The file would be empty.';
  if (!file.endsWith('.json')) return null;
  try {
    const data = JSON.parse(text) as unknown;
    if (file === 'content/builds.json') parseBuilds(data);
    if (file === 'content/preorders.json' || file.startsWith('content/products/')) {
      const read = async (rel: string) => (rel === file ? data : JSON.parse(await fs.readFile(path.join(repoRoot, rel), 'utf8'))) as unknown;
      const names = (await fs.readdir(path.join(repoRoot, 'content/products'))).filter((name) => name.endsWith('.json') && !name.startsWith('_'));
      const products = Object.fromEntries(await Promise.all(names.map(async (name) => [name.slice(0, -5), (await read(`content/products/${name}`)) as ProductContent] as const)));
      salesModel(await read('content/preorders.json'), products);
    }
    return null;
  } catch (error) {
    return (error as Error).message.replace(/^sales model: (?:content\/preorders\.json: )?(?:preorders: )?/, '');
  }
}

/** A page that shows the file, or null when only words changed in it: those cannot break one. */
function pageOf(file: string, before: string, text: string): string | null {
  const [, folder, name] = /^content\/(?:(\w+)\/)?([\w-]+)\.json$/.exec(file) ?? [];
  if (!name) return null;
  if (folder && before && changesIn(JSON.parse(before), JSON.parse(text)).every((c) => typeof c.from === 'string' && typeof c.to === 'string')) return null;
  if (folder === 'copy') return (JSON.parse(text) as {$route?: string}).$route ?? '/';
  if (folder) return `/${folder}/${name.startsWith('_') ? '' : name}`;
  return name === 'chapters' ? '/products/openfc-lite' : '/';
}

/** Write, then open a page that uses the file. A page that breaks puts the old text back. */
async function writeChecked(server: ViteDevServer, host: string, file: string, abs: string, before: string, text: string): Promise<string | null> {
  const page = pageOf(file, before, text);
  const write = async (value: string) => {
    // The page below has to read the new file: wait until Vite has seen it too.
    const noticed = new Promise<void>((done) => {
      const look = (_event: string, changed: string) => void (path.resolve(changed) === abs && finish());
      const timer = setTimeout(() => finish(), 1500);
      const finish = () => {
        clearTimeout(timer);
        server.watcher.off('all', look);
        setTimeout(done, 100);
      };
      server.watcher.on('all', look);
    });
    await writeAtomic(abs, value);
    if (page) await noticed;
  };
  const opens = async () => !page || (await fetch(`http://${host}${page}`, {headers: {accept: 'text/html'}}).then((r) => r.status < 500, () => true));
  await write(text);
  if (await opens()) return null;
  await write(before);
  if (await opens()) return `The page ${page} does not open with this, so the file is as it was.`;
  // The page is down for another reason: keep the work.
  await write(text);
  return null;
}

async function makePullRequest(repoRoot: string, title: string, draft: boolean) {
  Object.assign(job, {step: 'Running the tests', failed: [], error: null, merged: null});
  try {
    const tests = await runTests(repoRoot);
    job.failed = tests.failed;
    if (!tests.ok && !draft) return;
    job.step = 'Sending it to GitHub';
    job.pr = await sendPullRequest(repoRoot, title, draft);
  } catch (error) {
    const {stderr, message} = error as {stderr?: string; message: string};
    job.error = stderr?.trim() || message;
  } finally {
    job.step = null;
  }
}

async function handle(
  req: IncomingMessage,
  res: ServerResponse,
  url: string,
  repoRoot: string,
  server: ViteDevServer,
) {
  const route = `${req.method} ${url.split('?')[0].slice(API.length)}`;
  const host = req.headers.host ?? '';
  const body = async <T,>() => JSON.parse(await readBody(req)) as Partial<T>;

  try {
    if (route === 'GET /state') return send(res, 200, await state(repoRoot));

    /**
     * One change of one file: `from` is the text the change was made on. What
     * somebody else changed in the file since then stays.
     */
    if (route === 'POST /save') {
      const {file = '', from, to} = await body<{file: string; from: string; to: string}>();
      const abs = await editablePath(repoRoot, file);
      if (!abs || typeof from !== 'string' || typeof to !== 'string') return send(res, 400, {error: 'This file cannot be changed here.'});
      const disk = await fs.readFile(abs, 'utf8').catch(() => '');
      const {text, conflicts} = await mergeFile(file, from, to, disk);
      if (conflicts.length) return send(res, 409, {error: 'Somebody else changed the same text.', disk, conflicts});
      const problem = (await problemWith(repoRoot, file, text)) ?? (text === disk ? null : await writeChecked(server, host, file, abs, disk, text));
      return problem ? send(res, 422, {error: problem}) : send(res, 200, {text});
    }

    /** The whole settings file of the hero scene, from its own panel (public/models/<design>/_studio.html). */
    if (route === 'POST /write') {
      const {file = '', data} = await body<{file: string; data: unknown}>();
      const abs = file.startsWith('public/models/') ? await editablePath(repoRoot, file) : null;
      if (!abs || data === undefined) return send(res, 400, {error: 'bad path'});
      await writeAtomic(abs, `${JSON.stringify(data, null, 2)}\n`);
      return send(res, 200, {ok: true, file});
    }

    if (route === 'GET /pull-request') {
      if (own && !job.step) {
        job.pr = await pullRequest(repoRoot);
        // It is in the shop: go on from there, with what was typed since.
        if (job.pr?.state === 'MERGED') {
          const {conflicts} = await toNewestMain(repoRoot, true);
          if (!conflicts.length) Object.assign(job, {merged: job.pr, pr: null});
        }
      }
      return send(res, 200, job);
    }

    if (route === 'POST /pull-request' || route === 'POST /newest') {
      if (!own) return send(res, 409, {error: 'Start the studio with npm run studio: this folder belongs to other work.'});
      if (job.step) return send(res, 409, {error: 'One is being made already.'});
      if (route === 'POST /newest') {
        const {conflicts} = await toNewestMain(repoRoot, job.pr?.state === 'MERGED');
        Object.assign(job, {pr: null, error: null, failed: []});
        return conflicts.length ? send(res, 409, {error: `The shop changed the same texts: ${conflicts.join(', ')}`}) : send(res, 200, job);
      }
      const {title, draft} = await body<{title: string; draft: boolean}>();
      if (!title?.trim()) return send(res, 400, {error: 'It needs a title.'});
      void makePullRequest(repoRoot, title.trim(), draft === true);
      return send(res, 200, job);
    }

    if (route === 'GET /media') {
      const root = path.resolve(repoRoot, 'public');
      const out: Array<{path: string; bytes: number}> = [];
      const walk = async (dir: string) => {
        const entries = await fs.readdir(dir, {withFileTypes: true});
        for (const e of entries) {
          const abs = path.join(dir, e.name);
          // Skip the model folders: GLBs are a build-pipeline output, not
          // pickable art, and their sidecars are handled by the Hero tab.
          if (e.isDirectory()) {
            if (e.name === 'models' || e.name.startsWith('.')) continue;
            await walk(abs);
          } else if (/\.(svg|png|jpe?g|webp|avif|gif)$/i.test(e.name)) {
            const st = await fs.stat(abs);
            out.push({
              // The URL the site would use, which is the value a copy key holds.
              path: `/${path.relative(root, abs).split(path.sep).join('/')}`,
              bytes: st.size,
            });
          }
        }
      };
      await walk(root);
      out.sort((a, b) => a.path.localeCompare(b.path));
      return send(res, 200, {ok: true, images: out});
    }

    /**
     * Where an image is referenced, so a swap is not made blind.
     *
     * Computed on demand rather than for the whole list: the answer needs a
     * scan of `app/` and `content/`, and doing that for every image on every
     * load would make the tab slow for information nobody asked for yet.
     */
    if (route === 'POST /usage') {
      const {needle} = await body<{needle: string}>();
      if (typeof needle !== 'string' || needle.length < 2) {
        return send(res, 400, {error: 'bad needle'});
      }
      const hits: string[] = [];
      const scan = async (dir: string) => {
        const entries = await fs.readdir(dir, {withFileTypes: true}).catch(() => []);
        for (const e of entries) {
          const abs = path.join(dir, e.name);
          if (e.isDirectory()) {
            if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
            await scan(abs);
          } else if (/\.(tsx?|json|css|mdx?)$/i.test(e.name)) {
            const text = await fs.readFile(abs, 'utf8').catch(() => '');
            if (text.includes(needle)) {
              hits.push(path.relative(repoRoot, abs));
            }
          }
        }
      };
      await scan(path.resolve(repoRoot, 'app'));
      await scan(path.resolve(repoRoot, 'content'));
      hits.sort();
      return send(res, 200, {ok: true, files: hits});
    }

    return send(res, 404, {error: 'no such studio endpoint'});
  } catch (err) {
    // Surface the real reason in dev. This endpoint never runs in production,
    // so there is no information-disclosure trade to make here.
    return send(res, 500, {error: String((err as Error)?.message ?? err)});
  }
}
