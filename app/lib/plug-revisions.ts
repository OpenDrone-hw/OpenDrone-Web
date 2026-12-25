import type {Plug, PlugRevisions} from './product-content';

/*
 * One SKU ships as different board revisions, and owners keep the old one for
 * years. The plug drawings show the board someone has, not only the newest
 * design. The revision printed on the board says which one that is; the batch
 * of an order does not, so no batch is named here.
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

/** The revisions to choose from, newest first. Empty when there is only one. */
export function plugChoices(set: PlugSet): string[] {
  const r = set.plugRevisions;
  return r?.before.length ? [r.current, ...r.before.map((b) => b.revision)] : [];
}
