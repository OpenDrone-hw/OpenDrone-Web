import type {ProductCard as CardData} from '~/lib/testing/data.server';
import {fitShort, markLines} from '~/lib/testing/geometry';
import {assignStyles} from '~/lib/testing/palette';
import {caveatFlagged, caveatText} from '~/lib/testing/types';
import {StaticFigure} from './StaticFigure';
import '~/styles/routes/testing.css';

/** Put the calculation beside the finding, including the time window for holds. */
export function Finding({card}: {card: CardData}) {
  const {fig, summary} = card;
  return (
    <div className="testing-card-finding">
      <p>{summary.finding}</p>
      <p>{fig.chip}</p>
      <p>
        {card.holdNote ?? fig.reduction?.replace('; the band is', '. Bars show')}
        {card.thinned && ' The plot keeps the low and high readings in each interval.'}
      </p>
      {card.gaps?.map((gap) => <p key={gap}>{gap} remains unverified.</p>)}
    </div>
  );
}

export function Plot({fig}: {fig: CardData['fig']}) {
  return (
    <figure>
      <StaticFigure fig={fig} width={1000} height={355} compact className="testing-card-svg testing-card-svg-wide" />
      <StaticFigure fig={fig} width={340} height={270} compact className="testing-card-svg testing-card-svg-narrow" />
      <CardKey fig={fig} />
    </figure>
  );
}

export function ProductCard({card}: {card: CardData}) {
  const {id, summary, fig} = card;
  const flagged = fig.caveats.find(caveatFlagged);
  const caveat = fig.cardCaveat ?? (flagged && caveatText(flagged));
  return (
    <aside className="testing-card" aria-label={summary.title}>
      <Plot fig={fig} />
      <Finding card={card} />
      {caveat && <p className="testing-card-note">{caveat}</p>}
      <a className="testing-card-link" href={`/testing?figure=${id}`}>See setup and recordings</a>
    </aside>
  );
}

/** Which line is which: one entry per drawn series (recorded frames last), the fit, and the numbered marks. */
function CardKey({fig}: {fig: CardData['fig']}) {
  const styles = assignStyles(fig.series, 'light');
  const order = [...fig.series.filter((s) => s.kind !== 'frames'), ...fig.series.filter((s) => s.kind === 'frames')];
  const marks = markLines(fig);
  // One run: name the reduction, not the run, which the caption already names.
  const oneRun = new Set(fig.series.map((s) => s.label.split(',')[0])).size === 1;
  const name = (s: (typeof order)[number]) =>
    oneRun && s.kind === 'frames' ? 'Sampled readings'
    : oneRun && s.kind === 'hold' ? 'Median per throttle hold'
    : s.kind === 'frames' ? `${s.label}, sampled readings`
    : s.label;
  // A lone series from one of several devices on the run (Gemini on a shared carry) still names its device.
  const device = order.length === 1 && /^[a-z]/i.test(order[0]!.pack ?? '') ? order[0]!.pack : null;
  if (order.length < 2 && !fig.fit && !marks.length && !device) return null;
  return (
    <ul className="testing-card-key">
      {order.length > 1 || fig.fit || device
        ? order.map((s) => {
            const st = styles[s.id]!;
            return (
              <li key={s.id}>
                <svg width="22" height="10" aria-hidden="true">
                  {s.kind === 'frames' ? (
                    <g fill={st.colorCss} fillOpacity={0.5}>
                      <circle cx="5" cy="5" r="1.6" />
                      <circle cx="11" cy="5" r="1.6" />
                      <circle cx="17" cy="5" r="1.6" />
                    </g>
                  ) : (
                    <line x1="1" x2="21" y1="5" y2="5" stroke={st.colorCss} strokeWidth="2" strokeDasharray={st.dash.length ? st.dash.join(' ') : undefined} />
                  )}
                </svg>
                {device ?? name(s)}
              </li>
            );
          })
        : null}
      {fig.fit ? (
        <li>
          <svg width="22" height="10" aria-hidden="true">
            <line x1="1" x2="21" y1="5" y2="5" stroke="currentColor" strokeWidth="2" strokeDasharray="7 4" />
          </svg>
          Square-law fit, {fitShort(fig.fit.k, fig.fit.unit)}
        </li>
      ) : null}
      {marks.map((m) => (
        <li key={`m${m.no}`}>
          <span className="testing-card-mark" aria-hidden="true">{m.no}</span>
          {m.text}
        </li>
      ))}
    </ul>
  );
}
