/**
 * The build discount: a cart that holds a whole build of one size, the
 * roles `buildDiscount.roles` in content/builds.json lists (flight
 * controller, ESC, frame and four motors), gets `off` (10%) on those
 * products. Shopify has no rule for "every one of these products", so the
 * discount is a Shopify code the shop never shows: an add, the cart page and
 * the checkout hand-off add it while the cart is a whole build and take it out
 * when it no longer is. The code lives in the BUILD_DISCOUNT_CODE Worker
 * secret; unset, there is no build discount.
 *
 * Pure, so the rule is tested without Shopify.
 */
import {stepPrice} from './price-steps.ts';

type Part = {role: string; sku: string; quantity: number; alternatives?: string[]};
type Build = {id: string; label?: string; parts: Part[]};
type Config = {buildDiscount?: {off: number; roles: string[]}; builds: Build[]};

/** content/builds.json, read the way campaign-file.ts reads its file, so Vite and node:test agree. */
function load(): Config {
  if (import.meta.env) {
    const files = import.meta.glob<{default: Config}>('/content/builds.json', {eager: true});
    const file = Object.values(files)[0]?.default;
    if (file) return file;
  }
  const fs = (
    globalThis as {process?: {getBuiltinModule?: (id: string) => unknown}}
  ).process?.getBuiltinModule?.('node:fs') as {readFileSync: (url: URL, encoding: string) => string} | undefined;
  if (!fs) return {builds: []};
  return JSON.parse(fs.readFileSync(new URL(['..', '..', 'content', 'builds.json'].join('/'), import.meta.url), 'utf8')) as Config;
}

const CONFIG = load();

/** The share off, 0.1; 0 when content/builds.json has no build discount. */
export const BUILD_DISCOUNT_OFF = CONFIG.buildDiscount?.off ?? 0;

/** The roles a whole build needs: flight controller, ESC, frame, motors. */
export function buildDiscountRoles(config: Config = CONFIG): string[] {
  return config.buildDiscount?.roles ?? [];
}

/** `quantity` pieces at `price`: with the discount in a whole build, or as they are for a part the discount leaves out. */
export function buildRowPrice(role: string, price: number, quantity: number, whole: boolean, config: Config = CONFIG): number {
  const off = whole && buildDiscountRoles(config).includes(role) ? (config.buildDiscount?.off ?? 0) * 100 : 0;
  return Math.round(stepPrice(price, off) * 100) * quantity / 100;
}

/** What one role of a build needs in the cart: any of `skus`, `quantity` units together. */
export type BuildNeed = {role: string; skus: string[]; quantity: number};

/** Per build size, the parts the discount asks for. */
export function discountNeeds(config: Config = CONFIG): Array<{id: string; needs: BuildNeed[]}> {
  const roles = config.buildDiscount?.roles ?? [];
  if (!roles.length) return [];
  return config.builds.map((build) => ({
    id: build.id,
    needs: roles.map((role) => {
      const part = build.parts.find((p) => p.role === role);
      if (!part) throw new Error(`builds: ${build.id} has no ${role} for the build discount`);
      return {role, skus: [part.sku, ...(part.alternatives ?? [])], quantity: part.quantity};
    }),
  }));
}

/** The build size the cart completes ("3-inch"), or null. */
export function completeBuild(
  lines: ReadonlyArray<{sku: string | null; quantity: number}>,
  config: Config = CONFIG,
): string | null {
  const units = new Map<string, number>();
  for (const line of lines) {
    if (line.sku) units.set(line.sku, (units.get(line.sku) ?? 0) + line.quantity);
  }
  for (const {id, needs} of discountNeeds(config)) {
    const whole = needs.every((need) => need.skus.reduce((sum, sku) => sum + (units.get(sku) ?? 0), 0) >= need.quantity);
    if (whole) return id;
  }
  return null;
}

/** A part to add: the version the cart already holds some of, else the build's own, and how many more. */
export type MissingPart = {sku: string; quantity: number};

/** The parts of the nearest build the cart still misses, for the cart's hint;
 *  null when the cart holds none of a build's parts, or a whole build. */
export function missingForBuild(
  lines: ReadonlyArray<{sku: string | null; quantity: number}>,
  config: Config = CONFIG,
): {id: string; missing: MissingPart[]} | null {
  const units = new Map<string, number>();
  for (const line of lines) {
    if (line.sku) units.set(line.sku, (units.get(line.sku) ?? 0) + line.quantity);
  }
  let best: {id: string; missing: MissingPart[]; have: number} | null = null;
  for (const {id, needs} of discountNeeds(config)) {
    const missing = needs.flatMap((need) => {
      const quantity = need.quantity - need.skus.reduce((sum, sku) => sum + (units.get(sku) ?? 0), 0);
      return quantity > 0 ? [{sku: need.skus.find((sku) => units.has(sku)) ?? need.skus[0], quantity}] : [];
    });
    const have = needs.length - missing.length;
    if (!missing.length) return null;
    if (have > 0 && (!best || have > best.have)) best = {id, missing, have};
  }
  return best ? {id: best.id, missing: best.missing} : null;
}

const same = (a: string, b: string) => a.trim().toUpperCase() === b.trim().toUpperCase();

/** True for the hidden build code. */
export function isBuildCode(code: string, buildCode: string | null | undefined): boolean {
  return Boolean(buildCode && same(code, buildCode));
}

/**
 * The cart's codes with the build code added or removed, or null when they
 * are already right. A cart with a retailer's code never takes it: the
 * wholesale price is the better one and the two do not combine.
 */
export function buildDiscountCodes(
  current: ReadonlyArray<{code: string}> | undefined,
  buildCode: string | null | undefined,
  whole: boolean,
  hasWholesale: boolean,
): string[] | null {
  if (!buildCode) return null;
  const codes = (current ?? []).map((c) => c.code);
  const has = codes.some((c) => same(c, buildCode));
  const want = whole && !hasWholesale;
  if (has === want) return null;
  return want ? [...codes, buildCode] : codes.filter((c) => !same(c, buildCode));
}
