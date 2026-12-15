import {useId} from 'react';
import {Link} from 'react-router';
import {TriangleAlert} from 'lucide-react';
import type {CompatAlert as Alert} from '~/lib/cart-compat';

/**
 * The cart's mismatch warning (`app/lib/cart-compat.ts`). Advisory only: it
 * never disables checkout. The live region is always rendered so a conflict
 * that appears after a quantity change or removal is announced politely.
 */
/** `onFollow` runs when a fix link is followed: the add drawer closes on it, since a link to the page behind changes only the query and hash. */
export function CompatAlert({alert, onFollow}: {alert: Alert; onFollow?: () => void}) {
  // Unique per instance: the cart page and the add drawer can both show it.
  const titleId = useId();
  return (
    <div role="status" aria-live="polite" className="co-compat-live">
      {alert.issues.length ? (
        <section className="co-compat" aria-labelledby={titleId} lang={alert.locale}>
          <h2 id={titleId} className="co-compat-title">
            <TriangleAlert aria-hidden="true" size={18} strokeWidth={2} />
            {alert.heading}
          </h2>
          <ul className="co-compat-list">
            {alert.issues.map((i) => (
              <li key={i.key}>
                <p>{i.problem}</p>
                <p>
                  {i.fix}{' '}
                  <Link to={i.link.href} prefetch="intent" onClick={onFollow}>
                    {i.link.label}
                  </Link>
                </p>
              </li>
            ))}
          </ul>
          <p className="co-compat-note">{alert.note}</p>
        </section>
      ) : null}
    </div>
  );
}
