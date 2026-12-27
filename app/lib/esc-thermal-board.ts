/**
 * Which thermal table and rating a product page shows: the light part of
 * esc-thermal.ts that the product route itself imports.
 */

/** The table's board name for a product tier ("20×20" -> "OpenESC-20x20"). */
export function thermalBoard(tier: string): string | null {
  const m = /^(\d+)\s*[×x]\s*(\d+)$/i.exec(tier.trim());
  return m ? `OpenESC-${m[1]}x${m[2]}` : null;
}

/** Highest cell count in an input rating such as "2–8S LiPo (6.0–33.6 V)". */
export function ratedMaxCells(input: string | undefined): number | null {
  const m = /(\d+)\s*S\b/i.exec(input?.replace(/^.*?[–-]\s*(?=\d+\s*S)/, '') ?? '');
  return m ? Number(m[1]) : null;
}

/** Highest continuous current per motor in a rating such as "60 A / channel". */
export function ratedAmps(continuous: string | undefined): number | null {
  const m = /(\d+)\s*A\b/.exec(continuous ?? '');
  return m ? Number(m[1]) : null;
}
