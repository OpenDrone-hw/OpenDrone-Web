# Sim: fly the drone you just saw

The hero ends on the build sitting in the grass at dusk in front of an abandoned
building. Arm it and the camera drops into the FPV view: Betaflight rates, a real
throttle, momentum, gates through the building. It loads while the visitor reads
the hero, so it starts instantly.

## References and what each gives

| Reference | What it does well | What the sim takes |
| --- | --- | --- |
| Liftoff | Rate feel, prop and motor response that lags a little, honest momentum | First-order rate response (about 30 ms), motor spool lag, thrust that fades with airspeed |
| Velocidrone | Fast arm-to-fly, gates that read at a glance, lap timer | One highlighted next gate, lap timer in the OSD, instant reset |
| Uncrashed | Dusk bando look, dense but cheap scenery | The sunset bando from the FPV lab card, built from boxes and shaders |
| FPV.SkyDive (browser) | Proves a browser sim is fun with keyboard | Keyboard and touch throttle assist (centre holds height in ANGLE), angle mode default |
| Betaflight (rates, angle and horizon modes, OSD) | The numbers pilots know | Betaflight rate formula with its defaults, angle limit, OSD layout |

## Flight model (sim tuning, not product specs)

- Rates: Betaflight rate type. `rate = 200 * rcRate * cmd`, expo `cmd * |cmd|^3 * e + cmd * (1 - e)`,
  super `rate / (1 - |cmd| * super)`. Defaults RC 1.00, super 0.70, expo 0: 667 deg/s at full stick.
- Rate loop: body rates follow the setpoint with a first-order lag (the PID plus motors).
  Air mode: full authority at zero throttle.
- Angle mode: stick sets the tilt (limit 55 deg), a P loop levels. Horizon: angle blended out with
  stick deflection. Acro: pure rates.
- Thrust: thrust-to-weight per build times a throttle curve (`t^1.6`), motor spool lag, idle thrust,
  thrust fades with axial airspeed. Drag: linear plus quadratic, larger across the props' plane.
  Gravity. 500 Hz fixed step, render decoupled.
- All numbers live in `config.ts` (`SIM_TUNING`), labelled as tuning. Only the cell counts are facts
  (6S 5", 4S 3", from the build's motor).

## Flow

1. Mount: the model on the grass from the front corner, slightly above (the brand-cover view), OSD shows DISARMED, controls card.
2. Arm (Space, gamepad button, on-screen ARM): props, bells and prop nuts spool up together,
   the camera drops into the FPV mount (cut in reduced motion), control is live.
3. Fly: gates in order (next one is gold), lap timer, crash resets with a short fade.
4. Esc or the close button exits.

## Throttle

Gamepad and USB radio: real Betaflight throttle (stick travel is 0 to 100 %, low to arm). Keyboard and
touch: assisted, centre is hover; in ANGLE the assist holds height (OSD shows `THR .. ASSIST`).

## Sharing with the hero

`mountSim(container, {buildId, onExit, reducedMotion, renderer?, assets?})` and
`preloadSim(buildId, {renderer?, assets?})`: with the hero's renderer and Assembly the sim opens no
WebGL context and fetches nothing; it clones the assembly's graph (geometry shared, never disposed)
and borrows the canvas, restoring it on dispose. `releaseSim()` frees the sim's own resources; it
also runs 3 minutes after close and on pagehide.

## Budget

About 10 draw calls in FPV (sky, ground, treeline, concrete, gates, trees, post), no shadows,
one post pass (barrel, vignette), adaptive resolution, nothing renders when hidden or blurred.
