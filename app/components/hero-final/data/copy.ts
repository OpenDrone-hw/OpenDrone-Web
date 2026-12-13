// On-screen copy for the final hero, per build. Datasheet register: what the
// part is and does, real part numbers, numbers only where a source states them
// (see signal.ts for the source of each). Disputed values are left out; the
// conflicts are listed in README.md.

import type {BuildId} from './chips';
import type {StopId} from './signal';

export type StopCopy = {
  id: StopId | 'thrust';
  /** Short label for the stop (progress rail, chip callout). */
  label: string;
  title: string;
  /** One or two short sentences. */
  body: string;
  /** 3-4 spec chips. */
  specs: string[];
};

export type BuildCopy = {
  cover: {title: string; line: string; sub: string};
  stops: StopCopy[];
  buy: {
    kit: string;
    kitComingSoon: string;
    partsNotRtf: string;
    video: string;
    motorOem: string;
  };
};

const PARTS_NOT_RTF = 'Parts, not a ready-to-fly drone. You solder and assemble it yourself.';
const VIDEO = 'Camera and VTX are not sold here: use DJI, Walksnail, HDZero or analog.';
const MOTOR_OEM = 'OpenMotor is an OEM motor with our bell and anodising. It is not an open design.';

export const COPY: Record<BuildId, BuildCopy> = {
  od5: {
    cover: {
      title: 'OpenDrone 5"',
      line: 'A 5-inch freestyle quad built from open-source parts.',
      sub: 'Flight controller, ESC and receiver are CERN-OHL-S hardware. KiCad files are on GitHub.',
    },
    stops: [
      {
        id: 'link',
        label: 'Link',
        title: 'Radio link',
        body: 'Your radio sends the stick position as an ExpressLRS packet. OpenRX Mono receives it on 2.4 GHz or sub-GHz through one U.FL antenna.',
        specs: ['ExpressLRS', '2.4 GHz + 868/915 MHz', 'One U.FL, SKY13373 switch'],
      },
      {
        id: 'rx',
        label: 'RX',
        title: 'OpenRX Mono',
        body: 'The LR1121 receives the packet. The ESP32-C3 reads it over SPI and converts it to CRSF.',
        specs: ['LR1121', 'ESP32-C3', '32 MHz TCXO', '10.0 x 17.3 mm'],
      },
      {
        id: 'rx-fc',
        label: 'CRSF',
        title: 'CRSF over UART',
        body: 'The RX TX pad drives the flight controller PIO UART0 RX. Telemetry goes back on the other wire, and the receiver runs on the FC 5 V.',
        specs: ['CRSF', 'PIO UART0', 'JST SH 4-pin', '5 V'],
      },
      {
        id: 'fc',
        label: 'FC',
        title: 'OpenFC Lite 30x30',
        body: 'The RP2354B runs Betaflight. It reads the BMI270 over SPI, compares the measured rotation with your stick command and computes four motor outputs.',
        specs: ['RP2354B', 'BMI270 on SPI0', 'LP5912-1.8 gyro supply', 'Betaflight 2026.6.3'],
      },
      {
        id: 'fc-esc',
        label: 'DShot',
        title: 'DShot to the ESC',
        body: 'Four DShot lines from the RP2354B PIO go to the ESC over one 8-pin JST SH cable. Each ESC channel sends motor RPM back on the same wire.',
        specs: ['DShot, bidirectional', 'GPIO28-31', 'JST SH 8-pin'],
      },
      {
        id: 'esc',
        label: 'ESC',
        title: 'OpenESC 30x30',
        body: 'Each motor has its own AT32F421 running AM32. It switches six SP40N01GHNK MOSFETs through an NSG2065Q gate driver and times every step from the back-EMF.',
        specs: ['AM32', 'AT32F421G8U7 x4', 'NSG2065Q x4', 'SP40N01GHNK x24, 40 V'],
      },
      {
        id: 'motor',
        label: 'Motor',
        title: 'OpenMotor 2306',
        body: 'Three phase wires per motor from the ESC pads. 2306 stator, 1950 KV, wound for 6S (maker figures). OEM motor, not an open design.',
        specs: ['2306', '1950 KV', '6S', 'OEM'],
      },
      {
        id: 'thrust',
        label: 'Thrust',
        title: 'Thrust',
        body: 'The motors turn 5-inch HQProp props. The gyro sees the result and Betaflight corrects on the next loop.',
        specs: ['HQProp 5x4.3x3 V2S', '4 motors', 'Closed loop'],
      },
    ],
    buy: {
      kit: 'Parts list for the 5" build',
      kitComingSoon: 'Get launch news',
      partsNotRtf: PARTS_NOT_RTF,
      video: VIDEO,
      motorOem: MOTOR_OEM,
    },
  },
  od3: {
    cover: {
      title: 'OpenDrone 3"',
      line: 'A 3-inch freestyle quad built from open-source parts.',
      sub: 'Flight controller, ESC and receiver are CERN-OHL-S hardware. KiCad files are on GitHub.',
    },
    stops: [
      {
        id: 'link',
        label: 'Link',
        title: 'Radio link',
        body: 'Your radio sends the stick position as an ExpressLRS packet. OpenRX Lite UFL receives it on 2.4 GHz through a U.FL antenna.',
        specs: ['ExpressLRS', '2.4 GHz', 'U.FL'],
      },
      {
        id: 'rx',
        label: 'RX',
        title: 'OpenRX Lite UFL',
        body: 'The SX1281 receives the packet. The ESP32-C3 reads it over SPI and converts it to CRSF.',
        specs: ['SX1281', 'ESP32-C3', '52 MHz TCXO', '10.0 x 11.5 mm'],
      },
      {
        id: 'rx-fc',
        label: 'CRSF',
        title: 'CRSF over UART',
        body: 'The RX TX pad drives the flight controller PIO UART0 RX pad. Telemetry goes back on the other wire.',
        specs: ['CRSF', 'PIO UART0', 'Solder pads', '5 V'],
      },
      {
        id: 'fc',
        label: 'FC',
        title: 'OpenFC Lite Mini 20x20',
        body: 'The RP2354A runs Betaflight. It reads the BMI270 over SPI, compares the measured rotation with your stick command and computes four motor outputs.',
        specs: ['RP2354A', 'BMI270 on SPI1', 'LP5912-1.8 gyro supply', 'Betaflight 2026.6.3'],
      },
      {
        id: 'fc-esc',
        label: 'DShot',
        title: 'DShot to the ESC',
        body: 'Four DShot lines go to the ESC over one 8-pin JST SH cable. Each ESC channel sends motor RPM back on the same wire.',
        specs: ['DShot, bidirectional', 'GPIO22-25', 'JST SH 8-pin'],
      },
      {
        id: 'esc',
        label: 'ESC',
        title: 'OpenESC 20x20',
        body: 'Each motor has its own AT32F421 running AM32. It switches six DOY180N03T MOSFETs through an NSG2065Q gate driver and times every step from the back-EMF.',
        specs: ['AM32', 'AT32F421G8U7 x4', 'NSG2065Q x4', 'DOY180N03T x24, 30 V'],
      },
      {
        id: 'motor',
        label: 'Motor',
        title: 'OpenMotor 1604',
        body: 'Three phase wires per motor from the ESC pads. 1604 stator. OEM motor, not an open design.',
        specs: ['1604', 'OEM'],
      },
      {
        id: 'thrust',
        label: 'Thrust',
        title: 'Thrust',
        body: 'The motors turn 3-inch HQProp props. The gyro sees the result and Betaflight corrects on the next loop.',
        specs: ['HQProp T3x3x3', '4 motors', 'Closed loop'],
      },
    ],
    buy: {
      kit: 'Parts list for the 3" build',
      kitComingSoon: 'Get launch news',
      partsNotRtf: PARTS_NOT_RTF,
      video: VIDEO,
      motorOem: MOTOR_OEM,
    },
  },
};

/** Labels for the subtle chip-level animations. */
export const EXPLAINERS = {
  imu: {
    title: 'How the BMI270 measures motion',
    body: 'A MEMS IMU: silicon proof masses hang on springs. Acceleration moves the accelerometer mass; rotation pushes the vibrating gyro mass sideways through the Coriolis force. Comb capacitors turn each displacement into a signal, on 3 gyro axes and 3 accelerometer axes.',
  },
  sixStep: {
    title: 'How AM32 commutates',
    body: 'Six-step commutation: in each step one phase is driven high, one is driven low and the third floats. The MCU watches the floating phase for the back-EMF zero crossing and moves to the next step. Six steps make one electrical revolution.',
  },
  gateDriver: {
    title: 'Gate driver',
    body: 'The NSG2065Q takes logic-level high and low commands for each phase from the MCU and charges the MOSFET gates from the +10 V rail, with a bootstrap supply for each high-side FET.',
  },
} as const;

/**
 * Simulator text. Key bindings are owned by the sim (app/components/hero-final/sim);
 * these strings use the bindings named in its CONCEPT.md (Space arms, Esc exits).
 */
export const SIM_COPY = {
  intro: 'Fly the build in the simulator. Same 3D model; the flight physics are an approximation, not a measurement of these parts.',
  start: 'Fly it',
  loading: 'Loading the simulator',
  controls: [
    {action: 'Arm / disarm', keys: 'Space or gamepad button'},
    {action: 'Flight modes', keys: 'Angle, horizon, acro'},
    {action: 'Exit', keys: 'Esc'},
  ],
  exit: 'Back to the parts',
} as const;
