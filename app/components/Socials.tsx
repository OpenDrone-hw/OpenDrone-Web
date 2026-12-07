import {DiscordMark} from '~/components/Discord';
import {Txt} from '~/components/Txt';
import {SOCIALS, type Social} from '~/lib/socials';

function Mark({icon}: {icon: Social['icon']}) {
  if (icon === 'discord') return <DiscordMark size={22} />;
  if (icon === 'youtube')
    return (
      <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <rect x="1.5" y="4.5" width="21" height="15" rx="4.5" fill="currentColor" />
        <path className="socials__play" d="M10 8.6v6.8l5.8-3.4z" />
      </svg>
    );
  return (
    <svg width="22" height="22" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" focusable="false">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}

/**
 * A quiet strip of where OpenDrone lives online. Each tile lifts and its mark
 * does a small turn of its own on hover or focus; the row rises in once as it
 * scrolls into view. Nothing moves on its own after that.
 */
export function Socials() {
  return (
    <section className="socials" aria-labelledby="socials-title">
      <Txt id="home.socials_title" as="h2" className="socials__title" fallback="Follow the build" />
      <ul className="socials__list">
        {SOCIALS.map((s, i) => (
          <li key={s.id} style={{'--i': i} as React.CSSProperties}>
            <a className={`socials__tile socials__tile--${s.icon}`} href={s.url} target="_blank" rel="noopener noreferrer">
              <span className="socials__mark">
                <Mark icon={s.icon} />
              </span>
              <span className="socials__text">
                <span className="socials__label">{s.label}</span>
                <span className="socials__line">{s.line}</span>
              </span>
              <span className="socials__arrow" aria-hidden="true">↗</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
