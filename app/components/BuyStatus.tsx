import type {BuyKind} from '~/lib/buy-state';

/**
 * The one status line of the buy box and the pinned bar: a coloured dot
 * and a short label, then a muted detail. Green is in stock, gold is a
 * pre-order, grey is anything that cannot be ordered now. `revision` is the
 * board revision of that purchase path (app/lib/board-revision.ts): batch 1
 * stock and the batch 2 pre-order are different revisions of one SKU.
 */
export function BuyStatus({kind, label, detail, revision}: {kind: BuyKind; label: string; detail?: string | null; revision?: string | null}) {
  return (
    <p className={`buybox-status is-${kind}`} data-buy-status={kind}>
      <span className="buybox-dot" aria-hidden="true" />
      <span className="buybox-status-label">{label}</span>
      {detail ? <span className="buybox-status-detail">{detail}</span> : null}
      {revision ? <span className="buybox-status-rev" data-board-revision={revision}>{revision}</span> : null}
    </p>
  );
}
