# The spec sheet

The homepage hero as a printed product sheet: one confident plate of the whole drone with a technical drawing over it, a strip of real numbers, and a numbered parts index where every row opens to the part, its facts, its files and its buy button. It is the light one: first paint is HTML, CSS and one baked webp, and three.js loads only when a row opens on a desktop with a real GPU.

## References and what is taken from each

| Reference | What works | Taken |
| --- | --- | --- |
| Teenage Engineering product pages (OP-1 field, TX-6) | Product shot on a flat field, mono labels, numbered parts, specs as design | Mono uppercase labels, numbered callouts, numbers as the decoration |
| Nothing (Phone, Ear) | Stark contrast, one accent colour used sparingly, technical tone | Gold used only for the accent: the dimension line, the active row, the "Fork it." |
| Vitsoe 606 | Quiet catalogue, strict grid, the product does the talking | 12-column grid, hairline rules, no cards or shadows |
| Swiss International Style posters (Müller-Brockmann) | Asymmetric layout, giant grotesque type, tension between top and bottom | Wordmark at the top of the text column, headline at its foot, the drone bleeding off the right edge |
| Technical drawings and patent plates | Dimension lines, extension lines, balloons, "Fig. 1" captions | Wheelbase line between the real motor axes, the prop sweep as a dashed ellipse, balloons 01 to 05, figure captions |
| Apple "Tech specs" pages | The number tile: big figure, small unit, plain label | The figures strip: wheelbase, frame weight, ESC current, open designs |

## The story, beat by beat

1. **Masthead strip**: sheet id (OD-05), the build, the open-source proof (CERN-OHL-S 2.0 / KiCad / GitHub) and the drone picker.
2. **Plate**: the OpenDrone wordmark, "The parts for a 5″ freestyle.", one honest line (4 of 5 parts open hardware, motors OEM), the kit button, launch news, "Parts, not a ready-to-fly drone." On the right, Fig. 1: the drone from the brand-cover angle. The type rises on its baseline, the drone settles, then the drawing draws itself: the wheelbase line, the prop sweep, the balloons.
3. **Figures**: four numbers count up once when they come into view.
4. **Parts index**: 01 Flight controller, 02 ESC, 03 Receiver, 04 Motors, 05 Frame. A balloon on the drawing opens its row. A row opens with weight to the part's still, which a 3D turntable replaces on a GPU desktop (one slow turn, then still; drag or arrow keys to turn), the sales copy from `studio.json`, the facts (licence, source, OSHWA id, firmware, repository) and a buy button for that part.
5. **Open source**: "Inspect it. Fix it. Fork it." with licence, source format, firmware, and every repository of this build with its OSHWA id; the motor is listed as OEM, not an open design.
6. **The kit**: the shared `HeroBuildChoice` / `HeroBuildGuide`, the full parts list with add to cart.

## How it sells and reaches the buy action

- From the first screen: "Get the 5″ kit" jumps to the full parts list (one click), and "Get launch news" goes to `/newsletter` while the shop is coming soon.
- Every row has its own buy action: add that part at the build's quantity (4 motors), or "Get launch news" while coming soon. Prices appear only when the shop is selling (`comingSoon` from the root loader).
- The open-source proof is part of the layout in three places (strip, every row, its own section), not a footnote.

## How it scales to the next drone

- The sheet is built on the server from files that already exist: `HERO_AIRFRAMES`, `public/models/od<size>/studio.json`, `content/products/*.json` and the kit from `content/builds.json`. Figures are parsed from the frame and ESC beat notes.
- Art is baked from the drone's own GLBs: `node app/components/hero-lab/editorial/render-stills.mjs http://localhost:<port>` writes the cover, its drawing geometry (motor axes, measured prop sweep, callout anchors) and one still per part into `public/lab/editorial/od<size>/`. Poses are per part and framed from geometry, so a new size needs no tuning.

## Performance and fallbacks

- No WebGL on first paint. Cover: 52 kB (1200w) or 129 kB (2400w) webp; part stills load lazily.
- three.js and only the opened part's GLB load when a row opens on a desktop with a hardware GPU (`hasHardwareWebGL`, or `?forcegl`). It renders only while turning.
- `prefers-reduced-motion`: no entrance motion, no counting, no turntable. Phones get the same page in one column with stills only.
