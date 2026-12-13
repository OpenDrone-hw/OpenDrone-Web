/*
 * Sticks from three sources: keyboard, a gamepad or a USB radio (Gamepad API:
 * EdgeTX and OpenTX radios show up as a joystick in USB HID mode), and touch.
 * The most recently used source drives.
 *
 * Throttle comes two ways. A gamepad or a radio is real Betaflight throttle by
 * default: the stick's travel is 0..100 %, nothing holds height. The keyboard
 * and a touch stick spring back to centre, so for them (and for a gamepad that
 * opts in) centre means hover and the sim assists: `assist` true, `throttle`
 * -1..1. Otherwise `throttle` is 0..1.
 *
 * Nothing allocates per frame except the browser's own getGamepads().
 */

export type AxisMap = {axis: number; invert: boolean};
export type PadMap = {
  throttle: AxisMap;
  yaw: AxisMap;
  pitch: AxisMap;
  roll: AxisMap;
  /** Centre of the throttle stick means hover, with the angle-mode height assist. Off by default. */
  assist: boolean;
  mode: 1 | 2;
};

export type Source = 'keyboard' | 'gamepad' | 'touch';

export type InputState = {
  roll: number;
  pitch: number;
  yaw: number;
  throttle: number;
  assist: boolean;
  source: Source;
};

export type Actions = {
  arm(): void;
  mode(): void;
  view(): void;
  reset(): void;
  exit(): void;
  help(): void;
};

const RADIO = /edgetx|opentx|radiomaster|frsky|taranis|jumper|tx16|tx12|zorro|boxer|betafpv|literadio|flysky|ethos|ixr/i;

export function defaultPadMap(pad: Gamepad, mode: 1 | 2 = 2): PadMap {
  if (pad.mapping === 'standard' && !RADIO.test(pad.id)) {
    // Left stick x yaw, y throttle (mode 2); right stick roll and pitch. Up is -1.
    const leftY = {axis: 1, invert: true};
    const rightY = {axis: 3, invert: true};
    return {
      yaw: {axis: 0, invert: false},
      roll: {axis: 2, invert: false},
      throttle: mode === 2 ? leftY : rightY,
      pitch: mode === 2 ? rightY : leftY,
      assist: false,
      mode,
    };
  }
  // A radio in joystick mode: channels in AETR order on the first four axes.
  return {
    roll: {axis: 0, invert: false},
    pitch: {axis: 1, invert: false},
    throttle: {axis: 2, invert: false},
    yaw: {axis: 3, invert: false},
    assist: false,
    mode,
  };
}

const storeKey = (id: string) => `opendrone-sim-pad2:${id}`;
export const isRadio = (pad: Gamepad) => pad.mapping !== 'standard' || RADIO.test(pad.id);
export function loadPadMap(pad: Gamepad): PadMap {
  try {
    const raw = localStorage.getItem(storeKey(pad.id));
    if (raw) return JSON.parse(raw) as PadMap;
  } catch {
    // Private mode or bad JSON: fall back.
  }
  return defaultPadMap(pad);
}
export function savePadMap(pad: Gamepad, map: PadMap) {
  try {
    localStorage.setItem(storeKey(pad.id), JSON.stringify(map));
  } catch {
    // Not persisted; still used this session.
  }
}

/* Calibration: one prompt per stick. The axis that moves furthest from where
 * it was when the prompt appeared, held for a moment, is that stick, and the
 * direction it moved says whether it is inverted. */
export const CAL_STEPS = [
  {key: 'throttle', prompt: 'Push THROTTLE all the way up and hold'},
  {key: 'yaw', prompt: 'Push YAW all the way right and hold'},
  {key: 'pitch', prompt: 'Push PITCH all the way forward (up) and hold'},
  {key: 'roll', prompt: 'Push ROLL all the way right and hold'},
] as const;

export class Calibration {
  step = 0;
  private base: number[] = [];
  private held = 0;
  private cand = -1;
  private found: Partial<Record<(typeof CAL_STEPS)[number]['key'], AxisMap>> = {};
  /** Shown between prompts: centre the sticks. */
  waitCentre = 0;
  constructor(private pad: Gamepad) {
    this.base = [...pad.axes];
  }
  get done() {
    return this.step >= CAL_STEPS.length;
  }
  get prompt() {
    if (this.done) return 'Done';
    if (this.waitCentre > 0) return 'Let go: sticks back to centre, throttle down';
    return CAL_STEPS[this.step].prompt;
  }
  /** Feed the live pad each frame. Returns the finished map when done. */
  update(pad: Gamepad, dt: number, prev: PadMap): PadMap | null {
    if (this.done) return null;
    if (this.waitCentre > 0) {
      this.waitCentre -= dt;
      if (this.waitCentre <= 0) this.base = [...pad.axes];
      return null;
    }
    const used = new Set(Object.values(this.found).map((a) => a!.axis));
    let best = -1;
    let bestD = 0;
    pad.axes.forEach((v, i) => {
      if (used.has(i)) return;
      const d = Math.abs(v - (this.base[i] ?? 0));
      if (d > bestD) {
        bestD = d;
        best = i;
      }
    });
    if (best >= 0 && bestD > 0.55 && best === this.cand) this.held += dt;
    else {
      this.held = 0;
      this.cand = bestD > 0.55 ? best : -1;
    }
    if (this.held > 0.4 && best >= 0) {
      const key = CAL_STEPS[this.step].key;
      // Up and right should read positive; a stick that went negative is inverted.
      this.found[key] = {axis: best, invert: pad.axes[best] - (this.base[best] ?? 0) < 0};
      this.step++;
      this.held = 0;
      this.cand = -1;
      this.waitCentre = 0.9;
      if (this.done) {
        const f = this.found;
        return {...prev, throttle: f.throttle!, yaw: f.yaw!, pitch: f.pitch!, roll: f.roll!};
      }
    }
    return null;
  }
}

const dead = (v: number, d = 0.05) => (Math.abs(v) < d ? 0 : (v - Math.sign(v) * d) / (1 - d));
const clamp1 = (v: number) => (v < -1 ? -1 : v > 1 ? 1 : v);

/** Key codes that drive, so the page does not scroll on them. */
const DRIVE_KEYS = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space',
  'ShiftLeft', 'ShiftRight', 'KeyM', 'KeyV', 'KeyR', 'KeyH', 'Slash',
]);

export class Input {
  state: InputState = {roll: 0, pitch: 0, yaw: 0, throttle: 0, assist: true, source: 'keyboard'};
  pad: Gamepad | null = null;
  padMap: PadMap | null = null;
  calibration: Calibration | null = null;
  /** The touch sticks' live values, set by the overlay. */
  touch = {active: false, lx: 0, ly: 0, rx: 0, ry: 0};

  private keys = new Set<string>();
  private k = {roll: 0, pitch: 0, yaw: 0, thr: 0};
  private padButtons: boolean[] = [];
  private padIndex = -1;
  private lastPadMove = -1;
  private lastThr = 0;
  private lastKey = 0;
  private lastTouch = -1;
  private now = 0;

  constructor(
    private target: HTMLElement,
    private actions: Actions,
  ) {
    window.addEventListener('keydown', this.onKey, {capture: true});
    window.addEventListener('keyup', this.onKeyUp, {capture: true});
    window.addEventListener('blur', this.clear);
    window.addEventListener('gamepadconnected', this.onPad);
    window.addEventListener('gamepaddisconnected', this.onPadGone);
  }

  dispose() {
    window.removeEventListener('keydown', this.onKey, {capture: true});
    window.removeEventListener('keyup', this.onKeyUp, {capture: true});
    window.removeEventListener('blur', this.clear);
    window.removeEventListener('gamepadconnected', this.onPad);
    window.removeEventListener('gamepaddisconnected', this.onPadGone);
  }

  clear = () => {
    this.keys.clear();
  };

  private onPad = (e: GamepadEvent) => {
    if (this.padIndex >= 0) return;
    this.padIndex = e.gamepad.index;
    this.pad = e.gamepad;
    this.padMap = loadPadMap(e.gamepad);
    this.padButtons = e.gamepad.buttons.map((b) => b.pressed);
  };
  private onPadGone = (e: GamepadEvent) => {
    if (e.gamepad.index !== this.padIndex) return;
    this.padIndex = -1;
    this.pad = null;
    this.padMap = null;
    this.calibration = null;
  };

  private onKey = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    // Only when the sim is on screen and focus is not in a form field.
    if (!this.target.isConnected) return;
    const el = e.target as HTMLElement | null;
    if (el && (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA')) return;
    if (e.code === 'Escape') {
      e.preventDefault();
      if (this.calibration) this.calibration = null;
      else this.actions.exit();
      return;
    }
    if (!DRIVE_KEYS.has(e.code)) return;
    e.preventDefault();
    if (e.repeat) return;
    this.lastKey = this.now;
    this.state.source = 'keyboard';
    switch (e.code) {
      case 'Space':
        this.actions.arm();
        return;
      case 'KeyM':
        this.actions.mode();
        return;
      case 'KeyV':
        this.actions.view();
        return;
      case 'KeyR':
        this.actions.reset();
        return;
      case 'KeyH':
      case 'Slash':
        this.actions.help();
        return;
    }
    this.keys.add(e.code);
  };
  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };

  startCalibration() {
    if (this.pad) this.calibration = new Calibration(this.pad);
  }
  setPadMap(map: PadMap) {
    this.padMap = map;
    if (this.pad) savePadMap(this.pad, map);
  }

  /** Once per frame. */
  update(dt: number, now: number) {
    this.now = now;
    const s = this.state;

    // Keyboard: keys push a target, the stick eases toward it (fast back to centre).
    const has = (a: string, b?: string) => this.keys.has(a) || (b ? this.keys.has(b) : false);
    const full = has('ShiftLeft', 'ShiftRight') ? 1 : 0.7;
    const tRoll = ((has('ArrowRight') ? 1 : 0) - (has('ArrowLeft') ? 1 : 0)) * full;
    const tPitch = ((has('ArrowUp') ? 1 : 0) - (has('ArrowDown') ? 1 : 0)) * full;
    const tYaw = ((has('KeyD') ? 1 : 0) - (has('KeyA') ? 1 : 0)) * 0.75;
    const tThr = (has('KeyW') ? 1 : 0) - (has('KeyS') ? 1 : 0);
    const ease = (cur: number, tgt: number, up: number, down: number) => {
      const rate = Math.abs(tgt) > Math.abs(cur) && Math.sign(tgt) !== -Math.sign(cur) ? up : down;
      return cur + (tgt - cur) * (1 - Math.exp(-dt * rate));
    };
    this.k.roll = ease(this.k.roll, tRoll, 7, 12);
    this.k.pitch = ease(this.k.pitch, tPitch, 7, 12);
    this.k.yaw = ease(this.k.yaw, tYaw, 8, 14);
    this.k.thr = ease(this.k.thr, tThr, 5, 9);

    // Gamepad.
    let padActive = false;
    if (this.padIndex >= 0) {
      const pad = navigator.getGamepads?.()[this.padIndex] ?? null;
      this.pad = pad;
      if (pad && this.padMap) {
        if (this.calibration) {
          const done = this.calibration.update(pad, dt, this.padMap);
          if (done) {
            this.setPadMap(done);
            this.calibration = null;
          }
        } else {
          const m = this.padMap;
          const ax = (a: AxisMap) => clamp1((pad.axes[a.axis] ?? 0) * (a.invert ? -1 : 1));
          const roll = dead(ax(m.roll));
          const pitch = dead(ax(m.pitch));
          const yaw = dead(ax(m.yaw));
          const thrRaw = ax(m.throttle);
          if (Math.abs(roll) + Math.abs(pitch) + Math.abs(yaw) > 0.1 || Math.abs(thrRaw - this.lastThr) > 0.08) {
            this.lastPadMove = now;
            this.lastThr = thrRaw;
          }
          padActive = this.lastPadMove >= 0 && this.lastPadMove >= this.lastKey && this.lastPadMove >= this.lastTouch;
          if (padActive) {
            s.roll = roll;
            s.pitch = pitch;
            s.yaw = yaw;
            s.throttle = m.assist ? dead(thrRaw) : (thrRaw + 1) / 2;
            s.assist = m.assist;
            s.source = 'gamepad';
          }
          // Buttons: a standard pad has A arm, B mode, X reset, Y view; on a
          // radio any switch or button flipped on toggles arm.
          const std = !isRadio(pad);
          for (let i = 0; i < pad.buttons.length; i++) {
            const p = pad.buttons[i].pressed;
            if (p && !this.padButtons[i]) {
              if (!std || i === 0) this.actions.arm();
              else if (i === 1) this.actions.mode();
              else if (i === 2) this.actions.reset();
              else if (i === 3) this.actions.view();
            }
            this.padButtons[i] = p;
          }
        }
      }
    }

    if (this.touch.active) this.lastTouch = now;
    const touchActive = this.lastTouch >= 0 && this.lastTouch >= this.lastKey && this.lastTouch >= this.lastPadMove;
    if (touchActive && !padActive) {
      // Thumbs are imprecise: a deadzone and a little expo on the springy
      // axes, a wider detent at throttle centre (hover, or hold in ANGLE).
      const shape = (v: number) => {
        const d = dead(v, 0.08);
        return d * (0.55 + 0.45 * Math.abs(d));
      };
      s.yaw = shape(this.touch.lx) * 0.8;
      s.throttle = dead(this.touch.ly, 0.15);
      s.roll = shape(this.touch.rx);
      s.pitch = shape(this.touch.ry);
      s.assist = true;
      s.source = 'touch';
    } else if (!padActive) {
      s.roll = this.k.roll;
      s.pitch = this.k.pitch;
      s.yaw = this.k.yaw;
      s.throttle = this.k.thr;
      s.assist = true;
      s.source = 'keyboard';
    }
  }
}
