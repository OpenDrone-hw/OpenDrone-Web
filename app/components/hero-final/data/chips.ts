// Chip-level positions for the hero signal path. Generated from the KiCad
// boards (read-only S-expression parse) and checked against the board GLBs.
// Regenerate, do not hand-edit numbers: see README.md in this folder.
//
// Coordinates: xMm, yMm are KiCad board millimetres (absolute page coordinates,
// y grows downward), the footprint centre. wMm, hMm are the package body extent
// along the board X and Y axes after the footprint rotation. side is the copper
// side the part is soldered on ('top' = F.Cu). rotDeg is the KiCad rotation.

export type BuildId = 'od5' | 'od3';
export type BoardRole = 'rx' | 'fc' | 'esc';
export type Side = 'top' | 'bottom';

export type ChipGroup =
  | 'radio' | 'mcu' | 'clock' | 'rf' | 'power' | 'imu' | 'storage' | 'sense'
  | 'gate-driver' | 'fet' | 'motor-pad' | 'rx-link' | 'fc-link' | 'esc-link';

export type Chip = {
  ref: string;
  part: string;
  role: string;
  group: ChipGroup;
  board: string;
  xMm: number;
  yMm: number;
  side: Side;
  wMm: number;
  hMm: number;
  rotDeg: number;
  /** File the position and part came from, relative to OpenDrone/hardware/. */
  source: string;
  /** ESC only: motor channel 1-4. */
  channel?: number;
  /** ESC FETs and motor pads: phase A, B or C. */
  phase?: 'A' | 'B' | 'C';
  /** ESC FETs: drain on +BATT (high side) or source on GND (low side). */
  highSide?: boolean;
  gateNet?: string;
  gateResistor?: string;
  drainNet?: string;
  sourceNet?: string;
  /** ESC MCUs: the DShot input net and pin. */
  dshotNet?: string;
  dshotPin?: string;
  /** Solder pads: the net on the pad. */
  net?: string;
};

/**
 * Where a board sits in the loaded assembly. The hero loader
 * (app/components/hero/assets.ts) puts every chunk under `parts` in the GLB
 * frame: Z up, metres (the `world` group then turns it Y up). Each board GLB is
 * one merged mesh, node name = explode unit id; chips are not separate meshes.
 *
 * Board mm to assembly metres, at the unit's base (unexploded) position:
 *   dx = xMm - kicadCentreMm[0], dy = yMm - kicadCentreMm[1]
 *   X = (glbCentreMm[0] + m[0][0]*dx + m[0][1]*dy) / 1000
 *   Y = (glbCentreMm[1] + m[1][0]*dx + m[1][1]*dy) / 1000
 *   Z = (side === 'top' ? topZMm : bottomZMm) / 1000
 * Add the unit's explode offset (unit.node.position - unit.base) to follow it.
 */
export type BoardPlacement = {
  role: BoardRole;
  board: string;
  label: string;
  unitId: string;
  glb: string;
  outlineMm: [number, number, number, number];
  kicadCentreMm: [number, number];
  glbCentreMm: [number, number];
  m: [[number, number], [number, number]];
  /** FR4 surface Z of the copper side that faces up in the GLB frame, and the other one. */
  topZMm: number;
  bottomZMm: number;
  /** Fraction of KiCad pads matched to copper in the GLB with this transform (best of 16 candidates), and the runner-up. */
  fit: number;
  fitRunnerUp: number;
};

export const BOARDS: Record<BuildId, Record<BoardRole, BoardPlacement>> = {
  od5: {
    fc: {role: 'fc', board: 'OpenFC-Lite', label: 'OpenFC Lite 30x30', unitId: 'board-fc', glb: 'public/models/od5/board-OpenFC-Lite.glb', outlineMm: [134.12, 68.189, 172.062, 106.131], kicadCentreMm: [153.091, 87.16], glbCentreMm: [3.153, -17.807], m: [[-1, 0], [0, 1]], topZMm: 28.337, bottomZMm: 27.427, fit: 0.659, fitRunnerUp: 0.492},
    rx: {role: 'rx', board: 'OpenRX-Mono', label: 'OpenRX Mono', unitId: 'board-rx', glb: 'public/models/od5/board-OpenRX-Mono.glb', outlineMm: [100, 100, 110, 117.3], kicadCentreMm: [105.0, 108.65], glbCentreMm: [2.78, 31.178], m: [[1, 0], [0, -1]], topZMm: 18.879, bottomZMm: 17.969, fit: 0.932, fitRunnerUp: 0.733},
    esc: {role: 'esc', board: 'OpenESC-30x30', label: 'OpenESC 30x30', unitId: 'board-esc', glb: 'public/models/od5/board-OpenESC-30x30-4in1.glb', outlineMm: [54.841, 27.3, 96.424, 69.8], kicadCentreMm: [75.633, 48.55], glbCentreMm: [3.153, -16.607], m: [[-1, 0], [0, 1]], topZMm: 20.832, bottomZMm: 19.302, fit: 0.6, fitRunnerUp: 0.543},
  },
  od3: {
    fc: {role: 'fc', board: 'OpenFC-Lite-Mini', label: 'OpenFC Lite Mini 20x20', unitId: 'board-fc', glb: 'public/models/od3/board-OpenFC-Lite-Mini.glb', outlineMm: [139.172, 73.065, 166.048, 99.941], kicadCentreMm: [152.61, 86.503], glbCentreMm: [3.153, -16.307], m: [[-1, 0], [0, 1]], topZMm: 25.732, bottomZMm: 24.822, fit: 0.638, fitRunnerUp: 0.521},
    rx: {role: 'rx', board: 'OpenRX-Lite-UFL', label: 'OpenRX Lite UFL', unitId: 'board-rx', glb: 'public/models/od3/board-OpenRX-Lite-UFL.glb', outlineMm: [100, 99.5, 110, 111], kicadCentreMm: [105.0, 105.25], glbCentreMm: [2.934, 26.179], m: [[1, 0], [0, -1]], topZMm: 16.827, bottomZMm: 15.917, fit: 0.888, fitRunnerUp: 0.829},
    esc: {role: 'esc', board: 'OpenESC-20x20', label: 'OpenESC 20x20', unitId: 'board-esc', glb: 'public/models/od3/board-OpenESC-20x20-4in1-mini.glb', outlineMm: [60.402, 32.4, 91.598, 65.4], kicadCentreMm: [76.0, 48.9], glbCentreMm: [3.153, -15.607], m: [[-1, 0], [0, 1]], topZMm: 18.532, bottomZMm: 17.002, fit: 0.859, fitRunnerUp: 0.676},
  },
};

const chipsOf = (list: Chip[]) => list;

const OPENFC_LITE: Chip[] = chipsOf([
  {ref: "U2", part: "RP2354B", role: "Flight controller MCU: runs Betaflight, reads the IMU on SPI, decodes CRSF, outputs DShot", group: "mcu", board: "OpenFC-Lite", xMm: 153.1, yMm: 87.1, side: "top", wMm: 10.0, hMm: 10.0, rotDeg: 180, source: "OpenFC-Lite/hardware/OpenFC.kicad_pcb"},
  {ref: "U9", part: "BMI270", role: "IMU: 3-axis gyro and 3-axis accelerometer on SPI, interrupt line to the MCU", group: "imu", board: "OpenFC-Lite", xMm: 160.17, yMm: 83.33, side: "top", wMm: 3.0, hMm: 2.5, rotDeg: 180, source: "OpenFC-Lite/hardware/OpenFC.kicad_pcb"},
  {ref: "U15", part: "LP5912-1.8DRVR", role: "1.8 V LDO: separate supply for the IMU (+1.8V_GYRO to BMI270 VDD)", group: "power", board: "OpenFC-Lite", xMm: 160.54, yMm: 87.343, side: "top", wMm: 2.0, hMm: 2.0, rotDeg: -90, source: "OpenFC-Lite/hardware/OpenFC.kicad_pcb"},
  {ref: "U7", part: "LP5912-3.3DRVR", role: "3.3 V LDO: MCU IO, IMU IO, microSD, OSD", group: "power", board: "OpenFC-Lite", xMm: 153.833, yMm: 78.31, side: "bottom", wMm: 2.0, hMm: 2.0, rotDeg: 0, source: "OpenFC-Lite/hardware/OpenFC.kicad_pcb"},
  {ref: "X1", part: "XTM25012000JT00351001", role: "12 MHz crystal for the MCU", group: "clock", board: "OpenFC-Lite", xMm: 154.05, yMm: 83.81, side: "bottom", wMm: 2.5, hMm: 2.0, rotDeg: 180, source: "OpenFC-Lite/hardware/OpenFC.kicad_pcb"},
  {ref: "Card1", part: "TF PUSH", role: "microSD slot: blackbox log on SPI", group: "storage", board: "OpenFC-Lite", xMm: 145.16, yMm: 87.67, side: "bottom", wMm: 12.5, hMm: 16.7, rotDeg: 90, source: "OpenFC-Lite/hardware/OpenFC.kicad_pcb"},
  {ref: "P1", part: "SM08B-SRSS-TB(LF)(SN)", role: "ESC connector, JST SH 8-pin: +BATT, GND, current, telemetry, M1-M4", group: "esc-link", board: "OpenFC-Lite", xMm: 151.97, yMm: 72.57, side: "bottom", wMm: 10.8, hMm: 5.55, rotDeg: 0, source: "OpenFC-Lite/hardware/OpenFC.kicad_pcb"},
  {ref: "CN1", part: "SM04B-SRSS-TB", role: "Receiver connector, JST SH 4-pin: +5V, GND, PIO UART0 RX/TX", group: "rx-link", board: "OpenFC-Lite", xMm: 167.673, yMm: 80.03, side: "bottom", wMm: 5.55, hMm: 6.8, rotDeg: -90, source: "OpenFC-Lite/hardware/OpenFC.kicad_pcb"},
  {ref: "J43.1", part: "PIO UART0 TX", role: "Receiver solder pad (PIO UART0 TX)", group: "rx-link", board: "OpenFC-Lite", xMm: 154.26, yMm: 99.8, side: "top", wMm: 1.6, hMm: 2.2, rotDeg: 90, source: "OpenFC-Lite/hardware/OpenFC.kicad_pcb", net: "/PADS/PIOUART0_TX"},
  {ref: "J44.1", part: "PIO UART0 RX", role: "Receiver solder pad (PIO UART0 RX)", group: "rx-link", board: "OpenFC-Lite", xMm: 156.76, yMm: 99.8, side: "top", wMm: 1.6, hMm: 2.2, rotDeg: 90, source: "OpenFC-Lite/hardware/OpenFC.kicad_pcb", net: "/PADS/PIOUART0_RX"},
  {ref: "J35.1", part: "M1", role: "Motor 1 signal pad (DShot out)", group: "esc-link", board: "OpenFC-Lite", xMm: 150.56, yMm: 74.54, side: "top", wMm: 1.6, hMm: 2.2, rotDeg: -90, source: "OpenFC-Lite/hardware/OpenFC.kicad_pcb", net: "/PADS/M1"},
  {ref: "J37.1", part: "M2", role: "Motor 2 signal pad (DShot out)", group: "esc-link", board: "OpenFC-Lite", xMm: 153.06, yMm: 74.54, side: "top", wMm: 1.6, hMm: 2.2, rotDeg: -90, source: "OpenFC-Lite/hardware/OpenFC.kicad_pcb", net: "/PADS/M2"},
  {ref: "J39.1", part: "M3", role: "Motor 3 signal pad (DShot out)", group: "esc-link", board: "OpenFC-Lite", xMm: 155.56, yMm: 74.54, side: "top", wMm: 1.6, hMm: 2.2, rotDeg: -90, source: "OpenFC-Lite/hardware/OpenFC.kicad_pcb", net: "/PADS/M3"},
  {ref: "J41.1", part: "M4", role: "Motor 4 signal pad (DShot out)", group: "esc-link", board: "OpenFC-Lite", xMm: 158.06, yMm: 74.54, side: "top", wMm: 1.6, hMm: 2.2, rotDeg: -90, source: "OpenFC-Lite/hardware/OpenFC.kicad_pcb", net: "/PADS/M4"},
]);

const OPENFC_LITE_MINI: Chip[] = chipsOf([
  {ref: "U10", part: "RP2354A", role: "Flight controller MCU: runs Betaflight, reads the IMU on SPI, decodes CRSF, outputs DShot", group: "mcu", board: "OpenFC-Lite-Mini", xMm: 152.505, yMm: 87.483, side: "top", wMm: 7.0, hMm: 7.0, rotDeg: 90, source: "OpenFC-Lite-Mini/hardware/OpenFC.kicad_pcb"},
  {ref: "U9", part: "BMI270", role: "IMU: 3-axis gyro and 3-axis accelerometer on SPI, interrupt line to the MCU", group: "imu", board: "OpenFC-Lite-Mini", xMm: 155.25, yMm: 93.215, side: "top", wMm: 2.5, hMm: 3.0, rotDeg: 90, source: "OpenFC-Lite-Mini/hardware/OpenFC.kicad_pcb"},
  {ref: "U12", part: "LP5912-1.8DRVR", role: "1.8 V LDO: separate supply for the IMU (+1.8V_GYRO to BMI270 VDD)", group: "power", board: "OpenFC-Lite-Mini", xMm: 150.76, yMm: 93.892, side: "top", wMm: 2.0, hMm: 2.0, rotDeg: 180, source: "OpenFC-Lite-Mini/hardware/OpenFC.kicad_pcb"},
  {ref: "U7", part: "LP5912-3.3DRVR", role: "3.3 V LDO: MCU IO, IMU IO, microSD, OSD", group: "power", board: "OpenFC-Lite-Mini", xMm: 150.68, yMm: 88.302, side: "bottom", wMm: 2.0, hMm: 2.0, rotDeg: -90, source: "OpenFC-Lite-Mini/hardware/OpenFC.kicad_pcb"},
  {ref: "X1", part: "XTM25012000JT00351001", role: "12 MHz crystal for the MCU", group: "clock", board: "OpenFC-Lite-Mini", xMm: 153.135, yMm: 88.155, side: "bottom", wMm: 2.0, hMm: 2.5, rotDeg: -90, source: "OpenFC-Lite-Mini/hardware/OpenFC.kicad_pcb"},
  {ref: "Card1", part: "TF-021B-H265", role: "microSD slot: blackbox log on SPI", group: "storage", board: "OpenFC-Lite-Mini", xMm: 162.25, yMm: 86.483, side: "bottom", wMm: 3.6, hMm: 13.44, rotDeg: -90, source: "OpenFC-Lite-Mini/hardware/OpenFC.kicad_pcb"},
  {ref: "P1", part: "SM08B-SRSS-TB(LF)(SN)", role: "ESC connector, JST SH 8-pin: +BATT, GND, current, telemetry, M1-M4", group: "esc-link", board: "OpenFC-Lite-Mini", xMm: 152.62, yMm: 76.243, side: "bottom", wMm: 10.8, hMm: 5.55, rotDeg: 0, source: "OpenFC-Lite-Mini/hardware/OpenFC.kicad_pcb"},
  {ref: "J43.1", part: "PIO UART0 TX", role: "Receiver solder pad (PIO UART0 TX)", group: "rx-link", board: "OpenFC-Lite-Mini", xMm: 140.94, yMm: 83.01, side: "top", wMm: 2.3, hMm: 1.4, rotDeg: 180, source: "OpenFC-Lite-Mini/hardware/OpenFC.kicad_pcb", net: "/PADS/PIOUART0_TX"},
  {ref: "J44.1", part: "PIO UART0 RX", role: "Receiver solder pad (PIO UART0 RX)", group: "rx-link", board: "OpenFC-Lite-Mini", xMm: 140.94, yMm: 80.76, side: "top", wMm: 2.3, hMm: 1.4, rotDeg: 180, source: "OpenFC-Lite-Mini/hardware/OpenFC.kicad_pcb", net: "/PADS/PU0RX"},
  {ref: "J35.1", part: "M1", role: "Motor 1 signal pad (DShot out)", group: "esc-link", board: "OpenFC-Lite-Mini", xMm: 151.42, yMm: 74.72, side: "top", wMm: 1.4, hMm: 2.3, rotDeg: 90, source: "OpenFC-Lite-Mini/hardware/OpenFC.kicad_pcb", net: "/PADS/M1"},
  {ref: "J37.1", part: "M2", role: "Motor 2 signal pad (DShot out)", group: "esc-link", board: "OpenFC-Lite-Mini", xMm: 153.67, yMm: 74.72, side: "top", wMm: 1.4, hMm: 2.3, rotDeg: 90, source: "OpenFC-Lite-Mini/hardware/OpenFC.kicad_pcb", net: "/PADS/M2"},
  {ref: "J39.1", part: "M3", role: "Motor 3 signal pad (DShot out)", group: "esc-link", board: "OpenFC-Lite-Mini", xMm: 155.92, yMm: 74.72, side: "top", wMm: 1.4, hMm: 2.3, rotDeg: 90, source: "OpenFC-Lite-Mini/hardware/OpenFC.kicad_pcb", net: "/PADS/M3"},
  {ref: "J41.1", part: "M4", role: "Motor 4 signal pad (DShot out)", group: "esc-link", board: "OpenFC-Lite-Mini", xMm: 158.17, yMm: 74.72, side: "top", wMm: 1.4, hMm: 2.3, rotDeg: 90, source: "OpenFC-Lite-Mini/hardware/OpenFC.kicad_pcb", net: "/PADS/M4"},
]);

const OPENRX_MONO: Chip[] = chipsOf([
  {ref: "U3", part: "LR1121IMLTRT", role: "Radio transceiver: receives the ExpressLRS packet on sub-GHz or 2.4 GHz, controlled over SPI by the ESP32-C3", group: "radio", board: "OpenRX-Mono", xMm: 105.65, yMm: 110.75, side: "top", wMm: 5.0, hMm: 5.0, rotDeg: 0, source: "OpenRX-Mono/hardware/OpenRX-Mono.kicad_pcb"},
  {ref: "U1", part: "ESP32-C3", role: "MCU: runs ExpressLRS, drives the radio over SPI, outputs CRSF on UART0", group: "mcu", board: "OpenRX-Mono", xMm: 106.95, yMm: 108.6, side: "bottom", wMm: 5.0, hMm: 5.0, rotDeg: 180, source: "OpenRX-Mono/hardware/OpenRX-Mono.kicad_pcb"},
  {ref: "OSC1", part: "OW7EL89CENUYO3YLC-32M", role: "32 MHz TCXO for the LR1121", group: "clock", board: "OpenRX-Mono", xMm: 101.35, yMm: 112.2, side: "top", wMm: 1.6, hMm: 2.0, rotDeg: 90, source: "OpenRX-Mono/hardware/OpenRX-Mono.kicad_pcb"},
  {ref: "X1", part: "CJ17-400001010B20", role: "40 MHz crystal for the ESP32-C3", group: "clock", board: "OpenRX-Mono", xMm: 104.55, yMm: 104.65, side: "bottom", wMm: 1.6, hMm: 1.2, rotDeg: 0, source: "OpenRX-Mono/hardware/OpenRX-Mono.kicad_pcb"},
  {ref: "J1", part: "Conn_Coaxial_Small", role: "U.FL antenna connector (link antenna)", group: "rf", board: "OpenRX-Mono", xMm: 102.2, yMm: 101.3, side: "top", wMm: 3.0, hMm: 2.6, rotDeg: 90, source: "OpenRX-Mono/hardware/OpenRX-Mono.kicad_pcb"},
  {ref: "FL1", part: "2450FM07D0034T", role: "2.4 GHz filter", group: "rf", board: "OpenRX-Mono", xMm: 107.7, yMm: 106.45, side: "top", wMm: 1.06, hMm: 1.06, rotDeg: 45, source: "OpenRX-Mono/hardware/OpenRX-Mono.kicad_pcb"},
  {ref: "AE1", part: "2450AT18A100E", role: "Ceramic Wi-Fi antenna for the ESP32-C3 (configuration and updates)", group: "rf", board: "OpenRX-Mono", xMm: 101.1, yMm: 104.85, side: "bottom", wMm: 1.6, hMm: 3.2, rotDeg: -90, source: "OpenRX-Mono/hardware/OpenRX-Mono.kicad_pcb"},
  {ref: "U2", part: "TLV75533PDQNR", role: "3.3 V LDO from the 5 V pad", group: "power", board: "OpenRX-Mono", xMm: 101.35, yMm: 112.95, side: "bottom", wMm: 1.0, hMm: 1.0, rotDeg: -90, source: "OpenRX-Mono/hardware/OpenRX-Mono.kicad_pcb"},
  {ref: "U4", part: "RFX2401C", role: "2.4 GHz PA/LNA", group: "rf", board: "OpenRX-Mono", xMm: 108, yMm: 103.4, side: "top", wMm: 3.0, hMm: 3.0, rotDeg: 0, source: "OpenRX-Mono/hardware/OpenRX-Mono.kicad_pcb"},
  {ref: "U5", part: "SKY13373-460LF", role: "RF switch: 2.4 GHz and sub-GHz paths share one U.FL", group: "rf", board: "OpenRX-Mono", xMm: 104.9, yMm: 103.8, side: "top", wMm: 2.0, hMm: 2.0, rotDeg: 90, source: "OpenRX-Mono/hardware/OpenRX-Mono.kicad_pcb"},
  {ref: "T1", part: "0900PC16J0042001E", role: "Sub-GHz matching network (IPD)", group: "rf", board: "OpenRX-Mono", xMm: 104.8, yMm: 106.35, side: "top", wMm: 2.0, hMm: 1.6, rotDeg: 0, source: "OpenRX-Mono/hardware/OpenRX-Mono.kicad_pcb"},
  {ref: "TP1", part: "Solder pad RX", role: "CRSF serial input to the receiver (from FC TX)", group: "fc-link", board: "OpenRX-Mono", xMm: 101.19, yMm: 117.3, side: "top", wMm: 1.9, hMm: 4.5, rotDeg: 0, source: "OpenRX-Mono/hardware/OpenRX-Mono.kicad_pcb"},
  {ref: "TP2", part: "Solder pad TX", role: "CRSF serial output from the receiver (to FC RX)", group: "fc-link", board: "OpenRX-Mono", xMm: 103.73, yMm: 117.3, side: "top", wMm: 1.9, hMm: 4.5, rotDeg: 0, source: "OpenRX-Mono/hardware/OpenRX-Mono.kicad_pcb"},
  {ref: "TP3", part: "Solder pad 5V", role: "5 V supply pad", group: "fc-link", board: "OpenRX-Mono", xMm: 106.27, yMm: 117.3, side: "top", wMm: 1.9, hMm: 4.5, rotDeg: 0, source: "OpenRX-Mono/hardware/OpenRX-Mono.kicad_pcb"},
  {ref: "TP4", part: "Solder pad GND", role: "Ground pad", group: "fc-link", board: "OpenRX-Mono", xMm: 108.81, yMm: 117.3, side: "top", wMm: 1.9, hMm: 4.5, rotDeg: 0, source: "OpenRX-Mono/hardware/OpenRX-Mono.kicad_pcb"},
]);

const OPENRX_LITE_UFL: Chip[] = chipsOf([
  {ref: "U3", part: "SX1281IMLTRT", role: "Radio transceiver: receives the ExpressLRS packet on 2.4 GHz, controlled over SPI by the ESP32-C3", group: "radio", board: "OpenRX-Lite-UFL", xMm: 102.6, yMm: 105.05, side: "top", wMm: 4.0, hMm: 4.0, rotDeg: 0, source: "OpenRX-Lite-UFL/hardware/OpenRX-Lite-UFL.kicad_pcb"},
  {ref: "U1", part: "ESP32-C3", role: "MCU: runs ExpressLRS, drives the radio over SPI, outputs CRSF on UART0", group: "mcu", board: "OpenRX-Lite-UFL", xMm: 106.95, yMm: 102.55, side: "bottom", wMm: 5.0, hMm: 5.0, rotDeg: 90, source: "OpenRX-Lite-UFL/hardware/OpenRX-Lite-UFL.kicad_pcb"},
  {ref: "OSC1", part: "OW7EL89CENUNFAYLC-52M", role: "52 MHz TCXO for the SX1281", group: "clock", board: "OpenRX-Lite-UFL", xMm: 101.45, yMm: 107.4, side: "bottom", wMm: 2.0, hMm: 1.6, rotDeg: 180, source: "OpenRX-Lite-UFL/hardware/OpenRX-Lite-UFL.kicad_pcb"},
  {ref: "X1", part: "CJ17-400001010B20", role: "40 MHz crystal for the ESP32-C3", group: "clock", board: "OpenRX-Lite-UFL", xMm: 108.2, yMm: 106.2, side: "top", wMm: 1.6, hMm: 1.2, rotDeg: 180, source: "OpenRX-Lite-UFL/hardware/OpenRX-Lite-UFL.kicad_pcb"},
  {ref: "J1", part: "Conn_Coaxial", role: "U.FL antenna connector (link antenna)", group: "rf", board: "OpenRX-Lite-UFL", xMm: 108.1, yMm: 101.7, side: "top", wMm: 2.6, hMm: 3.0, rotDeg: 0, source: "OpenRX-Lite-UFL/hardware/OpenRX-Lite-UFL.kicad_pcb"},
  {ref: "FL1", part: "2450FM07D0034T", role: "2.4 GHz filter", group: "rf", board: "OpenRX-Lite-UFL", xMm: 103.4, yMm: 101.9, side: "top", wMm: 1.0, hMm: 0.5, rotDeg: 0, source: "OpenRX-Lite-UFL/hardware/OpenRX-Lite-UFL.kicad_pcb"},
  {ref: "AE1", part: "2450AT18A100E", role: "Ceramic Wi-Fi antenna for the ESP32-C3 (configuration and updates)", group: "rf", board: "OpenRX-Lite-UFL", xMm: 107.7, yMm: 107.35, side: "bottom", wMm: 3.2, hMm: 1.6, rotDeg: 0, source: "OpenRX-Lite-UFL/hardware/OpenRX-Lite-UFL.kicad_pcb"},
  {ref: "U2", part: "TLV75533PDQNR", role: "3.3 V LDO from the 5 V pad", group: "power", board: "OpenRX-Lite-UFL", xMm: 100.95, yMm: 100.95, side: "bottom", wMm: 1.0, hMm: 1.0, rotDeg: 180, source: "OpenRX-Lite-UFL/hardware/OpenRX-Lite-UFL.kicad_pcb"},
  {ref: "TP1", part: "Solder pad RX", role: "CRSF serial input to the receiver (from FC TX)", group: "fc-link", board: "OpenRX-Lite-UFL", xMm: 101.184, yMm: 111, side: "top", wMm: 1.9, hMm: 4.5, rotDeg: 0, source: "OpenRX-Lite-UFL/hardware/OpenRX-Lite-UFL.kicad_pcb"},
  {ref: "TP2", part: "Solder pad TX", role: "CRSF serial output from the receiver (to FC RX)", group: "fc-link", board: "OpenRX-Lite-UFL", xMm: 103.724, yMm: 111, side: "top", wMm: 1.9, hMm: 4.5, rotDeg: 0, source: "OpenRX-Lite-UFL/hardware/OpenRX-Lite-UFL.kicad_pcb"},
  {ref: "TP3", part: "Solder pad 5V", role: "5 V supply pad", group: "fc-link", board: "OpenRX-Lite-UFL", xMm: 106.27, yMm: 111, side: "top", wMm: 1.9, hMm: 4.5, rotDeg: 0, source: "OpenRX-Lite-UFL/hardware/OpenRX-Lite-UFL.kicad_pcb"},
  {ref: "TP4", part: "Solder pad GND", role: "Ground pad", group: "fc-link", board: "OpenRX-Lite-UFL", xMm: 108.81, yMm: 111, side: "top", wMm: 1.9, hMm: 4.5, rotDeg: 0, source: "OpenRX-Lite-UFL/hardware/OpenRX-Lite-UFL.kicad_pcb"},
]);

const OPENESC_30X30: Chip[] = chipsOf([
  {ref: "U7", part: "AT32F421G8U7", role: "Channel 3 MCU: runs AM32, decodes DShot on M3, times commutation from back-EMF", group: "mcu", board: "OpenESC-30x30", xMm: 71.63, yMm: 50.81, side: "bottom", wMm: 4.0, hMm: 4.0, rotDeg: 180, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", channel: 3, dshotNet: "/M3", dshotPin: "PB4 (pad 25) via R57"},
  {ref: "U5", part: "AT32F421G8U7", role: "Channel 2 MCU: runs AM32, decodes DShot on M2, times commutation from back-EMF", group: "mcu", board: "OpenESC-30x30", xMm: 79.71, yMm: 39.72, side: "bottom", wMm: 4.0, hMm: 4.0, rotDeg: 0, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", channel: 2, dshotNet: "/M2", dshotPin: "PB4 (pad 25) via R39"},
  {ref: "U9", part: "AT32F421G8U7", role: "Channel 4 MCU: runs AM32, decodes DShot on M4, times commutation from back-EMF", group: "mcu", board: "OpenESC-30x30", xMm: 71.56, yMm: 41.15, side: "bottom", wMm: 4.0, hMm: 4.0, rotDeg: 180, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", channel: 4, dshotNet: "/M4", dshotPin: "PB4 (pad 25) via R87"},
  {ref: "U2", part: "AT32F421G8U7", role: "Channel 1 MCU: runs AM32, decodes DShot on M1, times commutation from back-EMF", group: "mcu", board: "OpenESC-30x30", xMm: 79.65, yMm: 48.77, side: "bottom", wMm: 4.0, hMm: 4.0, rotDeg: 0, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", channel: 1, dshotNet: "/M1", dshotPin: "PB4 (pad 25) via R20"},
  {ref: "U4", part: "NSG2065Q", role: "Channel 1 gate driver: three half-bridges, takes AH/BH/CH and AL/BL/CL from the MCU, drives 6 FET gates", group: "gate-driver", board: "OpenESC-30x30", xMm: 84.28, yMm: 49.83, side: "bottom", wMm: 4.0, hMm: 4.0, rotDeg: -90, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", channel: 1},
  {ref: "U6", part: "NSG2065Q", role: "Channel 2 gate driver: three half-bridges, takes AH/BH/CH and AL/BL/CL from the MCU, drives 6 FET gates", group: "gate-driver", board: "OpenESC-30x30", xMm: 84.34, yMm: 40.78, side: "bottom", wMm: 4.0, hMm: 4.0, rotDeg: -90, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", channel: 2},
  {ref: "U8", part: "NSG2065Q", role: "Channel 3 gate driver: three half-bridges, takes AH/BH/CH and AL/BL/CL from the MCU, drives 6 FET gates", group: "gate-driver", board: "OpenESC-30x30", xMm: 67, yMm: 49.75, side: "bottom", wMm: 4.0, hMm: 4.0, rotDeg: 90, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", channel: 3},
  {ref: "U10", part: "NSG2065Q", role: "Channel 4 gate driver: three half-bridges, takes AH/BH/CH and AL/BL/CL from the MCU, drives 6 FET gates", group: "gate-driver", board: "OpenESC-30x30", xMm: 66.93, yMm: 40.09, side: "bottom", wMm: 4.0, hMm: 4.0, rotDeg: 90, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", channel: 4},
  {ref: "Q19", part: "SP40N01GHNK", role: "Channel 4 phase A high-side MOSFET", group: "fet", board: "OpenESC-30x30", xMm: 66.865, yMm: 32.28, side: "top", wMm: 6.0, hMm: 5.0, rotDeg: -90, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", channel: 4, phase: "A", highSide: true, gateNet: "/ESC4/GHA", gateResistor: "R79", drainNet: "+BATT", sourceNet: "/ESC4/MotorA"},
  {ref: "Q13", part: "SP40N01GHNK", role: "Channel 3 phase A high-side MOSFET", group: "fet", board: "OpenESC-30x30", xMm: 61.155, yMm: 50.95, side: "top", wMm: 6.0, hMm: 5.0, rotDeg: -90, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", channel: 3, phase: "A", highSide: true, gateNet: "/ESC3/GHA", gateResistor: "R78", drainNet: "+BATT", sourceNet: "/ESC3/MotorA"},
  {ref: "Q7", part: "SP40N01GHNK", role: "Channel 2 phase A high-side MOSFET", group: "fet", board: "OpenESC-30x30", xMm: 90.06, yMm: 43.63, side: "top", wMm: 6.0, hMm: 5.0, rotDeg: 90, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", channel: 2, phase: "A", highSide: true, gateNet: "/ESC2/GHA", gateResistor: "R77", drainNet: "+BATT", sourceNet: "/ESC2/MotorA"},
  {ref: "Q17", part: "SP40N01GHNK", role: "Channel 2 phase C high-side MOSFET", group: "fet", board: "OpenESC-30x30", xMm: 84.455, yMm: 32.225, side: "top", wMm: 6.0, hMm: 5.0, rotDeg: 90, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", channel: 2, phase: "C", highSide: true, gateNet: "/ESC2/GHC", gateResistor: "R24", drainNet: "+BATT", sourceNet: "/ESC2/MotorC"},
  {ref: "Q9", part: "SP40N01GHNK", role: "Channel 3 phase B high-side MOSFET", group: "fet", board: "OpenESC-30x30", xMm: 61.24, yMm: 56.78, side: "top", wMm: 6.0, hMm: 5.0, rotDeg: -90, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", channel: 3, phase: "B", highSide: true, gateNet: "/ESC3/GHB", gateResistor: "R60", drainNet: "+BATT", sourceNet: "/ESC3/MotorB"},
  {ref: "Q20", part: "SP40N01GHNK", role: "Channel 4 phase C high-side MOSFET", group: "fet", board: "OpenESC-30x30", xMm: 61.27, yMm: 43.725, side: "top", wMm: 6.0, hMm: 5.0, rotDeg: -90, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", channel: 4, phase: "C", highSide: true, gateNet: "/ESC4/GHC", gateResistor: "R38", drainNet: "+BATT", sourceNet: "/ESC4/MotorC"},
  {ref: "Q8", part: "SP40N01GHNK", role: "Channel 2 phase B high-side MOSFET", group: "fet", board: "OpenESC-30x30", xMm: 90.04, yMm: 37.85, side: "top", wMm: 6.0, hMm: 5.0, rotDeg: 90, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", channel: 2, phase: "B", highSide: true, gateNet: "/ESC2/GHB", gateResistor: "R56", drainNet: "+BATT", sourceNet: "/ESC2/MotorB"},
  {ref: "Q10", part: "SP40N01GHNK", role: "Channel 4 phase B high-side MOSFET", group: "fet", board: "OpenESC-30x30", xMm: 61.28, yMm: 37.805, side: "top", wMm: 6.0, hMm: 5.0, rotDeg: -90, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", channel: 4, phase: "B", highSide: true, gateNet: "/ESC4/GHB", gateResistor: "R61", drainNet: "+BATT", sourceNet: "/ESC4/MotorB"},
  {ref: "Q6", part: "SP40N01GHNK", role: "Channel 1 phase B high-side MOSFET", group: "fet", board: "OpenESC-30x30", xMm: 90.05, yMm: 56.675, side: "top", wMm: 6.0, hMm: 5.0, rotDeg: 90, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", channel: 1, phase: "B", highSide: true, gateNet: "/ESC1/GHB", gateResistor: "R55", drainNet: "+BATT", sourceNet: "/ESC1/MotorB"},
  {ref: "Q16", part: "SP40N01GHNK", role: "Channel 1 phase C high-side MOSFET", group: "fet", board: "OpenESC-30x30", xMm: 90.07, yMm: 50.97, side: "top", wMm: 6.0, hMm: 5.0, rotDeg: 90, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", channel: 1, phase: "C", highSide: true, gateNet: "/ESC1/GHC", gateResistor: "R23", drainNet: "+BATT", sourceNet: "/ESC1/MotorC"},
  {ref: "Q5", part: "SP40N01GHNK", role: "Channel 4 phase A low-side MOSFET", group: "fet", board: "OpenESC-30x30", xMm: 66.865, yMm: 32.28, side: "bottom", wMm: 6.0, hMm: 5.0, rotDeg: -90, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", channel: 4, phase: "A", highSide: false, gateNet: "/ESC4/GLA", gateResistor: "R83", drainNet: "/ESC4/MotorA", sourceNet: "GND"},
  {ref: "Q12", part: "SP40N01GHNK", role: "Channel 2 phase B low-side MOSFET", group: "fet", board: "OpenESC-30x30", xMm: 91.88, yMm: 37.85, side: "bottom", wMm: 6.0, hMm: 5.0, rotDeg: 90, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", channel: 2, phase: "B", highSide: false, gateNet: "/ESC2/GLB", gateResistor: "R63", drainNet: "/ESC2/MotorB", sourceNet: "GND"},
  {ref: "Q1", part: "SP40N01GHNK", role: "Channel 1 phase A high-side MOSFET", group: "fet", board: "OpenESC-30x30", xMm: 79.118, yMm: 61.711, side: "bottom", wMm: 6.0, hMm: 5.0, rotDeg: -90, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", channel: 1, phase: "A", highSide: true, gateNet: "/ESC1/GHA", gateResistor: "R76", drainNet: "+BATT", sourceNet: "/ESC1/MotorA"},
  {ref: "Q2", part: "SP40N01GHNK", role: "Channel 1 phase A low-side MOSFET", group: "fet", board: "OpenESC-30x30", xMm: 85.465, yMm: 60.1, side: "bottom", wMm: 5.0, hMm: 6.0, rotDeg: 0, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", channel: 1, phase: "A", highSide: false, gateNet: "/ESC1/GLA", gateResistor: "R80", drainNet: "/ESC1/MotorA", sourceNet: "GND"},
  {ref: "Q15", part: "SP40N01GHNK", role: "Channel 4 phase B low-side MOSFET", group: "fet", board: "OpenESC-30x30", xMm: 59.425, yMm: 37.775, side: "bottom", wMm: 6.0, hMm: 5.0, rotDeg: -90, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", channel: 4, phase: "B", highSide: false, gateNet: "/ESC4/GLB", gateResistor: "R75", drainNet: "/ESC4/MotorB", sourceNet: "GND"},
  {ref: "Q21", part: "SP40N01GHNK", role: "Channel 1 phase C low-side MOSFET", group: "fet", board: "OpenESC-30x30", xMm: 91.86, yMm: 50.97, side: "bottom", wMm: 6.0, hMm: 5.0, rotDeg: 90, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", channel: 1, phase: "C", highSide: false, gateNet: "/ESC1/GLC", gateResistor: "R42", drainNet: "/ESC1/MotorC", sourceNet: "GND"},
  {ref: "Q18", part: "SP40N01GHNK", role: "Channel 3 phase C high-side MOSFET", group: "fet", board: "OpenESC-30x30", xMm: 72.138, yMm: 61.699, side: "bottom", wMm: 6.0, hMm: 5.0, rotDeg: 90, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", channel: 3, phase: "C", highSide: true, gateNet: "/ESC3/GHC", gateResistor: "R37", drainNet: "+BATT", sourceNet: "/ESC3/MotorC"},
  {ref: "Q23", part: "SP40N01GHNK", role: "Channel 3 phase C low-side MOSFET", group: "fet", board: "OpenESC-30x30", xMm: 65.815, yMm: 60.135, side: "bottom", wMm: 5.0, hMm: 6.0, rotDeg: 0, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", channel: 3, phase: "C", highSide: false, gateNet: "/ESC3/GLC", gateResistor: "R44", drainNet: "/ESC3/MotorC", sourceNet: "GND"},
  {ref: "Q3", part: "SP40N01GHNK", role: "Channel 2 phase A low-side MOSFET", group: "fet", board: "OpenESC-30x30", xMm: 91.88, yMm: 43.633, side: "bottom", wMm: 6.0, hMm: 5.0, rotDeg: 90, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", channel: 2, phase: "A", highSide: false, gateNet: "/ESC2/GLA", gateResistor: "R81", drainNet: "/ESC2/MotorA", sourceNet: "GND"},
  {ref: "Q14", part: "SP40N01GHNK", role: "Channel 3 phase B low-side MOSFET", group: "fet", board: "OpenESC-30x30", xMm: 59.455, yMm: 56.81, side: "bottom", wMm: 6.0, hMm: 5.0, rotDeg: -90, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", channel: 3, phase: "B", highSide: false, gateNet: "/ESC3/GLB", gateResistor: "R74", drainNet: "/ESC3/MotorB", sourceNet: "GND"},
  {ref: "Q22", part: "SP40N01GHNK", role: "Channel 2 phase C low-side MOSFET", group: "fet", board: "OpenESC-30x30", xMm: 84.45, yMm: 32.225, side: "bottom", wMm: 6.0, hMm: 5.0, rotDeg: 90, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", channel: 2, phase: "C", highSide: false, gateNet: "/ESC2/GLC", gateResistor: "R43", drainNet: "/ESC2/MotorC", sourceNet: "GND"},
  {ref: "Q4", part: "SP40N01GHNK", role: "Channel 3 phase A low-side MOSFET", group: "fet", board: "OpenESC-30x30", xMm: 59.455, yMm: 50.98, side: "bottom", wMm: 6.0, hMm: 5.0, rotDeg: -90, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", channel: 3, phase: "A", highSide: false, gateNet: "/ESC3/GLA", gateResistor: "R82", drainNet: "/ESC3/MotorA", sourceNet: "GND"},
  {ref: "Q11", part: "SP40N01GHNK", role: "Channel 1 phase B low-side MOSFET", group: "fet", board: "OpenESC-30x30", xMm: 91.83, yMm: 56.68, side: "bottom", wMm: 6.0, hMm: 5.0, rotDeg: 90, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", channel: 1, phase: "B", highSide: false, gateNet: "/ESC1/GLB", gateResistor: "R62", drainNet: "/ESC1/MotorB", sourceNet: "GND"},
  {ref: "Q24", part: "SP40N01GHNK", role: "Channel 4 phase C low-side MOSFET", group: "fet", board: "OpenESC-30x30", xMm: 59.395, yMm: 43.745, side: "bottom", wMm: 6.0, hMm: 5.0, rotDeg: -90, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", channel: 4, phase: "C", highSide: false, gateNet: "/ESC4/GLC", gateResistor: "R45", drainNet: "/ESC4/MotorC", sourceNet: "GND"},
  {ref: "U3.12", part: "Motor 4 A", role: "Channel 4 motor wire pad, phase A", group: "motor-pad", board: "OpenESC-30x30", xMm: 55.422, yMm: 35.5, side: "top", wMm: 3.6, hMm: 2.2, rotDeg: 0, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", net: "/ESC4/MotorA", channel: 4, phase: "A"},
  {ref: "U3.12", part: "Motor 4 A", role: "Channel 4 motor wire pad, phase A", group: "motor-pad", board: "OpenESC-30x30", xMm: 55.422, yMm: 35.5, side: "top", wMm: 3.6, hMm: 2.2, rotDeg: 0, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", net: "/ESC4/MotorA", channel: 4, phase: "A"},
  {ref: "U3.13", part: "Motor 4 B", role: "Channel 4 motor wire pad, phase B", group: "motor-pad", board: "OpenESC-30x30", xMm: 55.422, yMm: 38.0, side: "top", wMm: 3.6, hMm: 2.2, rotDeg: 0, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", net: "/ESC4/MotorB", channel: 4, phase: "B"},
  {ref: "U3.13", part: "Motor 4 B", role: "Channel 4 motor wire pad, phase B", group: "motor-pad", board: "OpenESC-30x30", xMm: 55.422, yMm: 38.0, side: "top", wMm: 3.6, hMm: 2.2, rotDeg: 0, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", net: "/ESC4/MotorB", channel: 4, phase: "B"},
  {ref: "U3.14", part: "Motor 4 C", role: "Channel 4 motor wire pad, phase C", group: "motor-pad", board: "OpenESC-30x30", xMm: 55.422, yMm: 43.3, side: "top", wMm: 3.6, hMm: 2.2, rotDeg: 0, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", net: "/ESC4/MotorC", channel: 4, phase: "C"},
  {ref: "U3.14", part: "Motor 4 C", role: "Channel 4 motor wire pad, phase C", group: "motor-pad", board: "OpenESC-30x30", xMm: 55.422, yMm: 43.3, side: "top", wMm: 3.6, hMm: 2.2, rotDeg: 0, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", net: "/ESC4/MotorC", channel: 4, phase: "C"},
  {ref: "U3.15", part: "Motor 3 A", role: "Channel 3 motor wire pad, phase A", group: "motor-pad", board: "OpenESC-30x30", xMm: 55.422, yMm: 48.6, side: "top", wMm: 3.6, hMm: 2.2, rotDeg: 0, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", net: "/ESC3/MotorA", channel: 3, phase: "A"},
  {ref: "U3.15", part: "Motor 3 A", role: "Channel 3 motor wire pad, phase A", group: "motor-pad", board: "OpenESC-30x30", xMm: 55.422, yMm: 48.6, side: "top", wMm: 3.6, hMm: 2.2, rotDeg: 0, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", net: "/ESC3/MotorA", channel: 3, phase: "A"},
  {ref: "U3.16", part: "Motor 3 B", role: "Channel 3 motor wire pad, phase B", group: "motor-pad", board: "OpenESC-30x30", xMm: 55.422, yMm: 53.9, side: "top", wMm: 3.6, hMm: 2.2, rotDeg: 0, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", net: "/ESC3/MotorB", channel: 3, phase: "B"},
  {ref: "U3.16", part: "Motor 3 B", role: "Channel 3 motor wire pad, phase B", group: "motor-pad", board: "OpenESC-30x30", xMm: 55.422, yMm: 53.9, side: "top", wMm: 3.6, hMm: 2.2, rotDeg: 0, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", net: "/ESC3/MotorB", channel: 3, phase: "B"},
  {ref: "U3.17", part: "Motor 3 C", role: "Channel 3 motor wire pad, phase C", group: "motor-pad", board: "OpenESC-30x30", xMm: 55.422, yMm: 59.2, side: "top", wMm: 3.6, hMm: 2.2, rotDeg: 0, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", net: "/ESC3/MotorC", channel: 3, phase: "C"},
  {ref: "U3.17", part: "Motor 3 C", role: "Channel 3 motor wire pad, phase C", group: "motor-pad", board: "OpenESC-30x30", xMm: 55.422, yMm: 59.2, side: "top", wMm: 3.6, hMm: 2.2, rotDeg: 0, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", net: "/ESC3/MotorC", channel: 3, phase: "C"},
  {ref: "U3.18", part: "Motor 2 C", role: "Channel 2 motor wire pad, phase C", group: "motor-pad", board: "OpenESC-30x30", xMm: 95.843, yMm: 32.7, side: "top", wMm: 3.6, hMm: 2.2, rotDeg: 0, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", net: "/ESC2/MotorC", channel: 2, phase: "C"},
  {ref: "U3.18", part: "Motor 2 C", role: "Channel 2 motor wire pad, phase C", group: "motor-pad", board: "OpenESC-30x30", xMm: 95.843, yMm: 32.7, side: "top", wMm: 3.6, hMm: 2.2, rotDeg: 0, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", net: "/ESC2/MotorC", channel: 2, phase: "C"},
  {ref: "U3.19", part: "Motor 2 B", role: "Channel 2 motor wire pad, phase B", group: "motor-pad", board: "OpenESC-30x30", xMm: 95.843, yMm: 38.0, side: "top", wMm: 3.6, hMm: 2.2, rotDeg: 0, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", net: "/ESC2/MotorB", channel: 2, phase: "B"},
  {ref: "U3.19", part: "Motor 2 B", role: "Channel 2 motor wire pad, phase B", group: "motor-pad", board: "OpenESC-30x30", xMm: 95.843, yMm: 38.0, side: "top", wMm: 3.6, hMm: 2.2, rotDeg: 0, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", net: "/ESC2/MotorB", channel: 2, phase: "B"},
  {ref: "U3.20", part: "Motor 2 A", role: "Channel 2 motor wire pad, phase A", group: "motor-pad", board: "OpenESC-30x30", xMm: 95.843, yMm: 43.3, side: "top", wMm: 3.6, hMm: 2.2, rotDeg: 0, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", net: "/ESC2/MotorA", channel: 2, phase: "A"},
  {ref: "U3.20", part: "Motor 2 A", role: "Channel 2 motor wire pad, phase A", group: "motor-pad", board: "OpenESC-30x30", xMm: 95.843, yMm: 43.3, side: "top", wMm: 3.6, hMm: 2.2, rotDeg: 0, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", net: "/ESC2/MotorA", channel: 2, phase: "A"},
  {ref: "U3.21", part: "Motor 1 C", role: "Channel 1 motor wire pad, phase C", group: "motor-pad", board: "OpenESC-30x30", xMm: 95.843, yMm: 48.6, side: "top", wMm: 3.6, hMm: 2.2, rotDeg: 0, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", net: "/ESC1/MotorC", channel: 1, phase: "C"},
  {ref: "U3.21", part: "Motor 1 C", role: "Channel 1 motor wire pad, phase C", group: "motor-pad", board: "OpenESC-30x30", xMm: 95.843, yMm: 48.6, side: "top", wMm: 3.6, hMm: 2.2, rotDeg: 0, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", net: "/ESC1/MotorC", channel: 1, phase: "C"},
  {ref: "U3.22", part: "Motor 1 B", role: "Channel 1 motor wire pad, phase B", group: "motor-pad", board: "OpenESC-30x30", xMm: 95.843, yMm: 53.9, side: "top", wMm: 3.6, hMm: 2.2, rotDeg: 0, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", net: "/ESC1/MotorB", channel: 1, phase: "B"},
  {ref: "U3.22", part: "Motor 1 B", role: "Channel 1 motor wire pad, phase B", group: "motor-pad", board: "OpenESC-30x30", xMm: 95.843, yMm: 53.9, side: "top", wMm: 3.6, hMm: 2.2, rotDeg: 0, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", net: "/ESC1/MotorB", channel: 1, phase: "B"},
  {ref: "U3.23", part: "Motor 1 A", role: "Channel 1 motor wire pad, phase A", group: "motor-pad", board: "OpenESC-30x30", xMm: 95.843, yMm: 59.2, side: "top", wMm: 3.6, hMm: 2.2, rotDeg: 0, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", net: "/ESC1/MotorA", channel: 1, phase: "A"},
  {ref: "U3.23", part: "Motor 1 A", role: "Channel 1 motor wire pad, phase A", group: "motor-pad", board: "OpenESC-30x30", xMm: 95.843, yMm: 59.2, side: "top", wMm: 3.6, hMm: 2.2, rotDeg: 0, source: "OpenESC-30x30/hardware/4in1.kicad_pcb", net: "/ESC1/MotorA", channel: 1, phase: "A"},
  {ref: "J1", part: "SM08B-SRSS-TB", role: "FC connector, JST SH 8-pin: +BATT, GND, current, M1-M4 (pin 4 not connected)", group: "fc-link", board: "OpenESC-30x30", xMm: 75.57, yMm: 27.95, side: "bottom", wMm: 10.8, hMm: 5.55, rotDeg: 0, source: "OpenESC-30x30/hardware/4in1.kicad_pcb"},
  {ref: "U13", part: "LMR54406DBVR", role: "Buck regulator: battery to +10 V for the gate drivers", group: "power", board: "OpenESC-30x30", xMm: 79.16, yMm: 55.987, side: "bottom", wMm: 1.6, hMm: 2.9, rotDeg: 90, source: "OpenESC-30x30/hardware/4in1.kicad_pcb"},
  {ref: "U12", part: "INA186A3IDCKR", role: "Current-sense amplifier (CURR to the FC)", group: "sense", board: "OpenESC-30x30", xMm: 71.33, yMm: 57.12, side: "bottom", wMm: 2.55, hMm: 1.7, rotDeg: 180, source: "OpenESC-30x30/hardware/4in1.kicad_pcb"},
]);

const OPENESC_20X20: Chip[] = chipsOf([
  {ref: "U10", part: "AT32F421G8U7", role: "Channel 4 MCU: runs AM32, decodes DShot on M4, times commutation from back-EMF", group: "mcu", board: "OpenESC-20x20", xMm: 70.05, yMm: 45.925, side: "bottom", wMm: 4.0, hMm: 4.0, rotDeg: 180, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", channel: 4, dshotNet: "/M4", dshotPin: "PB4 (pad 25) via R59"},
  {ref: "U2", part: "AT32F421G8U7", role: "Channel 1 MCU: runs AM32, decodes DShot on M1, times commutation from back-EMF", group: "mcu", board: "OpenESC-20x20", xMm: 82.0, yMm: 50.436, side: "bottom", wMm: 4.0, hMm: 4.0, rotDeg: 0, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", channel: 1, dshotNet: "/M1", dshotPin: "PB4 (pad 25) via R20"},
  {ref: "U8", part: "AT32F421G8U7", role: "Channel 3 MCU: runs AM32, decodes DShot on M3, times commutation from back-EMF", group: "mcu", board: "OpenESC-20x20", xMm: 70.056, yMm: 54.044, side: "bottom", wMm: 4.0, hMm: 4.0, rotDeg: 180, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", channel: 3, dshotNet: "/M3", dshotPin: "PB4 (pad 25) via R41"},
  {ref: "U6", part: "AT32F421G8U7", role: "Channel 2 MCU: runs AM32, decodes DShot on M2, times commutation from back-EMF", group: "mcu", board: "OpenESC-20x20", xMm: 82.0, yMm: 42.349, side: "bottom", wMm: 4.0, hMm: 4.0, rotDeg: 0, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", channel: 2, dshotNet: "/M2", dshotPin: "PB4 (pad 25) via R5"},
  {ref: "U9", part: "NSG2065Q", role: "Channel 3 gate driver: three half-bridges, takes AH/BH/CH and AL/BL/CL from the MCU, drives 6 FET gates", group: "gate-driver", board: "OpenESC-20x20", xMm: 64.68, yMm: 52.419, side: "bottom", wMm: 4.0, hMm: 4.0, rotDeg: 90, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", channel: 3},
  {ref: "U3", part: "NSG2065Q", role: "Channel 1 gate driver: three half-bridges, takes AH/BH/CH and AL/BL/CL from the MCU, drives 6 FET gates", group: "gate-driver", board: "OpenESC-20x20", xMm: 87.375, yMm: 52.061, side: "bottom", wMm: 4.0, hMm: 4.0, rotDeg: -90, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", channel: 1},
  {ref: "U11", part: "NSG2065Q", role: "Channel 4 gate driver: three half-bridges, takes AH/BH/CH and AL/BL/CL from the MCU, drives 6 FET gates", group: "gate-driver", board: "OpenESC-20x20", xMm: 64.675, yMm: 44.3, side: "bottom", wMm: 4.0, hMm: 4.0, rotDeg: 90, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", channel: 4},
  {ref: "U7", part: "NSG2065Q", role: "Channel 2 gate driver: three half-bridges, takes AH/BH/CH and AL/BL/CL from the MCU, drives 6 FET gates", group: "gate-driver", board: "OpenESC-20x20", xMm: 87.375, yMm: 43.975, side: "bottom", wMm: 4.0, hMm: 4.0, rotDeg: -90, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", channel: 2},
  {ref: "Q20", part: "DOY180N03T", role: "Channel 4 phase A low-side MOSFET", group: "fet", board: "OpenESC-20x20", xMm: 73.636, yMm: 36.275, side: "top", wMm: 3.3, hMm: 3.3, rotDeg: 180, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", channel: 4, phase: "A", highSide: false, gateNet: "/ESC4/GLA", gateResistor: "R56", drainNet: "/ESC4/MotorA", sourceNet: "GND"},
  {ref: "Q18", part: "DOY180N03T", role: "Channel 3 phase C low-side MOSFET", group: "fet", board: "OpenESC-20x20", xMm: 64.256, yMm: 54.219, side: "top", wMm: 3.3, hMm: 3.3, rotDeg: 90, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", channel: 3, phase: "C", highSide: false, gateNet: "/ESC3/GLC", gateResistor: "R45", drainNet: "/ESC3/MotorC", sourceNet: "GND"},
  {ref: "Q3", part: "DOY180N03T", role: "Channel 1 phase B high-side MOSFET", group: "fet", board: "OpenESC-20x20", xMm: 83.915, yMm: 53.735, side: "top", wMm: 3.3, hMm: 3.3, rotDeg: 180, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", channel: 1, phase: "B", highSide: true, gateNet: "/ESC1/GHB", gateResistor: "R21", drainNet: "+BATT", sourceNet: "/ESC1/MotorB"},
  {ref: "Q16", part: "DOY180N03T", role: "Channel 3 phase B low-side MOSFET", group: "fet", board: "OpenESC-20x20", xMm: 64.256, yMm: 50.169, side: "top", wMm: 3.3, hMm: 3.3, rotDeg: 90, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", channel: 3, phase: "B", highSide: false, gateNet: "/ESC3/GLB", gateResistor: "R43", drainNet: "/ESC3/MotorB", sourceNet: "GND"},
  {ref: "Q22", part: "DOY180N03T", role: "Channel 4 phase B low-side MOSFET", group: "fet", board: "OpenESC-20x20", xMm: 64.25, yMm: 42.05, side: "top", wMm: 3.3, hMm: 3.3, rotDeg: -90, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", channel: 4, phase: "B", highSide: false, gateNet: "/ESC4/GLB", gateResistor: "R61", drainNet: "/ESC4/MotorB", sourceNet: "GND"},
  {ref: "Q6", part: "DOY180N03T", role: "Channel 1 phase C low-side MOSFET", group: "fet", board: "OpenESC-20x20", xMm: 87.76, yMm: 50.227, side: "top", wMm: 3.3, hMm: 3.3, rotDeg: 90, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", channel: 1, phase: "C", highSide: false, gateNet: "/ESC1/GLC", gateResistor: "R24", drainNet: "/ESC1/MotorC", sourceNet: "GND"},
  {ref: "Q19", part: "DOY180N03T", role: "Channel 4 phase A high-side MOSFET", group: "fet", board: "OpenESC-20x20", xMm: 69.8, yMm: 38.95, side: "top", wMm: 3.3, hMm: 3.3, rotDeg: -90, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", channel: 4, phase: "A", highSide: true, gateNet: "/ESC4/GHA", gateResistor: "R55", drainNet: "+BATT", sourceNet: "/ESC4/MotorA"},
  {ref: "Q17", part: "DOY180N03T", role: "Channel 3 phase C high-side MOSFET", group: "fet", board: "OpenESC-20x20", xMm: 68.155, yMm: 53.76, side: "top", wMm: 3.3, hMm: 3.3, rotDeg: 0, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", channel: 3, phase: "C", highSide: true, gateNet: "/ESC3/GHC", gateResistor: "R44", drainNet: "+BATT", sourceNet: "/ESC3/MotorC"},
  {ref: "Q2", part: "DOY180N03T", role: "Channel 1 phase A low-side MOSFET", group: "fet", board: "OpenESC-20x20", xMm: 81.514, yMm: 60.462, side: "top", wMm: 3.3, hMm: 3.3, rotDeg: 0, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", channel: 1, phase: "A", highSide: false, gateNet: "/ESC1/GLA", gateResistor: "R17", drainNet: "/ESC1/MotorA", sourceNet: "GND"},
  {ref: "Q13", part: "DOY180N03T", role: "Channel 3 phase A high-side MOSFET", group: "fet", board: "OpenESC-20x20", xMm: 72.15, yMm: 56.583, side: "top", wMm: 3.3, hMm: 3.3, rotDeg: 90, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", channel: 3, phase: "A", highSide: true, gateNet: "/ESC3/GHA", gateResistor: "R37", drainNet: "+BATT", sourceNet: "/ESC3/MotorA"},
  {ref: "Q15", part: "DOY180N03T", role: "Channel 3 phase B high-side MOSFET", group: "fet", board: "OpenESC-20x20", xMm: 68.154, yMm: 50.075, side: "top", wMm: 3.3, hMm: 3.3, rotDeg: 0, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", channel: 3, phase: "B", highSide: true, gateNet: "/ESC3/GHB", gateResistor: "R42", drainNet: "+BATT", sourceNet: "/ESC3/MotorB"},
  {ref: "Q24", part: "DOY180N03T", role: "Channel 4 phase C low-side MOSFET", group: "fet", board: "OpenESC-20x20", xMm: 64.25, yMm: 46.1, side: "top", wMm: 3.3, hMm: 3.3, rotDeg: -90, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", channel: 4, phase: "C", highSide: false, gateNet: "/ESC4/GLC", gateResistor: "R63", drainNet: "/ESC4/MotorC", sourceNet: "GND"},
  {ref: "Q4", part: "DOY180N03T", role: "Channel 1 phase B low-side MOSFET", group: "fet", board: "OpenESC-20x20", xMm: 87.76, yMm: 54.277, side: "top", wMm: 3.3, hMm: 3.3, rotDeg: 90, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", channel: 1, phase: "B", highSide: false, gateNet: "/ESC1/GLB", gateResistor: "R22", drainNet: "/ESC1/MotorB", sourceNet: "GND"},
  {ref: "Q1", part: "DOY180N03T", role: "Channel 1 phase A high-side MOSFET", group: "fet", board: "OpenESC-20x20", xMm: 79.995, yMm: 56.615, side: "top", wMm: 3.3, hMm: 3.3, rotDeg: 180, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", channel: 1, phase: "A", highSide: true, gateNet: "/ESC1/GHA", gateResistor: "R16", drainNet: "+BATT", sourceNet: "/ESC1/MotorA"},
  {ref: "Q14", part: "DOY180N03T", role: "Channel 3 phase A low-side MOSFET", group: "fet", board: "OpenESC-20x20", xMm: 70.336, yMm: 60.419, side: "top", wMm: 3.3, hMm: 3.3, rotDeg: 180, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", channel: 3, phase: "A", highSide: false, gateNet: "/ESC3/GLA", gateResistor: "R38", drainNet: "/ESC3/MotorA", sourceNet: "GND"},
  {ref: "Q5", part: "DOY180N03T", role: "Channel 1 phase C high-side MOSFET", group: "fet", board: "OpenESC-20x20", xMm: 83.914, yMm: 50.05, side: "top", wMm: 3.3, hMm: 3.3, rotDeg: 180, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", channel: 1, phase: "C", highSide: true, gateNet: "/ESC1/GHC", gateResistor: "R23", drainNet: "+BATT", sourceNet: "/ESC1/MotorC"},
  {ref: "Q23", part: "DOY180N03T", role: "Channel 4 phase C high-side MOSFET", group: "fet", board: "OpenESC-20x20", xMm: 68.15, yMm: 46.325, side: "top", wMm: 3.3, hMm: 3.3, rotDeg: 0, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", channel: 4, phase: "C", highSide: true, gateNet: "/ESC4/GHC", gateResistor: "R62", drainNet: "+BATT", sourceNet: "/ESC4/MotorC"},
  {ref: "Q10", part: "DOY180N03T", role: "Channel 2 phase B low-side MOSFET", group: "fet", board: "OpenESC-20x20", xMm: 87.76, yMm: 46.19, side: "top", wMm: 3.3, hMm: 3.3, rotDeg: -90, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", channel: 2, phase: "B", highSide: false, gateNet: "/ESC2/GLB", gateResistor: "R7", drainNet: "/ESC2/MotorB", sourceNet: "GND"},
  {ref: "Q12", part: "DOY180N03T", role: "Channel 2 phase C low-side MOSFET", group: "fet", board: "OpenESC-20x20", xMm: 87.76, yMm: 42.14, side: "top", wMm: 3.3, hMm: 3.3, rotDeg: -90, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", channel: 2, phase: "C", highSide: false, gateNet: "/ESC2/GLC", gateResistor: "R9", drainNet: "/ESC2/MotorC", sourceNet: "GND"},
  {ref: "Q11", part: "DOY180N03T", role: "Channel 2 phase C high-side MOSFET", group: "fet", board: "OpenESC-20x20", xMm: 83.895, yMm: 42.685, side: "top", wMm: 3.3, hMm: 3.3, rotDeg: 180, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", channel: 2, phase: "C", highSide: true, gateNet: "/ESC2/GHC", gateResistor: "R8", drainNet: "+BATT", sourceNet: "/ESC2/MotorC"},
  {ref: "Q21", part: "DOY180N03T", role: "Channel 4 phase B high-side MOSFET", group: "fet", board: "OpenESC-20x20", xMm: 68.136, yMm: 42.66, side: "top", wMm: 3.3, hMm: 3.3, rotDeg: 0, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", channel: 4, phase: "B", highSide: true, gateNet: "/ESC4/GHB", gateResistor: "R60", drainNet: "+BATT", sourceNet: "/ESC4/MotorB"},
  {ref: "Q8", part: "DOY180N03T", role: "Channel 2 phase A low-side MOSFET", group: "fet", board: "OpenESC-20x20", xMm: 78.279, yMm: 36.3, side: "top", wMm: 3.3, hMm: 3.3, rotDeg: 0, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", channel: 2, phase: "A", highSide: false, gateNet: "/ESC2/GLA", gateResistor: "R2", drainNet: "/ESC2/MotorA", sourceNet: "GND"},
  {ref: "Q7", part: "DOY180N03T", role: "Channel 2 phase A high-side MOSFET", group: "fet", board: "OpenESC-20x20", xMm: 82.1, yMm: 38.979, side: "top", wMm: 3.3, hMm: 3.3, rotDeg: -90, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", channel: 2, phase: "A", highSide: true, gateNet: "/ESC2/GHA", gateResistor: "R1", drainNet: "+BATT", sourceNet: "/ESC2/MotorA"},
  {ref: "Q9", part: "DOY180N03T", role: "Channel 2 phase B high-side MOSFET", group: "fet", board: "OpenESC-20x20", xMm: 83.909, yMm: 46.35, side: "top", wMm: 3.3, hMm: 3.3, rotDeg: 180, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", channel: 2, phase: "B", highSide: true, gateNet: "/ESC2/GHB", gateResistor: "R6", drainNet: "+BATT", sourceNet: "/ESC2/MotorB"},
  {ref: "U4.12", part: "Motor 4 A", role: "Channel 4 motor wire pad, phase A", group: "motor-pad", board: "OpenESC-20x20", xMm: 60.739, yMm: 40.35, side: "top", wMm: 3.0, hMm: 1.8, rotDeg: 0, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", net: "/ESC4/MotorA", channel: 4, phase: "A"},
  {ref: "U4.12", part: "Motor 4 A", role: "Channel 4 motor wire pad, phase A", group: "motor-pad", board: "OpenESC-20x20", xMm: 60.739, yMm: 40.35, side: "top", wMm: 3.0, hMm: 1.8, rotDeg: 0, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", net: "/ESC4/MotorA", channel: 4, phase: "A"},
  {ref: "U4.13", part: "Motor 4 B", role: "Channel 4 motor wire pad, phase B", group: "motor-pad", board: "OpenESC-20x20", xMm: 60.739, yMm: 42.05, side: "top", wMm: 3.0, hMm: 1.8, rotDeg: 0, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", net: "/ESC4/MotorB", channel: 4, phase: "B"},
  {ref: "U4.13", part: "Motor 4 B", role: "Channel 4 motor wire pad, phase B", group: "motor-pad", board: "OpenESC-20x20", xMm: 60.739, yMm: 42.05, side: "top", wMm: 3.0, hMm: 1.8, rotDeg: 0, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", net: "/ESC4/MotorB", channel: 4, phase: "B"},
  {ref: "U4.14", part: "Motor 4 C", role: "Channel 4 motor wire pad, phase C", group: "motor-pad", board: "OpenESC-20x20", xMm: 60.739, yMm: 47.35, side: "top", wMm: 3.0, hMm: 1.8, rotDeg: 0, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", net: "/ESC4/MotorC", channel: 4, phase: "C"},
  {ref: "U4.14", part: "Motor 4 C", role: "Channel 4 motor wire pad, phase C", group: "motor-pad", board: "OpenESC-20x20", xMm: 60.739, yMm: 47.35, side: "top", wMm: 3.0, hMm: 1.8, rotDeg: 0, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", net: "/ESC4/MotorC", channel: 4, phase: "C"},
  {ref: "U4.15", part: "Motor 3 B", role: "Channel 3 motor wire pad, phase B", group: "motor-pad", board: "OpenESC-20x20", xMm: 60.739, yMm: 49.05, side: "top", wMm: 3.0, hMm: 1.8, rotDeg: 0, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", net: "/ESC3/MotorB", channel: 3, phase: "B"},
  {ref: "U4.15", part: "Motor 3 B", role: "Channel 3 motor wire pad, phase B", group: "motor-pad", board: "OpenESC-20x20", xMm: 60.739, yMm: 49.05, side: "top", wMm: 3.0, hMm: 1.8, rotDeg: 0, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", net: "/ESC3/MotorB", channel: 3, phase: "B"},
  {ref: "U4.16", part: "Motor 3 C", role: "Channel 3 motor wire pad, phase C", group: "motor-pad", board: "OpenESC-20x20", xMm: 60.739, yMm: 54.35, side: "top", wMm: 3.0, hMm: 1.8, rotDeg: 0, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", net: "/ESC3/MotorC", channel: 3, phase: "C"},
  {ref: "U4.16", part: "Motor 3 C", role: "Channel 3 motor wire pad, phase C", group: "motor-pad", board: "OpenESC-20x20", xMm: 60.739, yMm: 54.35, side: "top", wMm: 3.0, hMm: 1.8, rotDeg: 0, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", net: "/ESC3/MotorC", channel: 3, phase: "C"},
  {ref: "U4.17", part: "Motor 3 A", role: "Channel 3 motor wire pad, phase A", group: "motor-pad", board: "OpenESC-20x20", xMm: 60.739, yMm: 57.85, side: "top", wMm: 3.0, hMm: 1.8, rotDeg: 0, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", net: "/ESC3/MotorA", channel: 3, phase: "A"},
  {ref: "U4.17", part: "Motor 3 A", role: "Channel 3 motor wire pad, phase A", group: "motor-pad", board: "OpenESC-20x20", xMm: 60.739, yMm: 57.85, side: "top", wMm: 3.0, hMm: 1.8, rotDeg: 0, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", net: "/ESC3/MotorA", channel: 3, phase: "A"},
  {ref: "U4.18", part: "Motor 2 A", role: "Channel 2 motor wire pad, phase A", group: "motor-pad", board: "OpenESC-20x20", xMm: 91.261, yMm: 38.55, side: "top", wMm: 3.0, hMm: 1.8, rotDeg: 0, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", net: "/ESC2/MotorA", channel: 2, phase: "A"},
  {ref: "U4.18", part: "Motor 2 A", role: "Channel 2 motor wire pad, phase A", group: "motor-pad", board: "OpenESC-20x20", xMm: 91.261, yMm: 38.55, side: "top", wMm: 3.0, hMm: 1.8, rotDeg: 0, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", net: "/ESC2/MotorA", channel: 2, phase: "A"},
  {ref: "U4.19", part: "Motor 2 C", role: "Channel 2 motor wire pad, phase C", group: "motor-pad", board: "OpenESC-20x20", xMm: 91.261, yMm: 42.05, side: "top", wMm: 3.0, hMm: 1.8, rotDeg: 0, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", net: "/ESC2/MotorC", channel: 2, phase: "C"},
  {ref: "U4.19", part: "Motor 2 C", role: "Channel 2 motor wire pad, phase C", group: "motor-pad", board: "OpenESC-20x20", xMm: 91.261, yMm: 42.05, side: "top", wMm: 3.0, hMm: 1.8, rotDeg: 0, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", net: "/ESC2/MotorC", channel: 2, phase: "C"},
  {ref: "U4.20", part: "Motor 2 B", role: "Channel 2 motor wire pad, phase B", group: "motor-pad", board: "OpenESC-20x20", xMm: 91.261, yMm: 45.55, side: "top", wMm: 3.0, hMm: 1.8, rotDeg: 0, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", net: "/ESC2/MotorB", channel: 2, phase: "B"},
  {ref: "U4.20", part: "Motor 2 B", role: "Channel 2 motor wire pad, phase B", group: "motor-pad", board: "OpenESC-20x20", xMm: 91.261, yMm: 45.55, side: "top", wMm: 3.0, hMm: 1.8, rotDeg: 0, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", net: "/ESC2/MotorB", channel: 2, phase: "B"},
  {ref: "U4.21", part: "Motor 1 C", role: "Channel 1 motor wire pad, phase C", group: "motor-pad", board: "OpenESC-20x20", xMm: 91.261, yMm: 49.05, side: "top", wMm: 3.0, hMm: 1.8, rotDeg: 0, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", net: "/ESC1/MotorC", channel: 1, phase: "C"},
  {ref: "U4.21", part: "Motor 1 C", role: "Channel 1 motor wire pad, phase C", group: "motor-pad", board: "OpenESC-20x20", xMm: 91.261, yMm: 49.05, side: "top", wMm: 3.0, hMm: 1.8, rotDeg: 0, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", net: "/ESC1/MotorC", channel: 1, phase: "C"},
  {ref: "U4.22", part: "Motor 1 B", role: "Channel 1 motor wire pad, phase B", group: "motor-pad", board: "OpenESC-20x20", xMm: 91.261, yMm: 52.55, side: "top", wMm: 3.0, hMm: 1.8, rotDeg: 0, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", net: "/ESC1/MotorB", channel: 1, phase: "B"},
  {ref: "U4.22", part: "Motor 1 B", role: "Channel 1 motor wire pad, phase B", group: "motor-pad", board: "OpenESC-20x20", xMm: 91.261, yMm: 52.55, side: "top", wMm: 3.0, hMm: 1.8, rotDeg: 0, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", net: "/ESC1/MotorB", channel: 1, phase: "B"},
  {ref: "U4.23", part: "Motor 1 A", role: "Channel 1 motor wire pad, phase A", group: "motor-pad", board: "OpenESC-20x20", xMm: 91.261, yMm: 56.05, side: "top", wMm: 3.0, hMm: 1.8, rotDeg: 0, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", net: "/ESC1/MotorA", channel: 1, phase: "A"},
  {ref: "U4.23", part: "Motor 1 A", role: "Channel 1 motor wire pad, phase A", group: "motor-pad", board: "OpenESC-20x20", xMm: 91.261, yMm: 56.05, side: "top", wMm: 3.0, hMm: 1.8, rotDeg: 0, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb", net: "/ESC1/MotorA", channel: 1, phase: "A"},
  {ref: "J1", part: "SM08B-SRSS-TB", role: "FC connector, JST SH 8-pin: +BATT, GND, current, M1-M4 (pin 4 not connected)", group: "fc-link", board: "OpenESC-20x20", xMm: 76, yMm: 32.6, side: "bottom", wMm: 10.8, hMm: 5.55, rotDeg: 0, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb"},
  {ref: "U13", part: "LMR54406DBVR", role: "Buck regulator: battery to +10 V for the gate drivers", group: "power", board: "OpenESC-20x20", xMm: 76.04, yMm: 53.09, side: "bottom", wMm: 2.9, hMm: 1.6, rotDeg: 0, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb"},
  {ref: "U12", part: "INA186A3IDCKR", role: "Current-sense amplifier (CURR to the FC)", group: "sense", board: "OpenESC-20x20", xMm: 76.35, yMm: 57.39, side: "bottom", wMm: 2.55, hMm: 1.7, rotDeg: 180, source: "OpenESC-20x20/hardware/4in1-mini.kicad_pcb"},
]);

/** The chips that matter, per build, per board in the signal path. */
export const CHIPS: Record<BuildId, Record<BoardRole, Chip[]>> = {
  od5: {fc: OPENFC_LITE, rx: OPENRX_MONO, esc: OPENESC_30X30},
  od3: {fc: OPENFC_LITE_MINI, rx: OPENRX_LITE_UFL, esc: OPENESC_20X20},
};

/** Board mm to assembly metres (GLB frame, Z up) at the board's unexploded position. */
export function chipToAssembly(p: BoardPlacement, xMm: number, yMm: number, side: Side): [number, number, number] {
  const dx = xMm - p.kicadCentreMm[0];
  const dy = yMm - p.kicadCentreMm[1];
  return [
    (p.glbCentreMm[0] + p.m[0][0] * dx + p.m[0][1] * dy) / 1000,
    (p.glbCentreMm[1] + p.m[1][0] * dx + p.m[1][1] * dy) / 1000,
    (side === 'top' ? p.topZMm : p.bottomZMm) / 1000,
  ];
}

/** Chip body extent in assembly metres along X and Y (the transform may swap board axes). */
export function chipSizeAssembly(p: BoardPlacement, c: Chip): [number, number] {
  return p.m[0][0] !== 0 ? [c.wMm / 1000, c.hMm / 1000] : [c.hMm / 1000, c.wMm / 1000];
}

export const chipsBy = (build: BuildId, role: BoardRole, pred: (c: Chip) => boolean) => CHIPS[build][role].filter(pred);
export const chip = (build: BuildId, role: BoardRole, ref: string) => CHIPS[build][role].find((c) => c.ref === ref);
