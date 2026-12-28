import {useEffect, useRef, useState, type ReactNode, type RefObject} from 'react';

const SIZES = {Desktop: 1280, Phone: 390} as const;
type Size = keyof typeof SIZES;

/**
 * The real site beside the editor, at the width a visitor has: a desktop page
 * is drawn 1280 px wide and scaled to fit, a phone page is 390 px.
 */
export function Preview({
  route,
  frame,
  onLoad,
  children,
}: {
  route: string;
  frame: RefObject<HTMLIFrameElement | null>;
  onLoad?: () => void;
  children?: ReactNode;
}) {
  const [size, setSize] = useState<Size>('Desktop');
  const [address, setAddress] = useState(route);
  const [box, setBox] = useState({width: 0, height: 0});
  const stage = useRef<HTMLDivElement>(null);
  const first = useRef(route);

  useEffect(() => {
    if (!stage.current) return;
    const observer = new ResizeObserver(([entry]) => entry && setBox({width: entry.contentRect.width, height: entry.contentRect.height}));
    observer.observe(stage.current);
    return () => observer.disconnect();
  }, []);

  const go = (to: string) => {
    const page = frame.current?.contentWindow;
    // Before its first page is in, the frame opens the address it was made with.
    if (page && page.location.href !== 'about:blank' && page.location.pathname + page.location.search !== to) page.location.assign(to);
  };
  // The frame keeps its own address once it is open: a link followed in it must
  // not be undone by the next render.
  useEffect(() => {
    setAddress(route);
    go(route);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route]);

  const width = SIZES[size];
  const scale = box.width ? Math.min(1, box.width / width) : 1;
  return (
    <main className="studio-stage">
      <div className="studio-urlbar">
        {children}
        <input
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') go(address);
          }}
          aria-label="Page"
        />
        <span className="studio-scope">
          {(Object.keys(SIZES) as Size[]).map((s) => (
            <button key={s} type="button" className={s === size ? 'is-on' : undefined} onClick={() => setSize(s)}>
              {s}
            </button>
          ))}
        </span>
      </div>
      <div className="studio-frame" ref={stage}>
        <iframe
          ref={frame}
          title="The page"
          src={first.current}
          onLoad={onLoad}
          style={{width, height: box.height / scale, transform: `translateX(${Math.max(0, (box.width - width * scale) / 2)}px) scale(${scale})`}}
        />
      </div>
    </main>
  );
}
