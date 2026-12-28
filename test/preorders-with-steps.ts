import fs from 'node:fs';

/**
 * content/preorders.json as tests read it, with the early bird price steps
 * the run had until 5 December 2026 (20% off to unit 100, 10% to 250; the
 * motors 20% to 250, 10% to 1000). The live file has no steps since then:
 * every SKU sells at retail. The steps stay a supported setting, so the
 * tests that check how they price, cap and count keep this copy of them.
 */
export function preordersWithSteps(): any {
  const raw = JSON.parse(fs.readFileSync(new URL('../content/preorders.json', import.meta.url), 'utf8')) as {priceTiers: unknown; skus: Record<string, Record<string, unknown>>};
  raw.priceTiers = [{upTo: 100, off: 0.2}, {upTo: 250, off: 0.1}];
  for (const sku of ['OPENMOTOR-1604', 'OPENMOTOR-1604-4S', 'OPENMOTOR-2306', 'OPENMOTOR-2306-4S']) {
    if (raw.skus[sku]) raw.skus[sku].priceTiers = [{upTo: 250, off: 0.2}, {upTo: 1000, off: 0.1}];
  }
  return raw;
}

const day = (iso: string) => new Intl.DateTimeFormat('en-GB', {day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'}).format(new Date(`${iso}T00:00:00Z`));

/** The dates of content/preorders.json as pages and checkout write them, so a
 *  test on the committed file types none. `eu`, `us` and `int` are the
 *  delivery deadlines (`deliveryDays` after `shipsBy`). */
export const DATES = (() => {
  const {shipsBy, deliveryDays} = JSON.parse(fs.readFileSync(new URL('../content/preorders.json', import.meta.url), 'utf8')) as {shipsBy: string; deliveryDays: {EU: number; US: number; INT: number}};
  const after = (days: number) => new Date(Date.parse(`${shipsBy}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  const [euDay, usDay, intDay] = [after(deliveryDays.EU), after(deliveryDays.US), after(deliveryDays.INT)];
  const ship = day(shipsBy);
  const [d, month, year] = ship.split(' ');
  return {
    shipDay: shipsBy, ship, shipShort: `${d} ${month.slice(0, 3)} ${year}`, shipMonth: `${month} ${year}`, promise: `ships by ${ship}`,
    euDay, eu: day(euDay), usDay, us: day(usDay), intDay, int: day(intDay),
  };
})();
