/**
 * The board revision a buyer gets, per purchase path.
 *
 * A SKU stays the same across revisions; each production run ("Batch 1",
 * "Batch 2") is built from one revision of it. `content/preorders.json` names
 * the run of every batch (`run`), and `content/revisions.json`, generated from
 * the stock registry (stock/batch_revisions.py export), gives the revision of
 * each run. In stock is the paid batch on hand; a pre-order is the first batch
 * that is not paid stock.
 */

export type RevisionLane = 'stock' | 'preorder';

type Batch = {run?: string; paid?: boolean; inStock?: boolean};
export type PreorderRuns = {skus: Record<string, {batches: Batch[]}>};
export type RevisionMap = {skus: Record<string, Record<string, string>>};

/** The run that fills the next unit of `sku` on this purchase path, or null. */
export function laneRun(preorders: PreorderRuns, sku: string, lane: RevisionLane): string | null {
  const batches = preorders.skus[sku]?.batches ?? [];
  const batch = lane === 'stock' ? batches.find((b) => b.paid && b.inStock) : batches.find((b) => !b.paid);
  return batch?.run ?? null;
}

/** "rev3.3" for an in-stock board of batch 1, "rev3.4" for a pre-order of batch 2; null when unknown. */
export function boardRevision(
  preorders: PreorderRuns,
  revisions: RevisionMap,
  sku: string | null | undefined,
  lane: RevisionLane,
): string | null {
  if (!sku) return null;
  const run = laneRun(preorders, sku, lane);
  return run ? (revisions.skus[sku]?.[run] ?? null) : null;
}
