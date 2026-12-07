# hero-final data

Chip positions, signal-path facts and on-screen copy for the final homepage hero. Hardware paths are under `/Users/stan/Incutec/OpenDrone/hardware/`, read only.

| File | Holds |
| --- | --- |
| `chips.ts` | `BOARDS`: per build (`od5`, `od3`) and board role (`rx`, `fc`, `esc`), where the board sits in the loaded assembly (unit id, GLB, KiCad outline, the 2x2 board-mm to GLB axis map, top and bottom surface Z). `CHIPS`: the parts that do the work, with KiCad position, side, body size, rotation and source. ESC entries carry channel, phase, high/low side and gate, drain and source nets. `chipToAssembly()` and `chipSizeAssembly()` turn board mm into assembly metres. |
| `signal.ts` | `SIGNAL`: per stop (link, rx, rx-fc, fc, fc-esc, esc, motor), the chip refs that light up and the facts, each with its source. `SIX_STEP`: the 6-step order for the FET animation. |
| `copy.ts` | `COPY`: cover line, per-stop title, body and spec chips, buy lines (parts not ready-to-fly, video not sold, motor not open). `EXPLAINERS`: IMU, 6-step and gate-driver labels. `SIM_COPY`: simulator intro and controls. |
| `gen/` | `run.sh` regenerates `chips.ts`: `parse_pcb.py` (sexpdata parse of the `.kicad_pcb`), `decode.mjs` (meshopt decode of the board GLBs), `orient.py` (picks the board-to-GLB transform), `gen.py` (selects chips, traces nets through series resistors), `emit_chips.py`. |
| `traces/` | `<build>-<role>.json`: real copper (segments, arcs, vias, pads, KiCad board mm) of the signal-path nets per board, each net tagged with the hero group it lights (`rx-uart`, `rx-rf`, `fc-crsf`, `fc-imu-spi`, `fc-imu-int`, `fc-dshot`, `esc-dshot`, `esc-pwm`, `esc-gate`, `esc-phase`) and a `pathMm` polyline from source pad to sink pad. Regenerate with `scripts/hero-assets/extract-traces.py` (KiCad's Python, pcbnew); its header has the schema and the net choice. |

## Boards per build

| Build | RX | FC | ESC | Source |
| --- | --- | --- | --- | --- |
| od5 | OpenRX Mono | OpenFC Lite 30x30 | OpenESC 30x30 | `content/builds.json` (5-inch), `public/models/od5/chunks.json` |
| od3 | OpenRX Lite UFL | OpenFC Lite Mini 20x20 | OpenESC 20x20 | `content/builds.json` (3-inch), `public/models/od3/chunks.json` |

## Placing a chip in the 3D scene

```mermaid
flowchart LR
  K["KiCad x, y (mm), side"] -->|"minus kicadCentreMm, times m"| G["GLB X, Y (mm)"]
  G -->|"Z = topZMm or bottomZMm, / 1000"| A["assembly metres, Z up"]
  A -->|"+ unit.node.position - unit.base"| E["exploded position"]
  E -->|"under parts, world rotates -90 deg about X"| W["world"]
```

- Every board GLB is one merged mesh (node `board-rx`, `board-fc`, `board-esc`, same as the explode unit id). Chips are not separate meshes: highlight them with overlays at the computed positions.
- The transform was chosen per board from 16 candidates (axis swap, signs, which copper side faces +Z) by matching every KiCad pad centre to the GLB copper (`padgold`) vertices on the right side. Fit (fraction of pads matched) and runner-up are in `BOARDS[...].fit` / `fitRunnerUp`. All six land F.Cu on +Z with a non-mirrored map: RX boards `[[1,0],[0,-1]]`, FC and ESC boards `[[-1,0],[0,1]]` (yawed 180 degrees).
- Verified by rendering outlines at the computed positions on each board, top and bottom: `~/Downloads/hero-lab/final-boss/facts/01-12-*.png`. Every outline sits on its part. On the ESCs the MCUs and gate drivers are on the bottom side (`side: 'bottom'`, -Z), facing the frame.

## Not established

The sources do not state these, so neither the data nor the copy does:

- CRSF baud rate, ExpressLRS packet rate, DShot speed (300/600), gyro sample rate and PID loop rate.
- Any thrust, range, flight time or all-up weight figure.
- RP2354 clock speed, BMI270 range settings.

## Conflicts between sources

Disputed values are kept out of `copy.ts`.

| Topic | Source A | Source B | In the copy |
| --- | --- | --- | --- |
| OpenRX Mono telemetry power | `OpenRX-Mono/README.md`: up to 22 dBm (158 mW) | `public/models/od5/studio.json`: "telemetry up to 100 mW"; `firmware/OpenRX Mono LR1121.json` lists `power_values` 12, 16, 19, 22; whether that is output at the antenna is not stated | Left out |
| OpenESC 30x30 continuous current | `OpenESC-30x30/README.md`: 60 A per channel, no test data in the repo | `studio.json` od5 repeats 60 A | Left out |
| OpenESC 20x20 continuous current | `OpenESC-20x20/README.md`: 40 A per channel, no test data in the repo | `studio.json` od3 repeats 40 A | Left out |
| 3-inch motor variant | `content/builds.json` 3-inch build: `OPENMOTOR-1604-4S` (3800 KV per `OpenMotor/README.md`) | `content/products/openmotor.json` specs show the 6S variant | Resolved: the od3 kit motor is the 1604 4S, 3800 KV. "4S" in the hero copy is correct; do not flag it. `studio.json` now says 3800 KV too |
| OpenRX update methods | `OpenRX-*/README.md`: Betaflight passthrough or Wi-Fi; AGENTS.md: UART, Wi-Fi, passthrough | `content/products/openrx.json`: "Betaflight passthrough or UART" | Not used |
| OpenFC Lite Mini ESC telemetry | `OpenFC-Lite-Mini` P1 pin 4 (ESC telemetry) is on net `PU0RX`, the same net as receiver pad J44 | OpenFC Lite 30x30 keeps them apart (`PU1RX` vs `PIOUART0_RX`); the ESC leaves J1 pin 4 unconnected, so no clash with OpenESC | Not used |
| ESC J1 pin 4 | `OpenFC-Lite/AGENTS.md`: P1 carries ESC telemetry | `OpenESC-*/hardware/*.kicad_pcb`: J1 pin 4 unconnected; RPM returns over bidirectional DShot | Copy says RPM returns on the DShot wire |
