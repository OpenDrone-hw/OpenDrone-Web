import {Link} from 'react-router';
import {Txt} from '~/components/Txt';
import {copyText} from '~/lib/copy';
import {formatDay} from '~/lib/format-day';

type Sibling = {handle: string; title: string; publishedAt: string};

/**
 * Prev / Next two-card row at the foot of an individual release post.
 * `previous` is the release published before this one (older); `next`
 * is the more recent one. Either can be null at the ends - we render an
 * empty grid cell so the two-up layout doesn't collapse.
 */
export function PrevNextNav({
  previous,
  next,
}: {
  previous: Sibling | null;
  next: Sibling | null;
}) {
  return (
    <nav
      className="rn-post-footer"
      aria-label={copyText('newsletter.post_nav_aria') ?? 'Post navigation'}
    >
      {previous ? (
        <Link
          to={`/newsletter/${previous.handle}`}
          className="rn-pn rn-prev"
          prefetch="viewport"
        >
          <Txt id="newsletter.post_nav_previous" className="rn-k" fallback="← Previous" />
          <span className="rn-pn-title">{previous.title}</span>
          <span className="rn-pn-date">{formatDay(previous.publishedAt)}</span>
        </Link>
      ) : (
        <span />
      )}
      {next ? (
        <Link
          to={`/newsletter/${next.handle}`}
          className="rn-pn rn-next"
          prefetch="viewport"
        >
          <Txt id="newsletter.post_nav_next" className="rn-k" fallback="Next →" />
          <span className="rn-pn-title">{next.title}</span>
          <span className="rn-pn-date">{formatDay(next.publishedAt)}</span>
        </Link>
      ) : (
        <span />
      )}
    </nav>
  );
}
