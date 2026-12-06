/*
 * One wheel gesture, one stop. A gesture is told apart by the shape of its
 * deltas, not by wall-clock gaps alone (a main-thread stall delays the
 * dispatch of queued events, which would read as a pause):
 *
 * - times are the events' own timestamps (when the input happened, not when
 *   the page got to handle it);
 * - a gesture starts after a quiet spell between two events, or when |dy|
 *   rises clearly above the decaying tail it follows (a fresh flick out of
 *   trackpad inertia);
 * - a step locks input for its duration plus a tail; inside the lock nothing
 *   steps or queues, and after it only a fresh gesture can step again, so a
 *   burst of inertia moves exactly one stop.
 */

export class WheelGestures {
  private lastT = -Infinity;
  private lastAbs = 0;
  /** Smallest |dy| of the tail since the gesture began. */
  private tailMin = Infinity;
  private lockUntil = -Infinity;
  /** A fresh gesture began and has not stepped yet. */
  private armed = true;

  /** Input lock after a step: the scroll's duration plus a tail (ms). */
  private lockMs: number;
  /** Spell without events that ends a gesture (ms, event time). */
  private quietMs: number;

  constructor(lockMs = 900, quietMs = 260) {
    this.lockMs = lockMs;
    this.quietMs = quietMs;
  }

  /** Feeds one wheel event; true when it starts a step. */
  feed(dy: number, t: number): boolean {
    const abs = Math.abs(dy);
    const quiet = t - this.lastT > this.quietMs;
    const rising = !quiet && abs >= 8 && abs > this.lastAbs * 1.8 && abs > this.tailMin * 2.5;
    this.lastT = t;
    this.lastAbs = abs;
    this.tailMin = quiet || rising ? abs : Math.min(this.tailMin, abs);
    if (t < this.lockUntil) return false;
    if (quiet || rising) this.armed = true;
    if (!this.armed || abs < 1) return false;
    this.armed = false;
    this.lockUntil = t + this.lockMs;
    return true;
  }

  /** Locks input (a step started another way: rail, keyboard). */
  lock(t: number) {
    this.armed = false;
    this.lockUntil = t + this.lockMs;
  }
}
