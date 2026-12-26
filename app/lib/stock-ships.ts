/**
 * When an order from stock ships, in one place: `stock_ships` in
 * content/copy/preorder.json, as the words after "ships" in English, Dutch and
 * French ("after New Year"). An empty list is the usual "in days" and "within
 * a week". The banner, the product page, the cart, the order page, the feeds
 * and the line saved on an order all read it here.
 */
import {copy} from './copy.ts';

const LOCALES = ['en', 'nl', 'fr'];

/** The words of `stock_ships` in a locale, or `usual` while the list is empty. */
export function stockShips(usual: string, locale = 'en'): string {
  const words = copy('preorder.stock_ships');
  return (Array.isArray(words) && words[LOCALES.indexOf(locale)]) || usual;
}

/** A stock promise of content/preorders.json ("in stock in Belgium, ships to
 *  EU addresses within a week") in those words. */
export function stockPromiseNow(ships: string): string {
  return ships.replace('within a week', stockShips('within a week'));
}

/** content/preorders.json with its stock promises in those words. */
export function withStockShips<T>(campaign: T): T {
  return JSON.parse(JSON.stringify(campaign), (key, value) => (key === 'ships' && typeof value === 'string' ? stockPromiseNow(value) : value)) as T;
}
