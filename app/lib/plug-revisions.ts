import type {RevisionMap} from './board-revision';
import type {Plug, PlugRevisions} from './product-content';

/*
 * One SKU ships as different board revisions (batch 1 rev3.3, batch 2 rev3.4),
 * and owners keep the old one for years. The plug drawings show the board
 * someone has, not only the newest design.
 */

type PlugSet = {plugs?: Plug[]; plugRevisions?: PlugRevisions};

/** A plug, with the place of its words in the product file for the studio. */
export type PlacedPlug = {plug: Plug; base: string};

/** The plugs of one revision: the current ones, with those that were different then. */
export function plugsOf(set: PlugSet, prefix: string, revision: string | null): PlacedPlug[] {
  const at = set.plugRevisions?.before.findIndex((b) => b.revision === revision) ?? -1;
  const older = at < 0 ? [] : (set.plugRevisions?.before[at].plugs ?? []);
  return (set.plugs ?? []).map((plug, i) => {
    const j = older.findIndex((p) => p.name === plug.name);
    return j < 0
      ? {plug, base: `${prefix}plugs.${i}`}
      : {plug: older[j], base: `${prefix}plugRevisions.before.${at}.plugs.${j}`};
  });
}

/** The revisions to choose from, newest first, each with the batches built as it. Empty when there is only one. */
export function plugChoices(
  set: PlugSet,
  revisions: RevisionMap,
  sku: string | null | undefined,
): {revision: string; runs: string[]}[] {
  const r = set.plugRevisions;
  if (!r?.before.length) return [];
  const runs = Object.entries((sku && revisions.skus[sku]) || {});
  return [r.current, ...r.before.map((b) => b.revision)].map((revision) => ({
    revision,
    runs: runs.filter(([, built]) => built === revision).map(([run]) => run),
  }));
}
