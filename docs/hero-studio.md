# Hero: exploded build

How the homepage 3D hero is made and how it plays: a scroll-driven film of the
drone coming apart, the camera visiting each part, and the drone going back together.

```
STEP assembly (Onshape release OpenFrame-3F rev2.2 / OpenFrame-5F rev2.2)
      |  scripts/hero-assets/explode/step_extract.py     (python3 + OCP, numpy)
      v
assembly.pkl  (every distinct part meshed once, every occurrence placed, CAD colours)
      |  scripts/hero-assets/explode/build_explode.py    (units, assembly order, moves)
      v
raw.glb + explode.json      (one named node per part; label, kind, timed moves, beat groups)
      |  scripts/hero-assets/compress-explode.mjs        (weld, simplify, meshopt, split;
      |                                                   spin-rig.mjs marks each motor's rotor bodies)
      v
public/models/od3|od5/  frame.glb drive.glb video.glb board-*.glb chunks.json explode.json
                        + studio.json (beat copy)
      |
      v
app/components/hero/  (HomeFilm page, HeroFilm scene, shots, studio, assets)  ->  the site
```

## What plays

`HomeFilm` gives the desktop homepage one tall section (760vh); its sticky child is
the stage. Scroll position through the section is the playhead; `HeroFilm` damps it
into the camera, the explode, the focus dim and the callouts.

Scroll steps from shot to shot. Inside the film one wheel or trackpad gesture, or
an arrow key, Page Up/Down or Space, plays the move to the next shot in time: the
camera follows its own curve and the page scroll follows the playhead. A gesture in
the second half of a move queues one more step; earlier ones are ignored, so no
wheel speed can rush the film. A scrollbar drag or touch scroll moves freely and
settles on the nearest shot once it stops. At the first and last shot the wheel
goes on into the page, and a box that scrolls itself (the kit list) keeps its own
wheel.

Every part moves on a critically damped spring toward where the film wants it, so
parts gather speed and settle with their weight, heavy plates slower than screws,
with no bounce. Two shots play one piece of business on arrival: the motor's rotor
(bell, prop, prop nut) turns once on its shaft, and the frame slides each arm out and back and opens its gold side
plates. When nothing moves, nothing renders.

Each drone has its own film: `public/models/<folder>/studio.json` holds its beat
copy (`title`, `note`, and the sales line `headline`, `pitch`, `features`) and may
override any shot's framing under `shots` (`{"open": {"yaw": 2.6}}`; framing keys
only, never timing). The opening's picker lists every size in the builder
registry. Captions carry a buy button for their part from the kit.

The film is the shot list in `shots.ts`: each shot names what it frames (an
`explode.json` group, optionally only some part kinds), the explode amount, the
camera angle and lens, how much of the screen the subject fills and where it sits
(a shift lens), and its scroll weight for the move in and the hold. The camera
distance is solved from the subject's box seen from the shot's angle, so one list
serves every frame size. Between two subjects far apart the camera pulls out and
cranes up, then dives in; during a hold it pushes in slowly; it leans a degree
toward the pointer.

1. Open: the assembled drone, low and close, bleeding off the frame, with the
   opening line, the parts-list button and the open-hardware line.
2. Apart: the drone explodes (scroll-linked, every part on its own timed moves) while
   the camera cranes and rolls. Held.
3. FC, ESC, RX, frame, motor: each part on its own camera with a callout (title,
   plain explanation, spec line, product link) and a leader line to the part. The rest
   of the drone dims; parts between the camera and the subject, or right in front of
   the lens, turn to a faint ghost.
4. Built: the drone goes back together on the left, the parts list on the right, and
   the props run a short motor test (spool up, hold, spool down) with a small lift.

Loading: the GLBs stream in build order (the first alone, then three at a time) and
each part flies home as its chunk lands, so the drone assembling is the loading
screen. Downloads go through one cache without three.js (`hero/preload.ts`):
`HomeFilm` starts the drone's JSON and chunks alongside the scene's JavaScript, and
once they are in and the page is idle it fetches the other sizes so the picker swaps
without a wait. Each chunk is compiled (`compileAsync`) before it joins the scene.
Timings and the loading schedule: `docs/hero-performance.md`. Rendering is on demand: nothing renders while nothing moves, off screen or in
a hidden tab. Reduced motion cuts between shots instead of travelling and skips the
build-in and the motor test. Under 768 px, without a hardware GPU, or if the film
fails (load error, lost context), the static homepage shows instead. Deep links
(`/#fc`, `#esc`, `#rx`, `#frame`, `#motor(s)`, `#build`) land on that shot.

`?herotest` exposes `window.__film` with `go(p)` (playhead 0..1) and `shot(id)`, for
screenshots.

## Rotors

Each motor node carries `extras.rotor`: the names of its bodies that turn with the prop
(bell, magnets, shaft), written by `spin-rig.mjs` from the geometry in the motor's own
frame (every body from the gold bell's lowest point up, plus a thin body reaching above
the bell: the shaft). The vendor models split the motor differently per size, so the
rule is geometric, not by name. The node tree is unchanged (the product page's motor
viewer still explodes body by body); the loader groups those bodies into `unit.bell`
and builds `assembly.rotors`: per motor its shaft, the bell, the prop nearest the shaft,
the prop nut, and the screws anchored to the motor above its middle (the 3" prop
screws). `spinPart` / `spinRotors` turn them as one; `HeroFilm` spins them in the motor
test and the motor close-up. To mark already compressed chunks without re-encoding them:
`node spin-rig.mjs ../../public/models/od5/drive.glb` (patches only the JSON chunk; then
update `bytes` in `chunks.json`).

## How the explode is computed

`units.py` groups the STEP leaves into parts ("units"): one screw, one plate, one
board (all SMD parts that stand on it merged in), one motor (its fragments merged),
the camera, the air unit, and so on. Names come from the CAD part names; a missing
mirrored camera soft mount is mirrored from the other one. The CAD colours are kept,
except TPU parts, which ship black and green: anything else is drawn black. The
camera side plates are anodised gold (#FBB600).

`plan.py` is the assembly-order model. Only the order and the clearances are authored;
every distance comes from the geometry:

- Layers bottom to top: bottom plate; arms and cross (also out radially along the
  arm axis, boots further along it, off the arm tips); middle plate with its press-fit
  inserts hovering over their holes; standoffs; the stack column (grommets, ESC,
  grommets, FC, nylon nuts); air unit mount, receiver (its antenna slides out of the
  mount first), air unit, air unit antennas up and back; top plate; battery pad and
  XT30 mount and connector. Each layer clears the one below by a gap measured on
  height maps of the actual parts (the top plate clears whatever is under its
  footprint after the sideways moves).
- Camera and its soft mounts go forward (the mounts then outward, once clear of the
  side plates), the bumper further forward, the side plates up above the arm layer
  and then out sideways, the AirTag mount back and down with the AirTag dropping out
  of it. Motors lift off the arm ends with their arm's sideways move, props above,
  prop nuts above those.
- Every screw: its axis, head end and tip come from its own mesh. The parts it passes
  through are the parts with surface inside the hole clearance of its shank (this is
  what `screwcheck` does with booleans). It threads into the tip-most of them (the
  bumper's screws follow the bumper). Its move is that part's sideways move plus a
  move along its axis, toward the head side, until its tip clears the head-side face of
  every part it passed through, as they stand in the exploded pose. It therefore stays
  lined up with its hole, and moves with the same timing as the part it threads into so
  that it withdraws along its axis. Washers sit between a screw and its seat.
- The bumper holes model both an M3x6 and an M3x8: only the M3x8 is kept (the shorter
  screw of two screws on one hole axis is dropped).
- Timing: a start time per kind of part, top of the stack first, each move 40% of the
  explode; parts that must wait for others have their sideways move delayed.

`check_explode.py` voxelises every part in the exploded pose and fails the build review
when two parts share surface. `check_motion.py` replays the whole timeline and
reports parts that pass through each other; screws sliding out of their own holes show
as growth over the assembled baseline and are expected.

```bash
cd scripts/hero-assets && npm install
python3 explode/step_extract.py OpenDrone-asm-3F.step /tmp/3F.pkl   # minutes, 80 MB STEP
python3 explode/build_explode.py /tmp/3F.pkl /tmp/out3
python3 explode/check_explode.py /tmp/3F.pkl /tmp/out3/units.json 1
python3 explode/check_motion.py  /tmp/3F.pkl /tmp/out3/units.json 40
node --max-old-space-size=8192 compress-explode.mjs /tmp/out3 ../../public/models/od3
cp /tmp/out3/explode.json ../../public/models/od3/
```

`app/lib/hero-explode.test.ts` checks the shipped assets: every unit has a label and
finite timed moves, exists as a node in its chunk, every beat selects a real group, chunk
sizes match `chunks.json`.

## Other readers of these assets

- **Product page Specs drawing** (`FrameViewer`, OpenFrame and OpenMotor): reads `od3|od5/frame.glb` and `drive.glb`. It matches parts by CAD name, so every node carries `extras.part` (the CAD part name) and `FrameViewer.partName` prefers it over the node name. Each motor is one node whose children are its bodies, shaft along local Y, so the shaft-axis explode and the spinning bell keep working. Verified for both sizes on `/products/openframe` and `/products/openmotor`.
- **Builder airframe** (`public/models/frame3.glb`, `frame5.glb`, listed in `app/lib/builder/registry.ts`): `build_explode.py` also writes `frame-legacy.glb` (root `Frame`, one `occurrence of <part>` node per carbon plate, arm, cross, aluminium side plate and standoff, CAD colours with gold side plates), and `compress-explode.mjs --legacy <in> <out>` compresses it undecimated. 165 KB (3") and 171 KB (5"), was 187 KB and 172 KB. Same coordinates as before (and as the boards), z up.

## studio.json

The beat copy only: per beat `title`, `note` (the spec line), `caption` and `handle`
(the product, whose What-does-this-do line becomes the callout's explanation and whose
page the callout links to). `yAxisUp` says whether the assembly is already y-up. Look,
lighting and camera live in code (`hero/studio.ts`, `hero/shots.ts`).

## Adding a frame size

1. Export the STEP assembly, run the pipeline above into `public/models/od<N>/`.
2. Check the log: `UNCLAIMED leaves` must be empty and every kind of part must be
   recognised by `units.classify` (a new part name needs one line there).
3. Copy `studio.json` from a neighbouring design, set `name`, `source`, the beat copy.
4. `check_explode.py` and `check_motion.py` must be clean, then look at every shot on
   `/?herotest&size=<N>` with `window.__film.shot(id)`.

## Colours and lighting

CAD colours are kept except: TPU is black or green (any other print colour is drawn black),
side plates are anodised gold #FBB600, standoffs are plain aluminium (no colour chosen yet),
motors keep the previous hero's look (gold anodised bell #FBB600, green stator #147A31,
CAD whites and greys), and near-black CAD colours are lifted to a dark grey at build time
(`build_explode.py`) so carbon, props, grommets and TPU keep their shape. Orange is not a
shipped colour: the only remaining orange-ish surfaces are small electronics on the boards
and the air unit (JST connector, capacitors, ENIG pads).

Carbon: the weave of the In-the-box art (`scripts/in-the-box`: 8x8 tows of 1.8 mm, one 14.4 mm
tile, 2x2 twill). `explode/carbon_texture.py` writes the maps to `public/models/carbon/`. At build
time the flat faces of each carbon part get planar UVs in the part's own long-axis frame, one UV
unit per tile; the cut edges are a separate plain dark primitive (`carbonedge`). The scene loads
only the normal map itself (a GLB-embedded image would become a blob: URL, which the page's CSP
blocks): carbon is near-black lacquer, the weave lives in the normals and shows in the sheen.

Lighting (`hero/studio.ts`): one procedural softbox room rendered to an environment map (PMREM)
and fixed in world space, so every shot is lit by the same studio and highlights travel across the
metals as the camera moves: a large key softbox up front-left, a warm rim strip behind-left and a
neutral one behind-right, a ring overhead for round catchlights in the motor bells, a dim fill, a
broad low sweep behind so flat carbon reads as a gradient. One weak directional light along the
key. Khronos PBR Neutral tone mapping (gold stays gold). A soft contact shadow disc under the
assembled drone. CSS vignette and grain over the canvas.

Materials (`lookFor` in `hero/studio.ts`): each GLB material is named `<class>|<r,g,b>`; the class
and CAD colour pick the look. Metals are metalness 1 and everything else 0, never in between;
roughness sets the finish; one environment intensity for every material. The CAD colour is 8-bit
sRGB written into the linear glTF field and is decoded on load.

## Limits

- The studio panel (`_studio.html`) is retired: it drove the old Onshape GLB structure.
- The TPU parts (boots, air unit mount, camera soft mounts, AirTag and antenna mount,
  bumper, XT30 mount) are preliminary in the CAD and fit the DJI O4 Pro only.
- Part names are English strings in `explode.json`, not site copy.
- `build-hero.mjs` and the board scripts remain for Onshape GLB exports of older
  assemblies; the current od3 and od5 do not use them.
