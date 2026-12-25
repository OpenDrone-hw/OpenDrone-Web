import fs from 'node:fs';

/**
 * The dates of the pre-order batch as pages, carts and orders write them,
 * read from content/preorders.json: a test of the live campaign names them
 * from here, so a new `shipsBy` with its `soldUnder` line breaks none. A test
 * of the rules themselves keeps a campaign of its own with fixed dates.
 */
const FILE = JSON.parse(fs.readFileSync(new URL('../content/preorders.json', import.meta.url), 'utf8')) as {
  shipsBy: string;
  deliveryDays: Record<'EU' | 'US' | 'INT', number>;
};

/** 2027-03-31 as "31 March 2027". */
export const longDay = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', {day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'}).format(new Date(iso));

const [day, month, year] = longDay(FILE.shipsBy).split(' ');

/** The ship-by date: 2027-03-31, "31 March 2027", "31 Mar 2027", "March 2027". */
export const SHIPS_BY = {
  iso: FILE.shipsBy,
  long: `${day} ${month} ${year}`,
  short: `${day} ${month.slice(0, 3)} ${year}`,
  month: `${month} ${year}`,
};

/** The promise a pre-order line carries: "ships by 31 March 2027". */
export const PROMISE = `ships by ${SHIPS_BY.long}`;

const deliveredAfter = (days: number) => {
  const iso = new Date(Date.parse(FILE.shipsBy) + days * 86_400_000).toISOString().slice(0, 10);
  return {iso, long: longDay(iso)};
};

/** The delivery date per destination, `INT` for every other country: 2027-04-15, "15 April 2027". */
export const DELIVERY = {
  EU: deliveredAfter(FILE.deliveryDays.EU),
  US: deliveredAfter(FILE.deliveryDays.US),
  INT: deliveredAfter(FILE.deliveryDays.INT),
};
