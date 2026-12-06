# Hero: performance

What the homepage hero loads and runs, measured, and when each asset should load in the
final hero. The pipeline itself: [hero-studio.md](hero-studio.md).

## How it is measured

```bash
npm run build && npx vite preview --port 5214 &
node scripts/hero-assets/hero-perf.mjs --build 5              # or --build 3, --throttle 4, --path /lab/hero/signal
node scripts/hero-assets/perf-summary.mjs <dir of --json runs> # medians, before against after
```

`hero-perf.mjs` loads the page cold (cache off) in headless Chromium on ANGLE Metal at
1512x945 @2x, wraps `WebGL2RenderingContext` before the page runs and reports: FCP, LCP,
CLS, TBT between FCP and the last parsed chunk, long tasks, bytes per type, GLB bytes of
the drone on screen, GLB parse time (the loader's `hero:parse:*` measures), shader
programs, draw calls and triangles at every shot (`renderer.info` through `?herotest`),
frame intervals while stepping through the film with the wheel, the longest animation
frames with their scripts, and draw calls in 3 s of a settled page without the test hook.
JS sizes per route come from the React Router client manifest of `npm run build`.

The machine is an M3 Pro; `--throttle 4` emulates a slow laptop CPU, not its GPU. Compare
runs on one machine only.

## Numbers, before and after

Before: branch `hero-final-perf` at the bell fix (`e0283c42`, the assets and loader as the
lab heroes had them). After: this branch. Production builds (`vite preview`), headless
Chromium, M3 Pro.

### Bytes

| | Before | After |
| --- | ---: | ---: |
| GLB per drone, gzip as deployed (5") | 1,441 KB | 1,071 KB |
| GLB per drone, gzip as deployed (3") | 1,443 KB | 1,125 KB |
| 5" boards ESC / FC / RX, gzip | 311 / 348 / 162 KB | 173 / 170 / 109 KB |
| 3" boards ESC / FC / RX, gzip | 304 / 259 / 139 KB | 154 / 141 / 90 KB |
| Home route initial JS, gzip (`/`) | 323 KB | 324 KB (`preload.ts` in HomeFilm, +1 KB) |
| Lazy hero JS: three.js + loader chunk / HeroFilm, gzip | 213 / 12 KB | 213 / 12 KB |
| three.js in the home route's initial JS | no | no |

three.js (830 KB raw) is one lazy chunk, loaded only on desktops with a hardware GPU after
hydration; it never blocks first paint. The rest of the home route's initial JS is not the
hero's (copy strings 75 KB, entry 65 KB, React Router 44 KB, the ChatFPV entry 42 KB gzip).

### Load on a 10 Mbit/s, 40 ms link (5", median of 3)

| ms after navigation | Before | After |
| --- | ---: | ---: |
| FCP | 1,252 | 1,176 |
| first GLB request | 2,665 | 1,785 |
| first chunk parsed (drone starts to build) | 2,882 | 2,622 |
| last GLB byte | 3,886 | 3,335 |
| last chunk parsed (drone complete) | 3,891 | 3,341 |

The GLBs used to wait for the three.js chunk; now the JSON and the first chunk download
alongside it, the rest once the loader runs, and the boards are smaller.

### Render and load at full speed and at 4x CPU

### od3 cpu x1 (median of 2 / 2 runs)

| Metric | Before | After |
| --- | ---: | ---: |
| FCP ms | 208 | 240 |
| first drone draw ms | 635 | 632 |
| last chunk parsed ms | 910 | 807 |
| TBT ms (FCP to last chunk) | 14 | 0 |
| long tasks ms | 64 | 0 |
| GLB KB (this drone, gzip) | 1,445 | 1,128 |
| GLB parse ms (sum) | 39.3 | 26.8 |
| tris/frame, open | 420,099 | 270,159 |
| tris/frame, fc | 420,099 | 187,266 |
| tris/frame, motor | 420,099 | 32,752 |
| calls/frame, open | 235 | 235 |
| calls/frame, motor | 235 | 43 |
| step frames avg ms | 16.7 | 16.7 |
| step frames worst ms | 33.4 | 50.1 |
| step frames > 33 ms | 0 | 2 |
| draw calls while idle (3 s) | 0 | 0 |

### od5 cpu x1 (median of 2 / 2 runs)

| Metric | Before | After |
| --- | ---: | ---: |
| FCP ms | 264 | 152 |
| first drone draw ms | 676 | 595 |
| last chunk parsed ms | 890 | 781 |
| TBT ms (FCP to last chunk) | 0 | 0 |
| long tasks ms | 0 | 0 |
| GLB KB (this drone, gzip) | 1,443 | 1,073 |
| GLB parse ms (sum) | 38.4 | 24.7 |
| tris/frame, open | 464,714 | 287,391 |
| tris/frame, fc | 464,714 | 187,467 |
| tris/frame, motor | 464,714 | 42,473 |
| calls/frame, open | 226 | 226 |
| calls/frame, motor | 226 | 44 |
| step frames avg ms | 16.7 | 16.8 |
| step frames worst ms | 33.3 | 133 |
| step frames > 33 ms | 0 | 1 |
| draw calls while idle (3 s) | 0 | 0 |

### od5 cpu x4 (median of 2 / 2 runs)

| Metric | Before | After |
| --- | ---: | ---: |
| FCP ms | 560 | 776 |
| first drone draw ms | 952 | 1,456 |
| last chunk parsed ms | 1,419 | 2,026 |
| TBT ms (FCP to last chunk) | 88 | 158 |
| long tasks ms | 541 | 726 |
| GLB KB (this drone, gzip) | 1,443 | 1,073 |
| GLB parse ms (sum) | 205 | 183 |
| tris/frame, open | 464,714 | 287,391 |
| tris/frame, fc | 464,714 | 187,467 |
| tris/frame, motor | 464,714 | 42,473 |
| calls/frame, open | 226 | 226 |
| calls/frame, motor | 226 | 44 |
| step frames avg ms | 17.9 | 17.9 |
| step frames worst ms | 267 | 183 |
| step frames > 33 ms | 17 | 21 |
| draw calls while idle (3 s) | 0 | 0 |

Triangles per frame are what the GPU draws: frustum culling was off (`frustumCulled =
false` on every mesh), so every shot drew the whole drone; close-ups now draw what is in
view. Draw calls in the wide shots stay at about 230 (one per part and material: every
screw moves on its own in the explode, so parts cannot be merged without losing that).
Frame cadence was already at the display rate on this machine; the single long frames
during steps (50 to 150 ms, before and after) are GPU-side (no script time, no shader
linked during the steps: 19 programs linked by the end in both). At 4x CPU the load times
vary by a factor of two between runs of the same build; read those rows as noise.

### Signal concept (`/lab/hero/signal`, same loader)

| | 5" before | 5" after | 3" before | 3" after |
| --- | ---: | ---: | ---: | ---: |
| GLB, gzip | 1,443 KB | 1,073 KB | 1,445 KB | 1,128 KB |
| GLB parse, sum | 35 ms | 24 ms | 32 ms | 28 ms |
| Draws while idle (3 s) | 0 | 0 | 0 | 0 |

### What was checked and left

| Item | Finding |
| --- | --- |
| Meshopt decode off the main thread | Decoding is 0.5 to 3 ms per chunk (measured in Node with the same WASM); three's worker mode needs a blob: worker, which the CSP blocks. Not worth a worker. |
| KTX2 / Basis | The only textures are two carbon maps of 2 to 3 KB; nothing to gain. They now decode off the main thread (`createImageBitmap`). |
| Quantisation | Positions 16 bit on frame and boards, 14 on the rest; normals 8 bit; no unused attributes (UVs only on carbon). Re-simplifying the camera (28.8k triangles) saves 40 KB gzip, the 3" heatsink does not simplify: left. |
| Merging static meshes | Screws, inserts and nuts each move on their own in the explode; merging would cost the explode. |
| Shader compile | Each chunk is compiled with `compileAsync` before it joins the scene; HeroFilm warms the dim and ghost variants after load. Link wait measured at 0 to 6 ms (ANGLE Metal compiles in parallel). |
| Per-frame allocations | The frame shot's arm and plate business allocated two vectors per part per frame; now reuses scratch vectors. |
| Pixel ratio | Capped at 1.75; steps down by 0.25 for the session when most of 40 frames take over 22 ms (`hero/adaptive.ts`). |
| Render on demand | 0 draw calls in 3 s on a settled page, before and after. |


## Loading schedule for the final hero

The rule: the first screen needs the brand cover and the assembled drone, nothing else.
Everything after streams in by priority, GPU work (shader compiles, PMREM, uploads) happens
while the film rests on a stop, and nothing competes with a camera move.

| Moment | What loads | How | Cost |
| --- | --- | --- | --- |
| HTML (first paint) | Wordmark, copy, buy button; a still of the drone at the cover angle if the final hero wants one (webp, in the HTML) | SSR | LCP is text or the poster, never the canvas |
| Right after hydration | `preloadAssembly(build, 'high')` and `preloadScene()` together | `hero/preload.ts`; the JSON and the frame chunk go out alone at high priority, then three at a time | three.js chunk 213 KB gz in parallel with the GLBs instead of before them |
| Chunks land (0.6 to 2 s) | frame, drive (first frame: the drone assembling), then ESC, FC, RX, video | `loadAssembly`: parse (2 to 18 ms each at 1x CPU), dress, `compileAsync`, then add | Each chunk's shaders link before its first draw |
| Drone complete, first stop at rest | The dim and ghost twins of every material | `renderer.compileAsync` on a warm group (HeroFilm does this) | No compile stall on the first focus shot |
| First scroll, key or tap | The other drone sizes' bytes (about 1.1 MB each) | `preloadAssembly(other, 'idle')`; hovering or focusing the picker: `'low'` at once | Download only; nothing parsed until picked. Skipped on data saver, 2g, 3g |
| Each scroll stop (film settled, render loop stopped) | One sim step per stop: 1) the sim's JS chunk, 2) its world geometry and materials, 3) its `compileAsync`, 4) its environment map | `whenIdle` inside the stop, one step per stop, abandoned if the visitor scrolls on | GPU and main-thread work only while nothing moves |
| Last two stops before the simulator | `preloadSim(build, {renderer, assets})` finishes: it borrows the hero's renderer and Assembly, so it opens no second WebGL context and fetches no model | sim/index.ts | Ready when the visitor arrives |
| Idle after the simulator opens | Nothing new; the hero stops rendering while the sim owns the canvas | | One context, one loop |

Rules that make this hold:

- Never parse or upload on a frame where the camera moves: the loader yields a frame
  between chunks, and the sim's steps run only at rest (`whenIdle` alone is not enough,
  idle callbacks also fire between animation frames).
- One WebGL context for the page: the sim borrows the hero's renderer.
- Preloads go through `preload.ts`, so a later `loadAssembly` reuses the bytes and two
  callers never download a file twice.
- Pixel ratio: up to 1.75, stepped down for the session when frames stay under 45 fps
  (`hero/adaptive.ts`); the sim does the same with its own frame times.
- Render on demand: the film draws nothing while nothing moves (0 draw calls in 3 s
  settled, measured), off screen or in a hidden tab.

