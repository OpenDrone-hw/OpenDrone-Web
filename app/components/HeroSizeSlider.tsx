import {useCallback, useEffect, useRef, useState} from 'react';
import {useLocation, useNavigate} from 'react-router';
import {animate, motion, useMotionValue, useReducedMotion} from 'motion/react';
import {DEFAULT_HERO_SIZE, HERO_AIRFRAMES, airframeLabel, buildSizeFromSearch} from '~/lib/hero-airframes';
import {copyText} from '~/lib/copy';

type Size = string;
const SIZES: Size[] = HERO_AIRFRAMES.map((a) => a.key);
const sizeLabel = airframeLabel;

/** Back from a part, a shared link and a switch to the phone layout all keep the same build. */
export function useHeroSize() {
  const {search} = useLocation();
  const navigate = useNavigate();
  const size = buildSizeFromSearch(search) ?? DEFAULT_HERO_SIZE;
  const change = useCallback((next: string) => {
    if (next === size) return;
    const params = new URLSearchParams(search);
    params.set('build', next);
    // No #build here: React Router scrolls to a hash before it honours preventScrollReset.
    void navigate({search: params.toString()}, {replace: true, preventScrollReset: true});
  }, [navigate, search, size]);
  return [size, change] as const;
}

const PAD = 5; // px - must match .hero-size-slider padding in app.css
// The "other" side for the drag, which is built for exactly two sizes.
const other = (s: Size): Size => SIZES.find((k) => k !== s) ?? s;

/**
 * Airframe size control for the hero. A gold thumb you drag between 5″ and 3″.
 *
 * A drag commits the *target* size at its start, so its model loads at once.
 * Release past the midpoint keeps the target; short of it, it reverts.
 *
 * The two labels are real buttons, so the control also works by click +
 * keyboard with no drag. Reduced-motion snaps the thumb.
 */
export function HeroSizeSlider({
  value,
  onChange,
  busy = false,
}: {
  value: Size;
  onChange: (v: Size) => void;
  /** True while the target size's model is still building (uncached toggle).
   *  Shows a small spinner in the thumb so the wait reads as loading, not a
   *  dead control. The toggle stays interactive throughout. */
  busy?: boolean;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const x = useMotionValue(0);
  const [dragging, setDragging] = useState(false);
  // Which side the thumb is currently over while dragging (drives the active
  // label). Only changes when the thumb crosses the midpoint, so no per-frame
  // re-render. null when idle → fall back to `value`.
  const [preview, setPreview] = useState<Size | null>(null);
  const reduce = useReducedMotion();

  // Where the drag began, and which size it's heading toward. Captured at
  // drag-start so direction is stable for the whole gesture.
  const fromRef = useRef<Size>(value);
  const targetRef = useRef<Size>(other(value));

  const travel = () => {
    const el = trackRef.current;
    if (!el) return 0;
    return (el.clientWidth - PAD * 2) / 2;
  };
  const slotX = (v: Size) => (v === SIZES[0] ? 0 : travel());

  // Park the thumb on the committed side when value changes from outside a
  // drag (click, keyboard, or a settled drag). Never while dragging.
  useEffect(() => {
    if (dragging) return;
    const dest = slotX(value);
    if (reduce) {
      x.set(dest);
      return;
    }
    const controls = animate(x, dest, {type: 'spring', stiffness: 360, damping: 34});
    return () => controls.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, dragging, reduce]);

  function onDragStart() {
    const from = value;
    fromRef.current = from;
    targetRef.current = other(from);
    setDragging(true);
    setPreview(from);
    onChange(targetRef.current);
  }

  function onDrag() {
    const t = travel();
    if (t <= 0) return;
    const frac = Math.min(1, Math.max(0, Math.abs(x.get() - slotX(fromRef.current)) / t));
    const side = frac > 0.5 ? targetRef.current : fromRef.current;
    setPreview((p) => (p === side ? p : side));
  }

  function onDragEnd() {
    const t = travel();
    const frac = t > 0 ? Math.abs(x.get() - slotX(fromRef.current)) / t : 0;
    const final = frac > 0.5 ? targetRef.current : fromRef.current;
    setDragging(false);
    setPreview(null);
    onChange(final); // commit (no-op if already target) or revert (slides back)
  }

  const active = preview ?? value;

  return (
    <div
      className="hero-size-slider"
      role="group"
      aria-label={copyText('home.airframe_size_aria') ?? 'Airframe size'}
      aria-busy={busy || undefined}
      ref={trackRef}
    >
      <motion.div
        className={`hero-size-slider__thumb${busy ? ' is-busy' : ''}`}
        aria-hidden="true"
        tabIndex={-1}
        style={{x}}
        drag="x"
        dragConstraints={trackRef}
        dragElastic={0.04}
        dragMomentum={false}
        onDragStart={onDragStart}
        onDrag={onDrag}
        onDragEnd={onDragEnd}
        whileTap={{scale: 0.97}}
      >
        <span className="hero-size-slider__thumb-label">{sizeLabel(active)}</span>
        {busy ? (
          <span className="hero-size-slider__spinner" aria-hidden="true" />
        ) : null}
      </motion.div>
      {SIZES.map((s) => (
        <button
          key={s}
          type="button"
          className={`hero-size-slider__opt${active === s ? ' is-active' : ''}`}
          aria-label={sizeLabel(s)}
          aria-pressed={value === s}
          onClick={() => onChange(s)}
        >
          {sizeLabel(s)}
        </button>
      ))}
    </div>
  );
}
