/** A day as the site writes it: "2 Oct 2026", or "2 Oct" under a heading that says the year. Empty without a valid date. */
export function formatDay(iso: string, year = true): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-GB', {day: 'numeric', month: 'short', ...(year ? {year: 'numeric'} : {}), timeZone: 'UTC'});
}
