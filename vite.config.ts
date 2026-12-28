import {execSync} from 'node:child_process';
import {existsSync, readFileSync, readdirSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {defineConfig, normalizePath, type Plugin} from 'vite';
import {cloudflare} from '@cloudflare/vite-plugin';
import {reactRouter} from '@react-router/dev/vite';
import tsconfigPaths from 'vite-tsconfig-paths';
import tailwindcss from '@tailwindcss/vite';
import {
  heroStudioExcludePlugin,
  studioPlugin,
} from './studio/vite-plugin-studio';
import {isContentJson, stripContent} from './app/lib/content-strip';
import {copyPagesPrelude, copyUsesIn, parseCopySubset} from './app/lib/copy-pages.ts';
import {buildManifest} from './app/lib/editorial/manifest.ts';
import {salesModel} from './app/lib/sales-model.ts';

// `$comment` notes and `hidden: true` entries in content/*.json are for
// editors only: a build drops them before Vite's JSON plugin turns the file
// into a module, so they never reach a client or Worker bundle.
function contentStripPlugin(): Plugin {
  return {
    name: 'opendrone:content-strip',
    apply: 'build',
    enforce: 'pre',
    transform(code, id) {
      if (!isContentJson(id)) return null;
      return {code: JSON.stringify(stripContent(JSON.parse(code))), map: null};
    },
  };
}

// Each module that names a copy id (`'home.hero_line1'`) imports the strings
// it names from content/copy/<page>.json and registers them
// (app/lib/copy-pages.ts), so a route's chunks carry the strings of the
// modules it loads instead of one chunk with every page. The build imports
// only the keys a module writes out in full; the dev server imports whole
// files, so a studio save reloads through the file itself.
function copyPagesPlugin(): Plugin {
  const copyModule = normalizePath(resolve('app/lib/copy.ts'));
  const appDir = `${normalizePath(resolve('app'))}/`;
  const copyDir = resolve('content/copy');
  let subsets = false;
  const readPage = (page: string) =>
    stripContent(JSON.parse(readFileSync(join(copyDir, `${page}.json`), 'utf8'))) as Record<string, unknown>;
  // The build reads every page's keys once. The dev server imports whole
  // pages, so it needs only the page names, reread since the studio adds pages.
  let cached: Record<string, string[]> | null = null;
  const pages = () =>
    readdirSync(copyDir)
      .filter((f) => f.endsWith('.json'))
      .sort()
      .map((f) => f.slice(0, -'.json'.length));
  const files = () =>
    subsets
      ? (cached ??= Object.fromEntries(pages().map((page) => [page, Object.keys(readPage(page))])))
      : Object.fromEntries(pages().map((page) => [page, []]));
  return {
    name: 'opendrone:copy-pages',
    enforce: 'pre',
    configResolved(config) {
      subsets = config.command === 'build';
    },
    // `content/copy/<page>.json?keys=[...]`: the page's file cut to those
    // keys, handed on as JSON (Vite's JSON plugin turns it into a module).
    load(id) {
      const subset = parseCopySubset(id);
      if (!subset) return null;
      this.addWatchFile(subset.file);
      const page = stripContent(JSON.parse(readFileSync(subset.file, 'utf8'))) as Record<string, unknown>;
      return JSON.stringify(Object.fromEntries(subset.keys.filter((k) => k in page).map((k) => [k, page[k]])));
    },
    transform(code, id) {
      const file = id.split('?')[0] ?? '';
      if (!file.startsWith(appDir) || !/\.(ts|tsx)$/.test(file) || /\.test\.ts$/.test(file) || file === copyModule) return null;
      const prelude = copyPagesPrelude(copyUsesIn(code, files()), copyModule, subsets);
      return prelude ? {code: prelude + code, map: null} : null;
    },
  };
}

// content/preorders.json and the product files as the pages read them
// (app/lib/sales-model.ts): a bad entry stops the build and the dev server
// with the file and field named, before any page renders.
function salesModelCheckPlugin(): Plugin {
  return {
    name: 'opendrone:sales-model',
    buildStart() {
      salesModel(JSON.parse(readFileSync(resolve('content/preorders.json'), 'utf8')));
    },
  };
}

// The editorial manifest (app/lib/editorial/manifest.ts): the content sources of this build and their hashes,
// computed once per build and served only by the flag-gated /api/editorial/* routes.
function editorialManifestPlugin(): Plugin {
  const id = 'virtual:editorial-manifest';
  let json: string | null = null;
  return {
    name: 'opendrone:editorial-manifest',
    resolveId: (source) => (source === id ? `\0${id}` : null),
    load(source) {
      if (source !== `\0${id}`) return null;
      json ??= JSON.stringify(buildManifest({root: process.cwd()}));
      return `export default ${json};`;
    },
  };
}

// public/firmware-staging/ is for unreleased firmware (.gitignore), and a build
// would copy it to the site.
function noUnreleasedFirmwarePlugin(): Plugin {
  return {
    name: 'opendrone:no-unreleased-firmware',
    apply: 'build',
    configResolved({publicDir}) {
      if (publicDir && existsSync(join(publicDir, 'firmware-staging'))) {
        throw new Error('public/firmware-staging/ holds unreleased firmware. Take it out of public/ before a build.');
      }
    },
  };
}

// The footer's drawing title block names the build: the commit it was built
// from and the build date. No git (a source tarball) leaves the revision
// empty and the footer omits that cell.
function buildRevision(): string {
  try {
    return execSync('git rev-parse --short HEAD', {stdio: ['ignore', 'pipe', 'ignore']})
      .toString()
      .trim();
  } catch {
    return '';
  }
}

export default defineConfig({
  // Worktrees that share one node_modules also share node_modules/.vite, and
  // two dev servers on one cache serve each other's stale deps. A dev server
  // started with VITE_CACHE_DIR=.vite-cache keeps its own (docs/support.md "Test
  // support locally").
  cacheDir: process.env.VITE_CACHE_DIR || undefined,
  define: {
    __BUILD_REV__: JSON.stringify(buildRevision()),
    __BUILD_DATE__: JSON.stringify(new Date().toISOString().slice(0, 10)),
  },
  plugins: [
    // MUST stay ahead of cloudflare(). The studio registers `configureServer`
    // with `order: 'pre'` so its write endpoint is answered by real Node
    // before any request is handed to the filesystem-less workerd sandbox.
    // It is `apply: 'serve'`, so it does not exist in a production build.
    studioPlugin(),
    // Strips the hero tuning tool out of the production client build; it sits
    // in publicDir, so Vite would otherwise serve it at a public URL.
    heroStudioExcludePlugin(),
    contentStripPlugin(),
    copyPagesPlugin(),
    salesModelCheckPlugin(),
    noUnreleasedFirmwarePlugin(),
    editorialManifestPlugin(),
    tailwindcss(),
    // Runs server.ts in workerd in dev and builds it as the Worker entry
    // (dist/server/index.js). wrangler.toml supplies the compatibility date
    // for dev; `main` points the plugin at the source entry. Its staging
    // [vars] are dropped so dev reads env from .env alone and falls back to
    // the production defaults in code. Deploys pass --config explicitly
    // (.github/workflows), so they read the build output, not this.
    cloudflare({
      viteEnvironment: {name: 'ssr'},
      configPath: './wrangler.toml',
      config: (worker) => {
        worker.vars = {};
        return {main: './server.ts'};
      },
    }),
    reactRouter(),
    tsconfigPaths(),
  ],
  build: {
    // Allow a strict Content-Security-Policy
    // without inlining assets as base64:
    assetsInlineLimit: 0,
  },
  environments: {
    // The Worker bundle was minified under the Hydrogen CLI too; Vite leaves
    // SSR output unminified by default.
    ssr: {build: {minify: true}},
  },
  ssr: {
    optimizeDeps: {
      include: [
        'use-sync-external-store/shim/with-selector',
        'set-cookie-parser',
        'cookie',
        'react-router',
        // Found one by one otherwise, each with a restart of the page.
        'react',
        'react/jsx-dev-runtime',
        'react-dom',
        'react-dom/server',
        'isbot',
        'lucide-react',
        'motion/react',
        '@formkit/auto-animate/react',
        'd3-geo',
        'topojson-client',
      ],
    },
  },
  server: {
    port: 3000,
    watch: {
      // The tsc incremental build info file is rewritten on every typegen
      // pass and macOS scatters metadata files; neither is source.
      ignored: [
        '**/tsconfig.tsbuildinfo',
        '**/.DS_Store',
        '**/.icloud',
        // Subagent worktrees live under .claude/worktrees inside the repo;
        // their branch churn (tsconfig writes force full reloads) storms the
        // watcher and has crashed the dev server. Never watch them.
        '**/.claude/**',
      ],
    },
  },
});
