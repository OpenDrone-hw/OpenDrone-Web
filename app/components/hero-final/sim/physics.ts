import * as THREE from 'three';
import {bfRate, motorCommand, type SimTuning} from './config';

/*
 * The quad as a rigid body, stepped at a fixed rate. Body axes are three's:
 * x right, y up (the thrust axis), z back (the nose looks down -z).
 *
 * Rate loop: the body rates follow the setpoint with a first-order lag, which
 * stands in for the PID loop plus motor response. Air mode: control authority
 * does not depend on throttle. Angle and horizon add a level loop in front.
 * Nothing in step() allocates.
 */

export type Mode = 'ANGLE' | 'HORIZON' | 'ACRO';
export const MODES: Mode[] = ['ANGLE', 'HORIZON', 'ACRO'];

/** Sticks: roll, pitch (push forward = +1), yaw (right = +1) in -1..1, throttle 0..1. */
export type Sticks = {roll: number; pitch: number; yaw: number; throttle: number};

/** An axis-aligned box: [x0, y0, z0, x1, y1, z1]. */
export type Box = [number, number, number, number, number, number];

export type Contact = 'none' | 'touch' | 'crash';

const G = 9.81;
const DEG = Math.PI / 180;
/** Angle mode level loop gain (1/s) and its rate cap. */
const LEVEL_P = 9;
const LEVEL_MAX = 420 * DEG;
/** Impact speed into a surface that ends the flight, m/s. */
const CRASH_SPEED = 4.2;

export class Quad {
  pos = new THREE.Vector3();
  vel = new THREE.Vector3();
  q = new THREE.Quaternion();
  /** Body rates, rad/s. */
  w = new THREE.Vector3();
  /** Spun-up motor command, 0..1. */
  motor = 0;
  armed = false;
  onGround = true;
  /** Seconds spent upside down on a surface. */
  turtle = 0;
  /** Thrust as a share of weight, for the OSD and the sound of things. */
  thrustG = 0;
  private washT = 0;

  /** Collision half extents: [r, groundClear, r]. */
  private ext = new THREE.Vector3();
  private up = new THREE.Vector3();
  private fwd = new THREE.Vector3();
  private right = new THREE.Vector3();
  private v1 = new THREE.Vector3();
  private v2 = new THREE.Vector3();
  private set = new THREE.Vector3();
  private qi = new THREE.Quaternion();
  private dq = new THREE.Quaternion();
  private aRate = 0;
  private aMotor = 0;
  private h = 0;

  constructor(
    public t: SimTuning,
    /** Height of the body centre above the ground when resting. */
    public groundClear: number,
  ) {
    this.ext.set(t.radius, groundClear, t.radius);
  }

  setStep(h: number) {
    this.h = h;
    this.aRate = 1 - Math.exp(-h / this.t.rateTau);
    this.aMotor = 1 - Math.exp(-h / this.t.motorTau);
  }

  reset(x: number, z: number, yaw: number, groundY = 0) {
    this.pos.set(x, groundY + this.groundClear, z);
    this.vel.set(0, 0, 0);
    this.w.set(0, 0, 0);
    this.q.setFromAxisAngle(this.v1.set(0, 1, 0), yaw);
    this.motor = 0;
    this.onGround = true;
    this.turtle = 0;
  }

  /** One fixed step. Returns what the body hit. */
  step(s: Sticks, mode: Mode, boxes: readonly Box[]): Contact {
    const {t, h, q} = this;
    const up = this.up.set(0, 1, 0).applyQuaternion(q);

    // Rate setpoint, body frame. Roll right = -z, nose down = -x, yaw right = -y.
    const set = this.set;
    const rollAcro = bfRate(s.roll, t.rates[0]) * DEG;
    const pitchAcro = bfRate(s.pitch, t.rates[1]) * DEG;
    const yawRate = bfRate(s.yaw, t.rates[2]) * DEG;
    set.set(-pitchAcro, -yawRate, -rollAcro);
    if (mode !== 'ACRO') {
      // Desired thrust axis: tilted from vertical toward the heading by the sticks.
      const fwd = this.fwd.set(0, 0, -1).applyQuaternion(q);
      fwd.y = 0;
      if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1).applyQuaternion(q).projectOnPlane(this.v1.set(0, 1, 0));
      if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1);
      fwd.normalize();
      const right = this.right.set(-fwd.z, 0, fwd.x);
      const lim = t.angleLimitDeg * DEG;
      const want = this.v1
        .set(0, 1, 0)
        .addScaledVector(fwd, Math.tan(s.pitch * lim))
        .addScaledVector(right, Math.tan(s.roll * lim))
        .normalize();
      // Rotation that takes the thrust axis to where it should be, in body space.
      const err = this.v2.crossVectors(up, want);
      const sinA = err.length();
      const cosA = up.dot(want);
      const ang = Math.atan2(sinA, cosA);
      if (sinA > 1e-6) err.multiplyScalar(ang / sinA);
      else if (cosA < 0) err.set(1, 0, 0).applyQuaternion(q).multiplyScalar(Math.PI);
      err.applyQuaternion(this.qi.copy(q).invert());
      const lx = THREE.MathUtils.clamp(err.x * LEVEL_P, -LEVEL_MAX, LEVEL_MAX);
      const lz = THREE.MathUtils.clamp(err.z * LEVEL_P, -LEVEL_MAX, LEVEL_MAX);
      if (mode === 'ANGLE') {
        set.x = lx;
        set.z = lz;
      } else {
        // Horizon: levelling fades out as the stick goes to the end.
        const k = 1 - Math.min(1, Math.max(Math.abs(s.roll), Math.abs(s.pitch)));
        const lvl = k * k;
        set.x = set.x * (1 - lvl) + lx * lvl;
        set.z = set.z * (1 - lvl) + lz * lvl;
      }
    }

    const cmd = this.armed ? motorCommand(t, s.throttle) : 0;
    this.motor += (cmd - this.motor) * this.aMotor;

    if (this.armed) {
      this.w.x += (set.x - this.w.x) * this.aRate;
      this.w.y += (set.y - this.w.y) * this.aRate;
      this.w.z += (set.z - this.w.z) * this.aRate;
    } else {
      this.w.multiplyScalar(1 - Math.min(1, 20 * h));
    }

    // Prop wash: dropping into its own downwash the quad shakes a little.
    const sink = -this.vel.dot(up);
    if (this.armed && sink > 2.5 && this.motor > 0.12) {
      this.washT += h;
      const k = Math.min(1, (sink - 2.5) / 6) * this.motor * this.t.propWash;
      this.w.x += Math.sin(this.washT * 61.3) * Math.sin(this.washT * 17.1) * k * h * 22;
      this.w.z += Math.sin(this.washT * 47.9 + 1.3) * Math.sin(this.washT * 13.7) * k * h * 22;
    }

    // Attitude: q = q * exp(w h / 2).
    const wl = this.w.length();
    if (wl > 1e-9) {
      this.dq.setFromAxisAngle(this.v1.copy(this.w).divideScalar(wl), wl * h);
      q.multiply(this.dq).normalize();
    }

    // Thrust along the body's up, fading as air comes through the props faster.
    up.set(0, 1, 0).applyQuaternion(q);
    const axial = Math.max(0, this.vel.dot(up));
    const inflow = Math.max(0, 1 - axial / t.propPitchSpeed);
    const thrust = t.thrustToWeight * G * Math.pow(this.motor, t.thrustCurve) * inflow;
    this.thrustG = thrust / G;

    // Drag in body space, linear plus quadratic per axis.
    const qi = this.qi.copy(q).invert();
    const vb = this.v1.copy(this.vel).applyQuaternion(qi);
    const ax = -(t.dragLin[0] * vb.x + t.dragQuad[0] * vb.x * Math.abs(vb.x));
    const ay = -(t.dragLin[1] * vb.y + t.dragQuad[1] * vb.y * Math.abs(vb.y));
    const az = -(t.dragLin[2] * vb.z + t.dragQuad[2] * vb.z * Math.abs(vb.z));
    const drag = this.v2.set(ax, ay, az).applyQuaternion(q);

    this.vel.x += (up.x * thrust + drag.x) * h;
    this.vel.y += (up.y * thrust + drag.y - G) * h;
    this.vel.z += (up.z * thrust + drag.z) * h;
    this.pos.addScaledVector(this.vel, h);

    return this.collide(boxes);
  }

  /** Point against the world's boxes grown by the body's extents, and the ground. */
  private collide(boxes: readonly Box[]): Contact {
    const p = this.pos;
    const e = this.ext;
    let result: Contact = 'none';
    this.onGround = false;
    // Ground plane.
    if (p.y < e.y) {
      result = this.resolve(0, 1, 0, e.y - p.y);
      this.onGround = true;
    }
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      const x0 = b[0] - e.x;
      const x1 = b[3] + e.x;
      if (p.x <= x0 || p.x >= x1) continue;
      const z0 = b[2] - e.z;
      const z1 = b[5] + e.z;
      if (p.z <= z0 || p.z >= z1) continue;
      const y0 = b[1] - e.y;
      const y1 = b[4] + e.y;
      if (p.y <= y0 || p.y >= y1) continue;
      // Push out along the shallowest face.
      let d = p.x - x0;
      let nx = -1;
      let ny = 0;
      let nz = 0;
      if (x1 - p.x < d) {
        d = x1 - p.x;
        nx = 1;
      }
      if (p.y - y0 < d) {
        d = p.y - y0;
        nx = 0;
        ny = -1;
      }
      if (y1 - p.y < d) {
        d = y1 - p.y;
        nx = 0;
        ny = 1;
      }
      if (p.z - z0 < d) {
        d = p.z - z0;
        nx = 0;
        ny = 0;
        nz = -1;
      }
      if (z1 - p.z < d) {
        d = z1 - p.z;
        nx = 0;
        ny = 0;
        nz = 1;
      }
      const r = this.resolve(nx, ny, nz, d);
      if (ny === 1) this.onGround = true;
      if (r === 'crash' || result === 'none') result = r;
    }
    if (this.onGround && result !== 'crash') this.settle();
    return result;
  }

  private resolve(nx: number, ny: number, nz: number, depth: number): Contact {
    const v = this.vel;
    this.pos.x += nx * depth;
    this.pos.y += ny * depth;
    this.pos.z += nz * depth;
    const vn = v.x * nx + v.y * ny + v.z * nz;
    if (vn >= 0) return 'touch';
    // A landing on the belly takes more than a hit with the props or the side.
    const upDot = this.up.set(0, 1, 0).applyQuaternion(this.q).dot(this.v1.set(nx, ny, nz));
    const limit = upDot > 0.8 ? CRASH_SPEED * 1.25 : CRASH_SPEED;
    if (-vn > limit) return 'crash';
    // Kill the inward speed with a little bounce, scrub the rest.
    v.x -= (1.25 * vn) * nx;
    v.y -= (1.25 * vn) * ny;
    v.z -= (1.25 * vn) * nz;
    const f = Math.max(0, 1 - 6 * this.h);
    v.multiplyScalar(f);
    return 'touch';
  }

  /** On a surface: upright and not pushing, it sits; upside down, it is a crash. */
  private settle() {
    const upY = this.up.set(0, 1, 0).applyQuaternion(this.q).y;
    if (upY < 0.2) this.turtle += this.h;
    else this.turtle = 0;
    if (upY > 0.5 && this.thrustG < 1.02) {
      // Drop to level, keep the heading.
      const fwd = this.fwd.set(0, 0, -1).applyQuaternion(this.q);
      const yaw = Math.atan2(-fwd.x, -fwd.z);
      this.dq.setFromAxisAngle(this.v1.set(0, 1, 0), yaw);
      this.q.slerp(this.dq, Math.min(1, 12 * this.h));
      this.w.multiplyScalar(Math.max(0, 1 - 30 * this.h));
      this.vel.x *= Math.max(0, 1 - 10 * this.h);
      this.vel.z *= Math.max(0, 1 - 10 * this.h);
      if (this.vel.y < 0) this.vel.y = 0;
    }
  }

  /** Body heading (radians, 0 = facing -z, + = left). */
  yaw() {
    const f = this.fwd.set(0, 0, -1).applyQuaternion(this.q);
    return Math.atan2(-f.x, -f.z);
  }
}
