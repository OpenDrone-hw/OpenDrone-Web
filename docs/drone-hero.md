# Drone hero

Every OpenDrone drone gets the same hero: the brand cover, six stops that follow one stick command through the drone at chip level, the kit, and the simulator. One component, `<DroneHero drone="<id>" />` (`app/components/hero-final/DroneHero.tsx`), renders it from one manifest per drone. Routes: `/lab/hero/final` (picker over every drone with a manifest) and `/lab/hero/final/<id>` (one drone).

## What drives it

```mermaid
flowchart LR
  M["drones.ts manifest"] --> H["DroneHero"]
  S["story.ts stops (shared framing)"] --> H
  D["data/chips.ts CHIPS + BOARDS"] --> E["scene engine"]
  C["data/copy.ts COPY"] --> H
  G["public/models/&lt;id&gt;/"] --> E
  H --> E
```

| Source | Holds | Written by |
| --- | --- | --- |
| `public/models/<id>/` | Chunked GLBs, `explode.json`, `studio.json` | `scripts/hero-assets/` (see `docs/hero-studio.md`) |
| `app/components/hero-final/data/chips.ts` | Board placement in the assembly and every chip in the signal path, per build id | `data/gen/run.sh` (do not hand-edit) |
| `app/components/hero-final/data/copy.ts` | Cover line, words and spec chips per stop, buy lines | By hand, every number traceable to a README, BOM or `content/products` |
| `app/components/hero-final/drones.ts` | The manifest: boards per role, schematic sheets, path refs, motor pole pairs, framing changes | By hand |
| `app/components/hero-final/story.ts` | The stops: camera framing by part kind, x-ray state, signal legs, insets, kit role | Shared by all drones |
| `public/hero-final/<id>-<stop>.webp` | Stills for phones, reduced motion and no-GPU visitors | Captured from the film (below) |

The scene has no drone-specific code. Framing is solved per stop from the loaded model's bounds; chip highlights come from `data/`; the path refs (antenna connector, receiver TX pad, FC UART pad, FC ESC connector, motor pads) come from the manifest. An all-in-one board maps `boards.fc.unit` and `boards.esc.unit` to the same explode kind: both chip layers sit on that board and the stack does not lift.

## Adding a drone

1. Build its assembly into `public/models/<id>/` with `scripts/hero-assets/` and check the drone in the current home film.
2. Add its boards to `data/gen/run.sh` (KiCad board path and board GLB), run `sh run.sh` from `data/gen/`, and check the outline renders the generator writes: every outline on its part.
3. Add its build to `CHIPS`, `BOARDS` and `COPY` under the new build id (the generator writes the first two). Copy rules: what the part is and does, real part numbers, no adjectives that do no work, no number without a source.
4. Add a manifest to `DRONES` in `drones.ts`: `id` (model folder and build id), `size` (the `HERO_AIRFRAMES` key and `content/builds.json` size that sell its kit), `craft`, `boards`, `sheets`, `path`, `motor` with the source of the pole count, and `framing` only for stops where the shared framing does not suit it.
5. Capture its stills: open `/lab/hero/final/<id>?forcegl&herotest`, settle on each stop and save `window.__hf.capture()` as `public/hero-final/<id>-<stop>.webp` (900 px wide; crop the cover to the drone and set `coverStillH`).

## Verifying a drone

| Check | How |
| --- | --- |
| Types and lint | `npx tsc --noEmit`, `npx eslint app/components/hero-final app/routes/lab.hero.final*` |
| Every stop, both engines | Playwright Chromium (`--use-angle=metal --enable-gpu --ignore-gpu-blocklist`) and WebKit at 1512x945 on `/lab/hero/final/<id>?forcegl&herotest`, one wheel step per stop |
| Chips | Each lit chip and its label sit on the right package; the radio, MCU, IMU, gate driver and MOSFET labels match the part numbers in `data/chips.ts` |
| Commutation | At the ESC stop the inset and the followed channel show exactly one high and one low MOSFET of different phases at every frame; the phase wires run to the motor in frame |
| Still column | 390x844, and `?static` on desktop |
| Kit | The picker or the drone page sells the build for `size`; while coming soon there are no prices and the action is "Get launch news" |
