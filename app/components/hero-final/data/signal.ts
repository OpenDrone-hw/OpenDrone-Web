// Signal-path facts per stop, per build. Every value has a source (path under
// /Users/stan/Incutec/OpenDrone/hardware/ unless it starts with content/ or
// public/, which are paths in this repo). A value the sources do not state is
// left out, not guessed: see README.md "Not established".

import type {BuildId} from './chips';

export type StopId = 'link' | 'rx' | 'rx-fc' | 'fc' | 'fc-esc' | 'esc' | 'motor';

export type Fact = {label: string; value: string; source: string};

export type Stop = {
  id: StopId;
  /** Chip refs (see chips.ts) that do the work at this stop, in signal order. */
  chips: {board: 'rx' | 'fc' | 'esc'; refs: string[]}[];
  facts: Fact[];
};

const RXM = 'OpenRX-Mono/README.md';
const RXM_A = 'OpenRX-Mono/AGENTS.md';
const RXL = 'OpenRX-Lite-UFL/README.md';
const RXL_A = 'OpenRX-Lite-UFL/AGENTS.md';
const FC = 'OpenFC-Lite/README.md';
const FC_A = 'OpenFC-Lite/AGENTS.md';
const FCM = 'OpenFC-Lite-Mini/README.md';
const FCM_A = 'OpenFC-Lite-Mini/AGENTS.md';
const E30 = 'OpenESC-30x30/README.md';
const E30_A = 'OpenESC-30x30/AGENTS.md';
const E20 = 'OpenESC-20x20/README.md';
const E20_A = 'OpenESC-20x20/AGENTS.md';
const MOT = 'OpenMotor/README.md';
const PCB = {
  fc5: 'OpenFC-Lite/hardware/OpenFC.kicad_pcb',
  fc3: 'OpenFC-Lite-Mini/hardware/OpenFC.kicad_pcb',
  rx5: 'OpenRX-Mono/hardware/OpenRX-Mono.kicad_pcb',
  rx3: 'OpenRX-Lite-UFL/hardware/OpenRX-Lite-UFL.kicad_pcb',
  e5: 'OpenESC-30x30/hardware/4in1.kicad_pcb',
  e3: 'OpenESC-20x20/hardware/4in1-mini.kicad_pcb',
};

export const SIGNAL: Record<BuildId, Stop[]> = {
  od5: [
    {
      id: 'link',
      chips: [{board: 'rx', refs: ['J1', 'U5', 'U4', 'T1', 'U3']}],
      facts: [
        {label: 'Air protocol', value: 'ExpressLRS', source: RXM},
        {label: 'Bands', value: '2.4 GHz and sub-GHz (868/915 MHz)', source: RXM},
        {label: 'Antenna', value: 'One U.FL for both bands, through the SKY13373 RF switch', source: RXM_A},
        {label: '2.4 GHz path', value: 'LR1121 RFIO_HF, 2450FM07D0034T filter, RFX2401C PA/LNA, SKY13373', source: RXM_A},
        {label: 'Sub-GHz path', value: 'LR1121 high-power output through the 0900PC16J0042001E IPD', source: RXM_A},
      ],
    },
    {
      id: 'rx',
      chips: [{board: 'rx', refs: ['U3', 'OSC1', 'U1']}],
      facts: [
        {label: 'Radio', value: 'LR1121, one chip for both bands', source: RXM},
        {label: 'Radio clock', value: '32 MHz TCXO (OSC1)', source: RXM_A},
        {label: 'MCU', value: 'ESP32-C3, controls the LR1121 over SPI', source: RXM_A},
        {label: 'Firmware', value: 'ExpressLRS, target Unified_ESP32C3_LR1121_RX, minimum version 3.5.0', source: RXM_A},
        {label: 'Board', value: '10.0 x 17.3 mm, 6-layer, 1.0 mm', source: RXM},
      ],
    },
    {
      id: 'rx-fc',
      chips: [
        {board: 'rx', refs: ['TP2', 'TP1', 'TP3', 'TP4']},
        {board: 'fc', refs: ['CN1', 'J44.1', 'J43.1']},
      ],
      facts: [
        {label: 'Protocol', value: 'CRSF over UART', source: RXM},
        {label: 'RX side', value: 'TX pad (TP2, GPIO21) CRSF out, RX pad (TP1, GPIO20) CRSF in, 5 V and GND pads', source: RXM_A},
        {label: 'FC side', value: '4-pin JST SH CN1 (+5V, GND, PIO UART0 RX/TX on GPIO3/GPIO2), same nets on pads J44/J43', source: FC_A},
        {label: 'FC UART type', value: 'PIO UART (RP2354 PIO state machine)', source: FC_A},
      ],
    },
    {
      id: 'fc',
      chips: [{board: 'fc', refs: ['U2', 'U9', 'U15', 'X1', 'Card1']}],
      facts: [
        {label: 'MCU', value: 'RP2354B, QFN-80', source: FC_A},
        {label: 'Firmware', value: 'Betaflight 2026.6.3, target OPENFC_LITE', source: FC},
        {label: 'IMU', value: 'BMI270 on SPI0 (GPIO18-20), CS GPIO14, interrupt GPIO13', source: FC_A},
        {label: 'IMU supply', value: 'LP5912-1.8 LDO, separate from the 3.3 V logic rail', source: FC_A},
        {label: 'Blackbox', value: 'microSD on SPI1', source: FC_A},
        {label: 'Input', value: '3-8S (9.0-33.6 V)', source: FC},
      ],
    },
    {
      id: 'fc-esc',
      chips: [
        {board: 'fc', refs: ['J35.1', 'J37.1', 'J39.1', 'J41.1', 'P1']},
        {board: 'esc', refs: ['J1']},
      ],
      facts: [
        {label: 'Protocol', value: 'DShot, bidirectional', source: FC},
        {label: 'FC pins', value: 'GPIO28-31, DShot from PIO0', source: FC_A},
        {label: 'Cable', value: 'JST SH 8-pin: +BATT, GND, current, telemetry, M1-M4', source: FC_A},
        {label: 'ESC input', value: 'M1-M4 on J1 pins 5-8, 220 ohm series resistor to AT32F421 PB4', source: PCB.e5},
        {label: 'Telemetry', value: 'Extended DShot on the same wire', source: E30},
        {label: 'Telemetry pin', value: 'J1 pin 4 is not connected on the ESC', source: PCB.e5},
      ],
    },
    {
      id: 'esc',
      chips: [{board: 'esc', refs: ['U2', 'U4', 'Q1', 'Q2', 'Q6', 'Q11', 'Q16', 'Q21']}],
      facts: [
        {label: 'Firmware', value: 'AM32', source: E30},
        {label: 'MCU', value: 'AT32F421G8U7, Cortex-M4, one per motor', source: E30_A},
        {label: 'Gate driver', value: 'NSG2065Q three-phase half-bridge driver, one per motor, +10 V from an LMR54406 buck', source: E30_A},
        {label: 'MOSFETs', value: 'SP40N01GHNK, 40 V, PDFN 5x6, 6 per motor (24 total)', source: E30_A},
        {label: 'Gate resistors', value: '15 ohm per FET', source: PCB.e5},
        {label: 'Commutation', value: 'AM32 6-step, complementary PWM', source: E20_A},
        {label: 'Back-EMF sense', value: 'Dividers on FBA/FBB/FBC and FBCOMMON to the MCU', source: PCB.e5},
        {label: 'Input', value: '2-8S (6.0-33.6 V)', source: E30},
        {label: 'Current sense', value: 'On-board, 330 A', source: E30},
      ],
    },
    {
      id: 'motor',
      chips: [{board: 'esc', refs: ['U3.23', 'U3.22', 'U3.21']}],
      facts: [
        {label: 'Motor', value: 'OpenMotor 2306, 1950 KV, 6S (maker figures)', source: MOT},
        {label: 'Design', value: 'OEM motor with an OpenDrone bell, not an open design', source: MOT},
        {label: 'Wiring', value: 'Three phase wires per motor to the ESC pads', source: PCB.e5},
      ],
    },
  ],
  od3: [
    {
      id: 'link',
      chips: [{board: 'rx', refs: ['J1', 'FL1', 'U3']}],
      facts: [
        {label: 'Air protocol', value: 'ExpressLRS', source: RXL},
        {label: 'Band', value: '2.4 GHz', source: RXL},
        {label: 'Antenna', value: 'U.FL', source: RXL},
        {label: 'RF path', value: 'SX1281 RFIO, 2450FM07D0034T filter, U.FL', source: RXL_A},
      ],
    },
    {
      id: 'rx',
      chips: [{board: 'rx', refs: ['U3', 'OSC1', 'U1']}],
      facts: [
        {label: 'Radio', value: 'SX1281', source: RXL},
        {label: 'Radio clock', value: '52 MHz TCXO (OSC1)', source: RXL_A},
        {label: 'MCU', value: 'ESP32-C3, controls the SX1281 over SPI', source: RXL_A},
        {label: 'Firmware', value: 'ExpressLRS, target Unified_ESP32C3_2400_RX, minimum version 3.5.0', source: RXL_A},
        {label: 'Telemetry power', value: '13 dBm (20 mW)', source: RXL},
        {label: 'Board', value: '10.0 x 11.5 mm, 6-layer, 1.0 mm', source: RXL},
      ],
    },
    {
      id: 'rx-fc',
      chips: [
        {board: 'rx', refs: ['TP2', 'TP1', 'TP3', 'TP4']},
        {board: 'fc', refs: ['J44.1', 'J43.1']},
      ],
      facts: [
        {label: 'Protocol', value: 'CRSF over UART', source: RXL},
        {label: 'RX side', value: 'TX pad (TP2, GPIO21) CRSF out, RX pad (TP1, GPIO20) CRSF in, 5 V and GND pads', source: RXL_A},
        {label: 'FC side', value: 'Solder pads J44 (PIO UART0 RX) and J43 (PIO UART0 TX)', source: PCB.fc3},
      ],
    },
    {
      id: 'fc',
      chips: [{board: 'fc', refs: ['U10', 'U9', 'U12', 'X1', 'Card1']}],
      facts: [
        {label: 'MCU', value: 'RP2354A, QFN-60', source: FCM_A},
        {label: 'Firmware', value: 'Betaflight 2026.6.3, target OPENFC_LITE_MINI', source: 'OpenFC-Lite-Mini/firmware/'},
        {label: 'IMU', value: 'BMI270 on SPI1', source: FCM_A},
        {label: 'IMU supply', value: 'LP5912-1.8 LDO (+1.8V_GYRO)', source: PCB.fc3},
        {label: 'Blackbox', value: 'microSD on SPI0', source: FCM_A},
        {label: 'Input', value: '3-6S (9.0-25.2 V)', source: FCM},
      ],
    },
    {
      id: 'fc-esc',
      chips: [
        {board: 'fc', refs: ['J35.1', 'J37.1', 'J39.1', 'J41.1', 'P1']},
        {board: 'esc', refs: ['J1']},
      ],
      facts: [
        {label: 'Protocol', value: 'DShot, bidirectional', source: FCM},
        {label: 'FC pins', value: 'GPIO22-25 on the 8-pin connector', source: FCM},
        {label: 'ESC input', value: 'M1-M4 on J1 pins 5-8, 220 ohm series resistor to AT32F421 PB4', source: PCB.e3},
        {label: 'Telemetry', value: 'Extended DShot on the same wire', source: E20},
      ],
    },
    {
      id: 'esc',
      chips: [{board: 'esc', refs: ['U2', 'U3', 'Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6']}],
      facts: [
        {label: 'Firmware', value: 'AM32', source: E20},
        {label: 'MCU', value: 'AT32F421G8U7, Cortex-M4, one per motor', source: E20_A},
        {label: 'Gate driver', value: 'NSG2065Q, one per motor, +10 V from an LMR54406 buck', source: E20_A},
        {label: 'MOSFETs', value: 'DOY180N03T, 30 V, PowerDI3333-8, 6 per motor (24 total)', source: E20_A},
        {label: 'Gate resistors', value: '15 ohm per FET', source: E20_A},
        {label: 'Commutation', value: 'AM32 6-step, complementary PWM', source: E20_A},
        {label: 'Back-EMF sense', value: 'Dividers on FBA/FBB/FBC and FBCOMMON to the MCU', source: PCB.e3},
        {label: 'Input', value: '2-6S (6.0-25.2 V)', source: E20},
        {label: 'Current sense', value: 'On-board, 165 A', source: E20},
      ],
    },
    {
      id: 'motor',
      chips: [{board: 'esc', refs: ['U4.23', 'U4.22', 'U4.21']}],
      facts: [
        {label: 'Motor', value: 'OpenMotor 1604 (cell count disputed, see README)', source: MOT},
        {label: 'Design', value: 'OEM motor with an OpenDrone bell, not an open design', source: MOT},
        {label: 'Wiring', value: 'Three phase wires per motor to the ESC pads', source: PCB.e3},
      ],
    },
  ],
};

/**
 * One electrical period of AM32 6-step commutation, for the FET animation.
 * Each step drives one phase high (its high-side FET on), one phase low (its
 * low-side FET on, PWM complementary) and leaves one floating; the MCU watches
 * the floating phase for the back-EMF zero crossing to time the next step.
 * The sequence is the textbook 6-step order; AM32 runs it sensorless.
 */
export const SIX_STEP: {high: 'A' | 'B' | 'C'; low: 'A' | 'B' | 'C'; floating: 'A' | 'B' | 'C'}[] = [
  {high: 'A', low: 'B', floating: 'C'},
  {high: 'A', low: 'C', floating: 'B'},
  {high: 'B', low: 'C', floating: 'A'},
  {high: 'B', low: 'A', floating: 'C'},
  {high: 'C', low: 'A', floating: 'B'},
  {high: 'C', low: 'B', floating: 'A'},
];
