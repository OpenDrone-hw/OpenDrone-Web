/**
 * "Complete the build": the parts that finish a quad around what was just
 * added. Compatibility comes from `content/builds.json` and is a hard
 * constraint: a 20x20 stack only ever meets a 3" frame and 1604 motors.
 *
 * Bundler-free (relative imports) so the node:test suites can load it; the
 * build data is passed in.
 */

import {findConflicts} from './cart-compat.ts';
import {COMPAT_PARTS} from './cart-compat-data.ts';
import type {RootCard, RootCardVariant} from './product-shapes.ts';

export type BuildRole =
  | 'flight-controller'
  | 'esc'
  | 'frame'
  | 'motors'
  | 'receiver'
  | 'props'
  | 'antenna';

export type BuildsConfig = {
  roles: Record<BuildRole, {handle?: string; sizeNeutral?: boolean}>;
  builds: Array<{
    id: string;
    label: string;
    /** `handle` names the product when the role has none of its own (each
     *  prop set is its own product). */
    parts: Array<{role: BuildRole; sku: string; quantity: number; handle?: string; alternatives?: string[]}>;
  }>;
  /** Spares and accessories, offered once the cart holds a `with` SKU. */
  extras?: Array<{
    sku: string;
    handle: string;
    quantity: number;
    with: string[];
    /** One per quad: the quantity follows the largest cart line among these
     *  SKUs (four flight controllers, four straps), capped at MAX_PER_QUAD. */
    perQuad?: string[];
    /** The build role this extra fills on a product page's related parts
     *  (`app/lib/related-parts.ts`): a receiver page offers its antenna. */
    role?: BuildRole;
  }>;
};

const MAX_PER_QUAD = 10;

/** The product handle of a build part: its own, else its role's. */
export function partHandle(
  config: BuildsConfig,
  part: {role: BuildRole; handle?: string},
): string {
  return part.handle ?? config.roles[part.role].handle ?? '';
}

export type BuildPart = {role: BuildRole | 'extra'; handle: string; sku: string; quantity: number};

export type BuildSuggestion = BuildPart & {
  product: RootCard;
  variant: RootCardVariant;
};

type CartLine = {sku: string | null; handle: string; variantTitle?: string; quantity?: number};

/** Accept `content/builds.json`, or throw on anything malformed. */
export function parseBuilds(body: unknown): BuildsConfig {
  const c = body as Partial<BuildsConfig> | null;
  if (!c?.roles || !Array.isArray(c.builds)) throw new Error('builds: roles and builds are required');
  for (const build of c.builds) {
    for (const part of build.parts ?? []) {
      if (!c.roles[part.role]) throw new Error(`builds: ${build.id} uses unknown role ${part.role}`);
      if (!part.handle && !c.roles[part.role].handle) {
        throw new Error(`builds: ${build.id} ${part.sku} has no product handle`);
      }
      if (!Number.isSafeInteger(part.quantity) || part.quantity < 1) {
        throw new Error(`builds: ${build.id} ${part.sku} needs a positive quantity`);
      }
    }
  }
  for (const extra of c.extras ?? []) {
    if (!extra.sku || !extra.handle) throw new Error('builds: every extra needs a sku and a handle');
    if (!Number.isSafeInteger(extra.quantity) || extra.quantity < 1) {
      throw new Error(`builds: extra ${extra.sku} needs a positive quantity`);
    }
    if (!Array.isArray(extra.with) || extra.with.length === 0) {
      throw new Error(`builds: extra ${extra.sku} needs at least one "with" SKU`);
    }
    if (extra.perQuad && !extra.perQuad.every((s) => extra.with.includes(s))) {
      throw new Error(`builds: extra ${extra.sku} counts quads by a SKU outside "with"`);
    }
    if (extra.role !== undefined && !c.roles[extra.role]) {
      throw new Error(`builds: extra ${extra.sku} names unknown role ${extra.role}`);
    }
  }
  return c as BuildsConfig;
}

/** A SKU fills a build part when it is the part's SKU or a sibling variant
 *  of it: `OPENMOTOR-1604` and `OPENMOTOR-1604-4S` are the same 3" motor. */
function fillsPart(sku: string | null | undefined, partSku: string): boolean {
  if (!sku) return false;
  return sku === partSku || sku.startsWith(`${partSku}-`) || partSku.startsWith(`${sku}-`);
}

/** The build a SKU belongs to, or null for a part in no build (a receiver
 *  variant that no build names, say). */
export function buildOf(config: BuildsConfig, sku: string | null | undefined): string | null {
  if (!sku) return null;
  return config.builds.find((b) => b.parts.some((p) => fillsPart(sku, p.sku) && !config.roles[p.role].sizeNeutral))?.id ?? null;
}

/**
 * The build a part fits, for the size filter and search: a part of one build,
 * else the size of its propellers, else an extra offered with one size only.
 * Null for a part that goes with both.
 */
export function fitsBuild(config: BuildsConfig, sku: string | null | undefined): string | null {
  const own = buildOf(config, sku);
  if (own || !sku) return own;
  const part = COMPAT_PARTS[sku];
  if (part?.kind === 'props') return config.builds.find((b) => b.id === `${part.size}-inch`)?.id ?? null;
  const extra = config.extras?.find((e) => e.sku === sku && !e.role);
  return extra ? cartBuild(config, extra.with) : null;
}

const BOARDS: readonly BuildRole[] = ['flight-controller', 'esc'];

/** The one build these SKUs belong to, null when they name none, false when they belong to two sizes. */
function oneBuild(config: BuildsConfig, skus: readonly (string | null)[], boards: boolean): string | null | false {
  const ids = new Set(
    config.builds
      .filter((b) => b.parts.some((p) => BOARDS.includes(p.role) === boards && !config.roles[p.role].sizeNeutral && skus.some((s) => fillsPart(s, p.sku))))
      .map((b) => b.id),
  );
  return ids.size > 1 ? false : ([...ids][0] ?? null);
}

/**
 * The build size each half of a cart asks for. The two boards bolt to each
 * other, the motors and propellers to the frame, and a 20×20 stack also fits
 * the 5" frame: each half follows its own parts, or the other half when it has
 * none. Null where the cart holds two sizes or nothing with a size.
 */
export function cartBuilds(
  config: BuildsConfig,
  skus: readonly (string | null)[],
): {boards: string | null; airframe: string | null} {
  const boards = oneBuild(config, skus, true);
  const airframe = oneBuild(config, skus, false);
  return {boards: (boards ?? airframe) || null, airframe: (airframe ?? boards) || null};
}

/** The one build size the whole cart asks for, or null. */
export function cartBuild(config: BuildsConfig, skus: readonly (string | null)[]): string | null {
  const {boards, airframe} = cartBuilds(config, skus);
  return boards === airframe ? boards : null;
}

/** The role a cart line plays, from its SKU (sized parts) or handle (size-neutral roles). */
function roleOf(config: BuildsConfig, line: CartLine): {role: BuildRole; build: string | null} | null {
  for (const build of config.builds) {
    const part = build.parts.find((p) => fillsPart(line.sku, p.sku));
    if (part) return {role: part.role, build: config.roles[part.role].sizeNeutral ? null : build.id};
  }
  for (const [role, def] of Object.entries(config.roles) as Array<[BuildRole, BuildsConfig['roles'][BuildRole]]>) {
    if (def.sizeNeutral && def.handle === line.handle) return {role, build: null};
  }
  return null;
}

/**
 * The parts to suggest for `buildId`, in order: every part whose role the
 * cart does not already fill, at either size (a size-neutral role is filled by
 * any matching product), Shopify's ranking first, the build order after. A
 * second flight controller is never offered to a buyer who has one.
 */
export function buildSuggestionSpecs(
  config: BuildsConfig,
  buildId: string | null,
  cart: readonly CartLine[] = [],
  preferredHandles: readonly string[] = [],
): BuildPart[] {
  const build = config.builds.find((b) => b.id === buildId);
  if (!build) return [];
  const filled = new Set<string>();
  for (const line of cart) {
    const r = roleOf(config, line);
    if (r) filled.add(r.role);
  }
  const rank = new Map(preferredHandles.map((handle, index) => [handle, index]));
  return build.parts
    .filter((p) => !filled.has(p.role))
    .map((p, index) => ({
      part: {
        ...p,
        handle: partHandle(config, p),
      },
      index,
    }))
    .sort(
      (a, b) =>
        (rank.get(a.part.handle) ?? Number.MAX_SAFE_INTEGER) -
          (rank.get(b.part.handle) ?? Number.MAX_SAFE_INTEGER) || a.index - b.index,
    )
    .map(({part}) => part);
}

/**
 * The parts that finish the build a cart holds, each half in its own size
 * (`cartBuilds`). A part that does not fit the cart, or a part offered before
 * it, is left out: adding them all never raises the cart's own warning.
 */
export function cartSuggestionSpecs(config: BuildsConfig, cart: readonly CartLine[]): BuildPart[] {
  const skus = cart.flatMap((line) => (line.sku ? [line.sku] : []));
  const {boards, airframe} = cartBuilds(config, skus);
  return [
    ...buildSuggestionSpecs(config, boards, cart).filter((p) => BOARDS.includes(p.role as BuildRole)),
    ...buildSuggestionSpecs(config, airframe, cart).filter((p) => !BOARDS.includes(p.role as BuildRole)),
  ].filter(({sku}) => {
    if (findConflicts([...skus, sku], null).some((c) => c.a === sku || c.b === sku)) return false;
    skus.push(sku);
    return true;
  });
}

/**
 * The spares and accessories to offer: every extra whose `with` SKUs meet
 * the cart, leaving out what the cart holds and what `exclude` already
 * offers (the build parts), in list order. Straps, propellers and arms belong
 * to the airframe, so one of the other size is left out. The caller caps the
 * list after resolving it, so an extra that cannot be sold leaves room for the next.
 */
export function extraSuggestionSpecs(
  config: BuildsConfig,
  cart: readonly CartLine[] = [],
  exclude: readonly string[] = [],
): BuildPart[] {
  const skus = new Set(cart.map((line) => line.sku).filter(Boolean));
  const skip = new Set(exclude);
  const {airframe} = cartBuilds(config, cart.map((line) => line.sku));
  const otherSize = (sku: string) => Boolean(airframe) && ![airframe, null].includes(fitsBuild(config, sku));
  return (config.extras ?? [])
    .filter((e) => !skus.has(e.sku) && !skip.has(e.sku) && !otherSize(e.sku) && e.with.some((s) => skus.has(s)))
    .map(({sku, handle, quantity, perQuad}) => {
      const quads = Math.max(
        0,
        ...cart.filter((line) => line.sku && perQuad?.includes(line.sku)).map((line) => line.quantity ?? 1),
      );
      return {role: 'extra' as const, sku, handle, quantity: Math.min(Math.max(quantity, quads), MAX_PER_QUAD)};
    });
}

/**
 * Suggestions resolved against the catalog cards: only variants that exist
 * and can be sold right now (`sellable` applies the storefront status gate).
 */
export function resolveBuildSuggestions(
  products: readonly RootCard[],
  specs: ReadonlyArray<BuildPart>,
  sellable: (handle: string, variant: RootCardVariant) => boolean,
): BuildSuggestion[] {
  return specs.flatMap((spec) => {
    const product = products.find((p) => p.handle === spec.handle);
    const variant = product?.variants.nodes.find((v) => v.sku === spec.sku);
    return product && variant && variant.availableForSale && sellable(product.handle, variant)
      ? [{...spec, product, variant}]
      : [];
  });
}
