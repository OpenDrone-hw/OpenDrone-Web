# The workbench

The hero is the configurator: every part of the chosen build lies on a dark cutting mat, knolled (aligned, parallel, to scale), rendered from the same CAD the drone is built from. Point at a part and it lifts and names itself, click it for its facts and its own buy button, untick what you already own, and "Build it" flies the parts home into the drone under the wordmark: the shop is the first screen.

## References and what this takes from each

| Reference | What works | Taken here |
| --- | --- | --- |
| Tom Sachs, "Always Be Knolling" | Parts at right angles, grouped, evenly spaced: order reads as care | The mat layout: rows by function, identical parts side by side, every screw parallel, heavy end up |
| Framework Laptop configurator | The product as a list of modules, each with a price, and a running total | Kit list with a tick per part, quantities, total and one add-to-cart for the selection |
| Apple Store configurators | One calm column of choices beside a large product view; the picture answers the choice | Right panel, the mat fills the rest; unticked parts dim on the mat |
| Teenage Engineering product pages | Flat, technical, mono labels, the object photographed straight on | Mono drawing labels, mat imprint "parts laid out 1:1", straight-down long lens |
| Porsche car configurator | The camera moves to what you are choosing | Clicking a part dollies the camera down onto it while the rest steps back |
| Flat-lay product photography (Nothing, DJI box shots) | Everything in the box, seen at once | The whole build, hardware included, on one surface |
| The OpenDrone brand cover | The drone from high on the front corner under the big wordmark | The opening shot and the "Build it" end state |

## The story, beat by beat

1. **Opening (one shot, about 6 s, once per drone).** The assembled drone, brand-cover angle, beside the kit panel. After a breath it lays itself out: props lift off first, then motors, the stack, the frame last, each part on a weighted arc to its place on the mat, while the camera rises to straight above the bench.
2. **The bench.** Every part flat, to scale, with soft contact shadows. Rows: props and the receiver antenna; carbon and gold aluminium; boards and motors; printed TPU parts and the video system in a dashed box marked "not sold here"; hardware.
3. **Explore.** Hover lifts every part of that product together (the whole frame kit lifts as one) and shows name, spec line and price. The kit row lights up in the panel, and hovering or focusing a row lifts the parts on the mat.
4. **Facts.** Click a part or a row: the camera dollies onto it, the rest dims, the panel shows the beat copy from `studio.json` (headline, pitch, up to three features), an "In my kit" tick, its own buy button (or "Get launch news") and the product page link.
5. **Build it.** The parts fly home in build order (bottom plate, arms, middle plate, hardware, stack, camera, top plate, motors, props), the camera swings to the brand cover, the wordmark grows, a slim bar keeps the kit and its buy button. "Take it apart" lays it out again.

## How it sells

- The buy button is on the first screen and never leaves it: the panel's kit button, then the cover bar.
- One click per part to its own buy button; ticks build the selection with a running total (`heroBuildSelection`, `AddToCartButton`, `cartAddUrl`, so the cart rules are the shop's own).
- While the shop is coming soon there are no prices and every buy action is "Get launch news" to `/newsletter`.
- "Parts, not a ready-to-fly drone" and what else you need are in the panel under the title; the video system is shown, boxed and labelled as not sold here; the motor copy says it is not an open design.

## How it scales to the next drone

Nothing is authored per drone. The picker lists `HERO_AIRFRAMES`; the scene loads `public/models/od<size>/`; the layout is computed from each part's real geometry (laid flat by its principal axes, squared up by its smallest bounding rectangle) and fitted to the screen's shape; the build order comes from part kinds; the copy comes from that drone's `studio.json` and the shop's build recipe. A new drone needs its assets and its build in `content/builds.json`; a new part kind lands with the frame hardware until it is given a row and a product in `bench-data.ts`.

## Robustness

- Reduced motion: no opening, no flights, instant camera; the same bench and buy path.
- No hardware GPU (or `?nogl`): the panel plus a flat grid of the product photos.
- Phone: the mat lays itself out tall to fit the canvas, the panel follows below; tap a part to open its facts.
- The render loop runs only while something moves; idle draws nothing.
