# Hero lab: signal, "From stick to thrust"

The drone stays assembled and becomes an explainer of how it works: past the brand cover the carbon turns to glass, and one gold pulse follows a single stick command from the radio link to the spinning props, lighting each board it passes. Each stop says in one honest sentence what that part does, names the real chips doing it, and offers that part to buy.

## References and what this takes from each

| Reference | What works | Taken here |
| --- | --- | --- |
| Apple chip pages (M-series, A-series) | Dark stage, the silicon lit from inside, one claim per screen, the product never leaves | Black stage, boards lit inside a glass body, one sentence per stop |
| Stripe (payments flow diagrams, Connect) | A single animated line that carries the eye through a system | The gold pulse: one line, one direction, one colour |
| Bartosz Ciechanowski (Mechanical watch, GPS, Internal combustion engine) | Each step is exactly one idea; the reader drives the pace; nothing moves that is not being explained | One leg per stop, played once on arrival, then still |
| Neuralink (implant pages) | X-ray views of hardware, thin glowing traces | Fresnel glass shell, thin gold traces |
| Teenage Engineering product pages | Mono technical labels, restraint | Mono eyebrows and part-number chips, no cards |
| Bruno Simon (portfolio) | The 3D object is the interface | The drone is the page; the rail is the only extra navigation |

## The story, stop by stop

| # | Stop | Scene | Words | Buy |
| --- | --- | --- | --- | --- |
| 0 | Brand cover | Solid drone from high at the front corner, wordmark over it | Open-source parts, picker, launch news / parts list, "Parts, not a ready-to-fly drone" | Kit (one click) |
| 1 | Inside | A gold sweep from the nose back turns carbon, motors and props to glass; the boards stay lit; the whole path shows faintly | "One stick input, six stops to thrust." | Kit pill |
| 2 | Radio link | Rings close in on the antenna tip, the pulse runs down the antenna into the receiver | ExpressLRS; LR1121 dual band (5") or SX1281 (3") | Receiver |
| 3 | Receiver to FC | Pulse up off the receiver and along the wire onto the flight controller | ESP32-C3 decodes, CRSF over serial, telemetry back | Kit pill |
| 4 | Flight controller | Two laps round the flight controller: the loop | BMI270 on its own 1.8 V supply, Betaflight on the RP2354B/A | Flight controller |
| 5 | Motor commands | The flight controller lifts off the ESC; four pulses drop into four controllers | DShot to four AT32F421 running AM32, bidirectional DShot back | ESC |
| 6 | Power | Motors turn solid gold; three wires per motor pulse out along the arms; the motors turn over | Gate driver and six MOSFETs per motor, three wires in sequence; "OpenMotor is an OEM motor, not an open design" | Motors |
| 7 | Thrust | Props turn solid and spin up to a blur; the loop pulses again | Four props at four speeds; the gyro sees it and the loop starts again | Props |
| 8 | The kit | Solid drone again beside the parts list | "Build the 5" Freestyle." Open hardware, parts only | Whole kit (HeroBuildGuide / HeroBuildChoice) |

## How it sells

- First screen: "Get launch news" (or the kit, when selling) and "See the parts list", one click to the kit.
- Every stop that pitches a part carries its own buy action (AddToCartButton with `cartAddUrl`, or "Get launch news" while `comingSoon`), and "See the product".
- The kit pill sits on every stop between the cover and the end; the rail lets anyone jump to any stop.
- Explaining how it works is the pitch: a beginner learns what each part is for, an expert sees the real chips, the separate gyro supply and one MCU per motor.

## How it scales to the next drone

- Framing and scene state are geometric and shared (`stops.ts`): a stop names parts by kind, the camera distance is solved from their bounds, the anchors of the signal path (antenna tip, board centres, motor positions) are measured from the loaded model.
- Words are per drone (`copy.ts`, keyed by model folder); a drone without an entry gets the generic words, which name no part numbers. Buy actions find their part by kit role, so a new build in `content/builds.json` sells itself.
- The picker lists `HERO_AIRFRAMES`; the scene loads `public/models/od<size>/`.
