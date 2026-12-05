import type {BuyKind} from '~/lib/buy-state';

/**
 * The one status line of the buy box and the pinned bar: a coloured dot
 * and a short label, then a muted detail. Green is in stock, gold is a
 * pre-order, grey is anything that cannot be ordered now.
 */
export function BuyStatus({kind, label, detail}: {kind: BuyKind; label: string; detail?: string | null}) {
  return (
    <p className={`buybox-status is-${kind}`} data-buy-status={kind}>
      <span className="buybox-dot" aria-hidden="true" />
      <span className="buybox-status-label">{label}</span>
      {detail ? <span className="buybox-status-detail">{detail}</span> : null}
    </p>
  );
}
