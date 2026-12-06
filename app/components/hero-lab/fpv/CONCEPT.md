# Through the goggles

The page opens as the view through FPV goggles: a quad sitting in a field at dusk, a
Betaflight-style OSD over it, and the site itself living in that OSD (the wordmark is the
craft name, the drone picker is the build profile, ARM is the call to action). Arming
punches out, dives through an abandoned concrete building and races low toward the sun,
then hard-cuts to the real drone on the bench, in the brand-cover view, with the parts
pitched one by one and the kit one click away.

## References and what each gives

| Reference | What works | What I take |
| --- | --- | --- |
| Betaflight OSD (craft name, voltage, mAh, LQ, flight mode, timer, AHI, "DISARMED" warning line) | Dense but every value earns its place; white glyphs with a black outline read on any sky | Monospace, outlined glyphs, the element positions pilots know, the warnings line as the place for the CTA |
| DJI O3 / Walksnail Avatar goggles OSD | Cleaner and calmer than analog, values grouped in the corners, the picture stays free | Corner grouping, a free centre, no boxes or panels |
| FPV freestyle edits (bando sessions at golden hour, punch-outs, gaps) | The punch-out and the gap through a concrete skeleton are the genre's signature shots; backlit silhouettes at dusk | The flight line: sit, arm, punch, dive into the bando, gap the floor, race the field into the sun |
| DJI Avata 2 product page | Opens with first-person footage, then shows the product | Story order: the feeling first, then the hardware |
| Apple product launch films | The hard cut from a moving shot to the product on black | The cut: no transition, the drone is simply there |
| Bruno Simon portfolio, Lusion (Awwwards) | A whole world from cheap procedural geometry and shaders | Box-built bando, shader sky and ground, one post pass for the lens; no downloaded scene assets |
| The OpenDrone brand cover | Drone seen high at the front corner under a big "Open" + "Drone" wordmark | The bench view and its framing |

## The story, beat by beat

1. **Goggles on (first screen).** One still frame (no GPU work after it): the quad's camera
   at grass height, sun on the horizon, the bando ahead. OSD: craft name as the wordmark,
   pack voltage from the build's cell count (6S full = 25.2 V, 4S = 16.8 V), the build's
   radio, flight mode, timer 00:00, "DISARMED". The build profile switch picks 5" or 3".
   Actions in the OSD: **ARM**, **Parts list**, and launch news or the kit price.
2. **Arm.** "ARMED", the motors spool (a faint high-frequency shake), the timer runs.
3. **Flight (about 8 s).** Punch-out, dive, through the first floor of the bando, bank out,
   race low toward the sun. The craft attitude comes from the path's acceleration plus drag,
   so it pitches into speed and banks into turns the way a real quad does; the camera has
   uptilt. Live values (speed, altitude, throttle, sag, mAh, LQ) are a labelled simulation.
   Skip is always there.
4. **Hard cut.** OSD and world gone in one frame: the real drone (the GLBs) on black, in the
   brand-cover view, the wordmark above it.
5. **The parts.** A rail of parts; each click takes the drone apart and the camera into that
   part, with its headline, pitch, three features, specs and its own buy button. The motor
   says it is not an open design.
6. **The kit.** Always one click: the kit button scrolls to the full parts list
   (`HeroBuildGuide` / `HeroBuildChoice`) right under the hero.

## How it sells

ARM is irresistible to the audience: pilots know the gesture, beginners get a ten-second
taste of what they are building toward. Then the cut puts the product where the feeling was.
The buy path never waits for the flight: "Parts list" and launch news (or the kit price)
sit in the OSD from the first frame, every pitched part has its own buy button, and
"Parts, not a ready-to-fly drone" sits beside the kit action.

## How it scales

Everything per drone comes from data: the picker lists `HERO_AIRFRAMES`; the OSD reads the
cell count, radio and specs from a small per-size table derived from `studio.json` notes and
the build's motor SKU; the bench loads `public/models/od<size>/` and its beats. A new drone
needs its model folder, its studio.json and one OSD line (cells, radio). The flight is shared.

## Honesty

- Spec values in the OSD are the build's (cells, radio chip, firmware, ESC firmware).
- Full-pack voltage is cells x 4.20 V.
- Everything that moves during the flight is marked as a simulation in the OSD.
- No range, thrust or weight figures beyond what `studio.json` states.
