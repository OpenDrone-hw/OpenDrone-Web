/**
 * The editorial series: the long-form pages in the order they are meant to
 * be read. The index rail on every editorial page renders this list, so
 * adding an entry here is what puts a page in the sequence.
 *
 * The trade page (/wholesale) is deliberately absent: it addresses shops,
 * not the reader this series is written for.
 *
 * `minutes` is a reading estimate at ~200 wpm, measured against the
 * rendered `.editorial-page` text. It is stored rather than derived
 * because the rail advertises every page's length, not just the one being
 * read, and the other pages' copy is not in memory. Re-measure when a page
 * gains or loses a chapter; a minute of drift is not worth chasing.
 */
export type EditorialEntry = {
  /** Route path without the leading slash. */
  slug: string;
  title: string;
  /** Copy id of why this one is worth a reader's time. One line, shown on the page before it. */
  hook: string;
  minutes: number;
};

export const EDITORIAL_SERIES: EditorialEntry[] = [
  {
    slug: 'preorder',
    title: 'Pre-orders',
    hook: 'preorder.series_hook',
    minutes: 4,
  },
  {
    slug: 'open-source',
    title: 'Open Source',
    hook: 'open-source.series_hook',
    minutes: 4,
  },
  {
    slug: 'production',
    title: 'Production',
    hook: 'production.series_hook',
    minutes: 3,
  },
  {
    slug: 'testing',
    title: 'Testing',
    hook: 'testing.series_hook',
    minutes: 2,
  },
  {
    slug: 'visit',
    title: 'Visit us',
    hook: 'visit.series_hook',
    minutes: 2,
  },
  {
    slug: 'roadmap',
    title: 'Roadmap',
    hook: 'roadmap.series_hook',
    minutes: 3,
  },
  {
    slug: 'timeline',
    title: 'Timeline',
    hook: 'timeline.series_hook',
    minutes: 2,
  },
  {
    slug: 'firmware-partners',
    title: 'Firmware partners',
    hook: 'firmware-partners.series_hook',
    minutes: 1,
  },
];

export const SERIES_MINUTES = EDITORIAL_SERIES.reduce(
  (total, entry) => total + entry.minutes,
  0,
);

/** The entry after `slug`, or null at the end of the series. */
export function nextInSeries(slug: string): EditorialEntry | null {
  const i = EDITORIAL_SERIES.findIndex((e) => e.slug === slug);
  if (i < 0 || i === EDITORIAL_SERIES.length - 1) return null;
  return EDITORIAL_SERIES[i + 1];
}
