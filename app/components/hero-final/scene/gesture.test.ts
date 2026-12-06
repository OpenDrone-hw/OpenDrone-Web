import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {WheelGestures} from './gesture.ts';

/** A decaying inertia burst; returns how many steps it started and when it ended. */
function burst(g: WheelGestures, t0: number, o: {n?: number; start?: number; tau?: number; dt?: () => number; stallAt?: number; stall?: number} = {}) {
  let t = t0;
  let steps = 0;
  for (let i = 0; i < (o.n ?? 60); i++) {
    if (g.feed(Math.max(1, (o.start ?? 120) * Math.exp(-i / (o.tau ?? 12))), t)) steps++;
    t += o.dt ? o.dt() : 16;
    if (o.stallAt === i) t += o.stall ?? 150;
  }
  return {steps, t};
}

describe('wheel gestures: one gesture, one stop', () => {
  it('a 60-event inertia burst steps once', () => {
    for (let k = 0; k < 10; k++) assert.equal(burst(new WheelGestures(), 0).steps, 1);
  });
  it('a 150 ms main-thread stall mid-burst does not start a second step', () => {
    for (let k = 0; k < 10; k++) assert.equal(burst(new WheelGestures(), 0, {stallAt: 8 + k, stall: 150}).steps, 1);
  });
  it('a 400 ms gap in event time mid-tail does not start a second step', () => {
    for (let k = 0; k < 10; k++) assert.equal(burst(new WheelGestures(), 0, {stallAt: 50 + k, stall: 400}).steps, 1);
  });
  it('trackpad timing (8-16 ms apart, exponential decay) steps once', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let k = 0; k < 10; k++) assert.equal(burst(new WheelGestures(), 0, {n: 120, tau: 20, dt: () => 8 + rnd() * 8}).steps, 1);
  });
  it('a fresh flick after the lock steps again', () => {
    const g = new WheelGestures();
    const a = burst(g, 0);
    assert.equal(burst(g, a.t + 600).steps, 1);
  });
  it('mouse notches: one step per notch after a pause, one per continuous roll', () => {
    const m = new WheelGestures();
    let s = 0;
    for (let i = 0; i < 5; i++) if (m.feed(100, i * 1200)) s++;
    assert.equal(s, 5);
    const r = new WheelGestures();
    s = 0;
    for (let i = 0; i < 8; i++) if (r.feed(100, i * 60)) s++;
    assert.equal(s, 1);
  });
});
