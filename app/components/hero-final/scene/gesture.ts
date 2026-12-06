/*
 * One wheel gesture, one stop. A gesture is told apart by the shape of its
 * deltas, not by wall-clock gaps alone (a main-thread stall delays the
 * dispatch of queued events, which would read as a pause):
 *
 * - times are the events' own timestamps (when the input happened, not when
 *   the page got to handle it);
 * - a gesture starts after a quiet spell between two events (unless what
 *   follows is still the decaying tail), or when |dy| rises clearly above the
 *   tail it follows (a fresh flick out of trackpad inertia);
 * - a step locks input for its duration plus a tail; inside the lock nothing
 *   steps or queues, and after it only a fresh gesture can step again, so a
 *   burst of inertia moves exactly one stop.
 */

export class WheelGestures {
  private lastT = -Infinity;
  private lastAbs = 0;
  private lastRate = 0;
  /** Smallest rate of the tail since the gesture began. */
  private tailMinRate = Infinity;
  private lockUntil = -Infinity;
  /** A fresh gesture began and has not stepped yet. */
  private armed = true;

  /** Input lock after a step: the scroll's duration plus a tail (ms). */
  private lockMs: number;
  /** Spell without events that ends a gesture (ms, event time). */
  private quietMs: number;
  /** Spell after which any event starts a gesture (ms). */
  private longQuietMs = 1500;

  constructor(lockMs = 900, quietMs = 260) {
    this.lockMs = lockMs;
    this.quietMs = quietMs;
  }

  private prevIsolated = true;
  private lastDenseT = -Infinity;
  /** The event came in lines or pages (deltaMode 1/2): a mouse wheel, never a trackpad. */
  lineMode = false;

  /** Feeds one wheel event; true when it starts a step. */
  feed(dy: number, t: number): boolean {
    const abs = Math.abs(dy);
    const gap = t - this.lastT;
    // A pause only starts a gesture if what follows is not the same tail still
    // decaying (input delayed by a stall arrives smaller than before it).
    const rate = abs / Math.max(8, Math.min(gap, 1000));
    const quiet = gap > this.longQuietMs || (gap > this.quietMs && abs >= 4 && rate >= this.lastRate * 0.8);
    // Rising is judged on the rate (px per ms), not the delta: after a stall the
    // browser hands over the queued tail as one coalesced event whose delta is
    // the sum of many, but whose rate is still the decaying tail's.
    const rising = !quiet && abs >= 8 && rate > this.lastRate * 1.8 && rate > this.tailMinRate * 2.5;
    // A discrete notch: a full step of delta, alone in time, after another lone
    // event (a wheel notch, never a tail). Each one counts, even inside the lock.
    // A stall inside a burst does not qualify: the event before it was dense.
    const isolated = gap > 100;
    // ...and no dense run (a trackpad tail) in the last 300 ms: a stall, or two,
    // inside an inertia burst never reads as a notch.
    if (gap < 50) this.lastDenseT = t;
    const calm = t - this.lastDenseT > 300;
    const discrete = calm && ((isolated && this.prevIsolated && abs >= 40) || (this.lineMode && isolated));
    this.prevIsolated = isolated;
    this.lastT = t;
    this.lastAbs = abs;
    if (discrete && Number.isFinite(gap)) {
      this.armed = false;
      this.lockUntil = t + this.lockMs;
      return true;
    }
    // An event that ends a stall inside a gesture has no trustworthy rate (its
    // delta is spread over the stall): the tail keeps its last rates, or the
    // next ordinary event would read as a rise.
    if (!(gap > 100 && !quiet)) {
      this.lastRate = rate;
      this.tailMinRate = quiet || rising ? rate : Math.min(this.tailMinRate, rate);
    }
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
