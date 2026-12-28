import {Link} from 'react-router';

export function EmptyState({
  title,
  description,
  ctaLabel,
  ctaTo,
  secondary,
}: {
  // ReactNode, not string: callers pass <Txt id="…"> so the studio can edit
  // the words in place. Plain strings still work.
  title: React.ReactNode;
  description?: React.ReactNode;
  ctaLabel?: React.ReactNode;
  ctaTo?: string;
  secondary?: React.ReactNode;
}) {
  return (
    <div className="empty-state" role="status">
      <h2 className="empty-state-title">{title}</h2>
      {description && <p className="empty-state-body">{description}</p>}
      <div className="empty-state-actions">
        {ctaLabel && ctaTo && (
          <Link to={ctaTo} className="btn-primary" prefetch="viewport">
            {ctaLabel}
          </Link>
        )}
        {secondary}
      </div>
    </div>
  );
}
