/**
 * Parse a hardware repo's CHANGELIST.md: the first paragraph after the title,
 * then the `| Change | Why |` table. Used by scripts/sync-changes.mjs.
 */
export type ChangeRow = {change: string; why: string};
export type Changelist = {intro: string; rows: ChangeRow[]};

const LCSC = /\s*\(C\d{5,}\)/g;

export function parseChangelist(md: string): Changelist {
  const lines = md.split('\n').map((l) => l.trim());
  const intro = lines.find((l) => l && !l.startsWith('#') && !l.startsWith('|')) ?? '';
  const table = lines.filter((l) => l.startsWith('|'));
  const rows = table
    .slice(2)
    .map((l) => l.slice(1, l.endsWith('|') ? -1 : undefined).split('|').map((c) => c.trim().replace(LCSC, '')))
    .filter((c) => c[0])
    .map(([change, why = '']) => ({change, why}));
  return {intro, rows};
}
