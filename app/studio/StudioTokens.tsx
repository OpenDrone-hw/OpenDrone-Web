import {useCallback, useEffect, useMemo, useRef} from 'react';
import {useStudio} from './files';
import {Preview} from './Preview';
import catalogue from './token-catalogue.json';

/**
 * The Design tab: the site's 61 design tokens, with a live preview.
 *
 * Overrides are written to `content/theme.json` and applied by `root.tsx` as a
 * `:root{}` block. The stylesheet is never rewritten, so nothing here can
 * corrupt app.css, and deleting theme.json restores the designed defaults
 * exactly.
 *
 * Honest limits, surfaced in the UI rather than buried here:
 *
 * - Colour reaches almost everything: the stylesheet uses `var(--…)` 2312
 *   times. There are still 96 hardcoded colour literals it cannot touch.
 * - Spacing does NOT reach much. 868 padding/margin/gap declarations use
 *   hardcoded lengths against only 99 that route through `--sp-*`, so moving a
 *   spacing token changes roughly a tenth of the site's spacing. Fixing that is
 *   a tokenisation pass on app.css, not a studio feature.
 * - Derived tokens are read-only. `--color-accent` is `var(--color-gold)`;
 *   editing it would break the link rather than change the colour.
 */
type Token = {
  name: string;
  value: string;
  group: string;
  derivedFrom: string[];
};

const TOKENS = (catalogue as {tokens: Token[]}).tokens;

/** Group display order and labels. Colour first: it is what actually works. */
const GROUPS: Array<{key: string; label: string; note?: string}> = [
  {key: 'colour', label: 'Colours'},
  {key: 'size', label: 'Text sizes'},
  {key: 'font', label: 'Typefaces'},
  {
    key: 'spacing',
    label: 'Spacing',
    note: 'About a tenth of the site’s spacing runs through these. The rest is hardcoded in the stylesheet and needs a cleanup pass before these sliders reach it.',
  },
  {key: 'radius', label: 'Corner rounding'},
  {key: 'layout', label: 'Layout sizes'},
  {key: 'shadow', label: 'Shadows'},
  {key: 'derived', label: 'Calculated from others', note: 'Read-only. Change the token each one points at.'},
  {key: 'other', label: 'Other'},
];

const THEME_FILE = 'content/theme.json';

/** Only a plain 6-digit hex can drive a colour input. rgba() and var() cannot. */
const isHex = (v: string) => /^#[0-9a-fA-F]{6}$/.test(v.trim());

export function StudioTokens() {
  const {store} = useStudio();
  const frame = useRef<HTMLIFrameElement>(null);
  const text = store.files[THEME_FILE]!.text;
  const overrides = useMemo(() => JSON.parse(text) as Record<string, string>, [text]);
  const put = (next: Record<string, string>) => store.edit(THEME_FILE, `${JSON.stringify(next, null, 2)}\n`);

  /**
   * Show the current overrides in the preview at once, before they are on disk.
   *
   * A single `<style>` element owned by the studio, replaced wholesale on every
   * change. Appended last and scoped to `:root`, so it wins on order against
   * `@theme` at the same specificity.
   */
  const paint = useCallback(() => {
    const doc = frame.current?.contentDocument;
    if (!doc) return;
    const id = 'studio-token-overrides';
    let el = doc.getElementById(id) as HTMLStyleElement | null;
    if (!el) {
      el = doc.createElement('style');
      el.id = id;
      doc.head.appendChild(el);
    }
    const body = Object.entries(overrides)
      .map(([k, v]) => `  ${k}: ${v};`)
      .join('\n');
    el.textContent = body
      ? `:root {\n${body}\n}`
      : '';
  }, [overrides, frame]);

  useEffect(() => {
    paint();
  }, [paint]);

  const set = (name: string, value: string) => put({...overrides, [name]: value});
  const reset = (name: string) => {
    const {[name]: _drop, ...rest} = overrides;
    put(rest);
  };

  return (
    <div className="studio-tokens">
      <div className="studio-token-list">
        <p className="studio-token-note">
          A changed value stands on top of the stylesheet. The arrow puts the old one back.
        </p>

        <div className="studio-actions" style={{marginBottom: 14}}>
          <button type="button" onClick={() => put({})} disabled={!Object.keys(overrides).length}>
            Reset all
          </button>
        </div>

        {GROUPS.map((g) => {
          const items = TOKENS.filter((t) => t.group === g.key);
          if (!items.length) return null;
          return (
            <section key={g.key}>
              <h2>{g.label}</h2>
              {g.note ? <p className="studio-token-note">{g.note}</p> : null}
              {items.map((t) => {
                const current = overrides[t.name] ?? t.value;
                const changed = t.name in overrides;
                const readOnly = t.group === 'derived';
                return (
                  <div
                    key={t.name}
                    className={`studio-token${changed ? ' is-changed' : ''}`}
                  >
                    <label htmlFor={`tok-${t.name}`} title={`${t.name}: ${t.value}`}>
                      {t.name.replace(/^--/, '')}
                    </label>
                    <div className="studio-token-controls">
                      {isHex(current) && !readOnly ? (
                        <input
                          type="color"
                          aria-label={`${t.name} colour`}
                          value={current}
                          onChange={(e) => set(t.name, e.target.value)}
                        />
                      ) : null}
                      <input
                        id={`tok-${t.name}`}
                        type="text"
                        value={current}
                        readOnly={readOnly}
                        onChange={(e) => set(t.name, e.target.value)}
                      />
                      <button
                        type="button"
                        className="studio-token-reset"
                        title="Back to the designed default"
                        onClick={() => reset(t.name)}
                        disabled={!changed}
                      >
                        ↺
                      </button>
                    </div>
                  </div>
                );
              })}
            </section>
          );
        })}
      </div>

      <Preview route="/" frame={frame} onLoad={paint} />
    </div>
  );
}
