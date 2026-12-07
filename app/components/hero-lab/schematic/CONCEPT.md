# From schematic to sky

The hero opens as an engineering drawing: the real KiCad schematic of the selected drone's
flight controller draws itself in gold hairlines, its copper layers rise out of it, they fuse
into the real 3D board, and the camera pulls back while the rest of the drone assembles around
it into the brand cover. The message is OpenDrone's actual edge: you can see every trace, and
you can buy the thing those traces become.

## References and what this takes from each

| Reference | What works | What I take |
| --- | --- | --- |
| Apple product pages (AirPods Pro, iPhone "exploded" sequences) | One subject, one camera move per idea, copy appears only when the move lands | One step per chapter, copy only at rest, the drone fills the screen at the end |
| Teenage Engineering (OP-1 field, TX-6 pages) | Line drawings as a first-class visual, mono labels, a drawing title block | Mono labels, a title block in the corner ("sheet 03 / 07"), drawing corner marks |
| Framework Laptop mainboard pages | The board itself is the product story, real facts next to the render | Real design facts per board (layers, footprints, sheets) beside the buy button |
| Stripe and Linear line illustrations | Hairline vector work with a soft glow and a draw-on reveal | Stroke draw-on with a hot pen front and a faint afterglow |
| Blueprint-to-render reels (automotive configurators, Rivian, Porsche) | The drawing becomes the object without a cut | The copper stack is placed exactly where the 3D board sits, so the hand-off is one move |
| The OpenDrone seed deck cover | Big wordmark over the drone from high at the front corner, faint traces behind | The final frame is that cover, with the same traces language behind it |

## The story, step by step

Each wheel gesture, arrow key or rail click plays one chapter as a timed, eased move (never a
scrub that rushes). Steps cannot stack faster than they play.

| # | Chapter | What moves | What it says | Buy |
| --- | --- | --- | --- | --- |
| 01 | Schematic | The MCU sheet of the FC draws itself from the real KiCad SVG, a pen front sweeping out from the MCU | From schematic to sky. Every board is open | Parts list, launch news / kit |
| 02 | Sheets | The drawing pulls back into all sheets of the FC, each drawing in | N sheets, M symbols, open the schematic in the browser | Kit pill |
| 03 | Copper | The sheets fold into the board outline; the six real copper layers rise as a lit stack in 3D | 6 layers, footprints, size | Kit pill |
| 04 | OpenFC | The stack fuses into the real 3D flight controller | Studio headline, pitch, spec chips from the product data | Add / launch news, product, GitHub |
| 05 | OpenESC | The FC lifts, the ESC's copper forges into the ESC below it, its schematic drawn behind | Same | Same |
| 06 | OpenRX | The camera moves to the receiver, same forge | Same | Same |
| 07 | Assembled | The camera pulls back, frame, motors, props and video fly home, the wordmark draws itself | Every trace open, every part for sale. Parts, not a ready-to-fly drone. OpenMotor is not an open design | Parts list |

After the stage: the kit list (`HeroBuildGuide` / `HeroBuildChoice`), the open-hardware ledger,
community and socials, as on the current homepage.

## How it sells

- The first screen already has the parts list and (while coming soon) the launch-news action,
  the drone picker and the "parts, not a ready-to-fly drone" line.
- A kit pill sits in the corner of every chapter: one click to the full parts list.
- Each board chapter ends on its own buy row (Add with price when selling, Get launch news when
  coming soon), a product link and the GitHub repository.

## How it scales to the next drone

Everything comes from data:

- `data.ts` maps each airframe size to its three boards: product handle, variant, board art
  folder, schematic folder and the sheet that opens the film. A new drone is one entry.
- Copy comes from `public/models/<od>/studio.json` beats (headline, pitch).
- Spec chips come from `content/products/*.json` (base specs merged with the variant's).
- Line art comes from `public/schematics/<board>/` (KiCad SVG exports), copper from
  `public/boards/<board>/layer-*.webp`, counts from the two `components.json` files.
- The 3D drone, its explode moves and the board meshes come from `public/models/<od>/`.

## Fallbacks

- No hardware GPU, reduced motion, or a phone: a static page. The schematic is drawn once (no
  sweep under reduced motion), then one card per board with its real render, copper count,
  facts and buy row, then the kit.
- Nothing renders while nothing moves: both the 2D canvas and the WebGL loop stop at rest.
