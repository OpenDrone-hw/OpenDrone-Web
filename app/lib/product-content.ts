/**
 * Editorial content per catalog product handle. Sourced from the real
 * product repos in iCloud (4in1ESC, 4in1ESC-30x30, OpenFC, OpenRX) -
 * NOT from the Shopify description field. Shopify owns price and
 * availability, the catalog policy owns the ship promise; this file owns
 * the story, and the two merge by handle.
 *
 * The data itself lives in `content/products/<handle>.json` and is loaded
 * below by `import.meta.glob({eager: true})`, the same way `app/lib/copy.ts`
 * loads `content/copy/*.json`. That is what makes it editable in the studio:
 * the Oxygen worker has no filesystem so the files have to be bundled rather
 * than read, and Vite tracks the glob as a real dependency, so saving a file
 * invalidates this module and hot-reloads the page. This file keeps the types
 * and the lifecycle helpers; it no longer keeps the words.
 *
 * When you add a new product: drop a `content/products/<handle>.json` named
 * after the catalog handle. Missing file = product renders with
 * `_fallback.json`.
 */

// Relative import on purpose: the node:test suites run this module without
// Vite, so the `~` alias is not available here.
import {
  isConceptHandle,
  isConceptStatus,
  statusForHandle,
  type ProductStatus as RoadmapStatus,
} from './roadmap-data.ts';
import type {CatalogAvailability} from './product-shapes.ts';
import {CAMPAIGN_CONFIRMED} from './campaign-file.ts';
import {fundingPromise} from './preorder-campaign.ts';

export type ChapterPin = {
  ref: string;
  part: string;
  cost?: string;
  /** Refdes (case-sensitive, e.g. "U2", "Card1") this pin points at on the
   *  board. Hovering/focusing the pin highlights these footprints in BoardArt,
   *  matched against `/boards/<handle>/components.json`. */
  refs?: string[];
  /** How to draw the highlight box(es). 'each' (default) outlines every refdes;
   *  'union' draws ONE box around the whole group - use for dense arrays like the
   *  bulk ceramic-cap grid where individual boxes look like noise. */
  box?: 'each' | 'union';
  /** Draw one union box PER subarray (e.g. ESC motor pads grouped by motor → 4
   *  boxes of 3 phases). `refs` stays the flat union for matching + spotlight. */
  boxGroups?: string[][];
  /** Render this pin as a single row of horizontal I/O "chips" instead of plain
   *  text - each chip highlights its own refs on hover (e.g. the FC's UART / I2C
   *  / LED / CAM / VTX / BUZZER solder-pad groups in one row). `refs` should be
   *  the union of all chips so side-grouping + connector lines still work. */
  chips?: Array<{label: string; refs: string[]}>;
};

/**
 * Physical item that ships in the box. `qty` is free text so entries
 * can read "1×" or "kit" or "set". Keep items factual - only list
 * things that genuinely ship. No speculative filler. One line per item:
 * a count and a name, no second line.
 */
/** `part`: what it is, whatever the line says. The box, guide and packing page are built from it, so `item` can be
 *  reworded and `part` stays. Never shown. `from`: the first revision whose box has it; a box of an older one does not. */
export type BoxItem = {qty?: string; part?: string; item: string; from?: string};

/**
 * Flat-lay render of everything in the box, shown beside the list.
 * Generated with `npm run gen:box-art` (scripts/in-the-box/), which writes
 * `src`, the pixel size and `v` (content hash, cache-bust); the PNG has
 * -w528/-w800/-w1024/-w1280 WebP siblings. `alt` is optional: without it
 * the page reads the box list out as the alt text. A variant's image
 * replaces the product's.
 */
export type InTheBoxImage = {
  src: string;
  alt?: string;
  width: number;
  height: number;
  v?: string;
  /** Where each list row's items sit in the image, projected from the render
   *  camera by the generator. `item` is the 0-based index into the merged
   *  list (the product's `inTheBox` then the tier's); x/y/w/h are percent of
   *  the image width/height from its top-left corner. A row can have several
   *  boxes (spare parts in two places) or none. */
  boxes?: InTheBoxRegion[];
};

/** One highlight region of an {@link InTheBoxImage}. */
export type InTheBoxRegion = {item: number; x: number; y: number; w: number; h: number};

/**
 * The beginner chapter ("What does this do?"), rendered first on the PDP.
 * Written for someone who has never built a drone: what the part IS, what
 * else a first build needs before it flies, and where it sits in the whole
 * machine. A professional scrolls past without losing anything. Absent =
 * the chapter does not render (accessories, bundles until written).
 * Keep the copy tier-neutral on lines whose tiers share one file.
 */
export type WhatIsThis = {
  /** ~100 words of plain language: what this part is and does. */
  intro: string;
  /** "Before this flies you also need": one line per missing piece.
   *  Not rendered on the PDP (2026-08-12): reserved for the planned
   *  general FPV intro page. */
  needs: string[];
  /** One line: where the part sits in the drone's signal chain. Kept as
   *  data for the studio; the chapter SHOWS the position via `chain`. */
  fit: string;
  /** Which signal-chain stage this product IS; the chapter's chain strip
   *  lights it. Stages: radio, rx, fc, esc, motors, frame. */
  chain?: 'radio' | 'rx' | 'fc' | 'esc' | 'motors' | 'frame';
  /** Optional hero-length line for the homepage walkthrough caption. When
   *  absent, the caption derives from `intro` (heroCaption below), so the
   *  hero and the PDP's What-does-this-do chapter cannot drift apart. */
  hero?: string;
};

/** DOM id of the "What does this do?" chapter on a product page. */
export const WHAT_IS_THIS_ID = 'what-is-this';

/** `/products/<handle>#what-is-this`, when the product has that chapter. */
export function whatIsThisHref(handle: string): string | undefined {
  return PRODUCT_CONTENT[handle]?.whatIsThis
    ? `/products/${handle}#${WHAT_IS_THIS_ID}`
    : undefined;
}

/**
 * The homepage hero caption for a product: `whatIsThis.hero` when set,
 * otherwise the intro's first two sentences (first one only when two run
 * past 200 characters). The hero explainers are the What-does-this-do words.
 */
export function heroCaption(handle: string): string | undefined {
  const wit = PRODUCT_CONTENT[handle]?.whatIsThis;
  if (!wit) return undefined;
  if (wit.hero) return wit.hero;
  // A sentence ends at . ! or ? followed by whitespace or the end of the
  // text, so a decimal point ("2.4 GHz") stays inside its sentence.
  const sentences = wit.intro.match(/(?:[^.!?]|[.!?](?!\s|$))+[.!?]+(?=\s|$)\s*/g);
  if (!sentences?.length) return wit.intro || undefined;
  const two = sentences.slice(0, 2).join('').trim();
  return two.length > 200 ? sentences[0].trim() : two;
}

/**
 * Downloadable asset rendered under the open-source cards. `kind` picks
 * the icon/label family; `href` can point anywhere - usually a file
 * in the product's GitHub repo (raw or releases), occasionally a
 * standalone CDN URL for heavy CAD.
 */
export type DownloadKind =
  | 'schematic'
  | 'step'
  | 'bom'
  | 'gerber'
  | 'manual'
  | 'wiring'
  | 'flash'
  | 'changelog'
  | 'sbom'
  /** EU Declaration of Conformity (GPSR/CE). Each SKU gets one `doc`
   *  download entry once CE conformity assessment closes - no files exist
   *  yet, the kind is reserved so the slot is first-class in the type. */
  | 'doc'
  | 'firmware_manifest'
  | 'other';

export type DownloadAsset = {
  kind: DownloadKind;
  label: string;
  href: string;
  note?: string;
  /** The board revision of the release (`rev3.3`), set by scripts/sync-downloads.mjs
   *  when a SKU's batches are built from more than one revision. */
  revision?: string;
  size?: string;
};

/**
 * "Complete the stack" cross-sell rendered inside the buy module. The
 * buyer clicks the offer and both SKUs go to the shop on one hand-off
 * link. Any discount is a Shopify discount applied at checkout, and it
 * discounts ONE board of the pair, never the whole pair, so copy must name
 * the discounted board. `discountPct` and `discountedHandle` are unset
 * today: nothing may advertise a percent Shopify will not apply.
 * `partners` is a list on purpose: one entry today renders as a fixed
 * line, several (e.g. a future OpenFC Pro next to OpenFC Lite) render
 * as a picker.
 */
export type StackConfig = {
  /** What the partner adds, for copy: 'flight controller', 'ESC'. */
  adds: string;
  /** Candidate partner products, by catalog handle. */
  partners: Array<{handle: string; label?: string}>;
  /** Option name matched between the two products' variants so the sizes
   *  pair up (20×20 FC with 20×20 ESC). Defaults to 'Model'. */
  matchOption?: string;
  /** Advertised discount percent. Display only: the real discount is the
   *  one configured in Shopify. Unset today. */
  discountPct?: number;
  /** Handle of the board the BXGY actually discounts (its "get Y" side).
   *  The pct is off THIS board only, not the pair. Surfaces use it to word
   *  the badge and to derive the discounted price they display. */
  discountedHandle?: string;
};

/**
 * A component of a bundle product (OpenStack et al). Each entry points
 * at an existing PDP and names the firmware that the component carries,
 * so the bundle PDP can render a "what's in the box" chapter without
 * duplicating editorial copy.
 */
export type BundleComponent = {
  title: string;
  handle: string;              // /products/<handle>
  firmware: string;            // "Betaflight", "AM32", etc.
  firmwareUrl?: string;
  blurb: string;               // one-liner used in the bundle card
};

/**
 * One tier in a product line. OpenRX (Lite/Lite-UFL/Mono/Gemini) and
 * OpenESC (20×20/30×30) are lines, not single products: the buyer picks
 * one tier on a comparison ladder that doubles as the variant selector.
 *
 * Editorial here is the source of truth for *which tiers exist and how
 * they differ*. The PDP cross-references the catalog product's option
 * values (matched by `optionAxis` name + the key of this map) to wire
 * each card to a real, purchasable variant - price, stock, add-to-cart.
 * Until those catalog variants exist the ladder still renders for preview
 * and the cart falls back to the single default variant.
 */
/** What one value of a second option axis changes inside a tier: the KV of a
 *  1604 wound for 4S versus 6S. Same row rules as the tier's own `specs`. */
export type SecondAxisContent = {
  /** Card label in a flattened picker ({@link ProductContent.flatPicker}):
   *  the whole choice on one line, `3" 6S · 2850KV`. The text before the
   *  first " · " doubles as the compact label on the pinned buy bar. */
  label?: string;
  /** Short cart and offer name of the combination, `3" 6S (1604, 2850KV)`.
   *  Replaces the tier label plus value in {@link variantDisplayName}. */
  name?: string;
  /** Replaces the tier's subtitle. */
  subtitle?: string;
  /** Replaces the tier's highlights. */
  highlights?: Array<[string, string]>;
  /** Spec deltas, merged after the tier's own `specs` and `specsExtra`. */
  specs?: Array<[string, string | null]>;
  /** Spec keys whose value at this level is a placeholder. */
  placeholders?: string[];
};

export type VariantContent = {
  /** Display name on the ladder card. Defaults to the variant key (which is
   *  what the catalog matches against); set this when the shown name should differ
   *  from the matched key (e.g. key "20×20" shown as "20×20 (mini)"). */
  label?: string;
  /** Small words under the name on its button: what tells a newcomer which one
   *  to pick (the drone size of a board, the band of a receiver). */
  note?: string;
  /** Per-tier GitHub repo, when a line splits its boards across separate repos
   *  (OpenFC-Lite vs OpenFC-Lite-Mini, OpenESC-20x20 vs OpenESC-30x30, or the
   *  four OpenRX boards). The PDP
   *  points the repo card, issues link and latest-commit card at this when the
   *  tier is selected; tiers without their own repo fall back to the product's
   *  `repoUrl`. */
  repoUrl?: string;
  /** The cells that differ between tiers, rendered as ONE dotted line under
   *  the tier name on every ladder card. Keep it to two short values: the
   *  line has to hold a single row in the hero column's 2-up grid, and the
   *  full matrix lives in the Datasheet chapter. */
  highlights: Array<[string, string]>;
  /** Extra catalog search words for this tier only ("mini" for 20x20). */
  keywords?: string[];
  /** Per-tier spec deltas merged over the shared `specs` by row key: a
   *  value replaces the base row, `null` hides it (a cost-down tier dropping
   *  a sensor), and an unknown key appends. See `mergeSpecs` in the PDP. */
  specs?: Array<[string, string | null]>;
  /** Storefront-side rows for this tier, merged after `specs` the same way.
   *  `npm run sync:specs` never touches them. */
  specsExtra?: Array<[string, string | null]>;
  /** Spec keys whose value at this tier's level (`specs` or `specsExtra`)
   *  is a placeholder awaiting the final value. Never rendered. */
  placeholders?: string[];
  /** Overrides per value of the product's second option axis
   *  ({@link ProductContent.secondAxis}), keyed by that value ("4S"). Applied
   *  on top of this tier's own layers. */
  bySecond?: Record<string, SecondAxisContent>;
  /** Box lines specific to this tier, appended to the shared inTheBox. */
  inTheBox?: BoxItem[];
  /** This tier's in-the-box render; replaces the product's. */
  inTheBoxImage?: InTheBoxImage;
  /** Per-tier layered board SVG (same shape as `teardown.boardArt`). When the
   *  ladder selects this tier the teardown swaps to this art; tiers without
   *  their own art fall back to `teardown.boardArt`. Generated by
   *  `scripts/export-board-art.mjs <kicad_pcb> <handle>` - one handle per
   *  physical PCB (see scripts/boards.config.json). */
  boardArt?: {
    src: string;
    /** KiCanvas deep-link to the board (`…/blob/<branch>/…/<board>.kicad_pcb`).
     *  Must point at a single `.kicad_pcb`/`.kicad_sch` file - KiCanvas's
     *  `?github=` param does NOT resolve a repo root, a directory, or a
     *  `.kicad_pro`. Drives the teardown "Inspect interactively" link. */
    inspectUrl?: string;
    /** KiCanvas deep-link to the root `.kicad_sch` - drives the schematic
     *  chapter's "Open schematic" link. Same single-file rule as `inspectUrl`. */
    schematicUrl?: string;
    layers?: Record<string, string>;
  };
  /** Per-tier teardown component list. Each board in a line has its own
   *  refdes layout, so the pin list + hover-highlight must follow the tier the
   *  same way `boardArt` does. When set, these override `teardown.pins` for the
   *  selected tier; tiers without their own pins fall back to `teardown.pins`.
   *  Keep the `refs` keyed to the tier's `/boards/<handle>/components.json`. */
  pins?: ChapterPin[];
  /** Per-tier exploded 3D model (same shape as `teardown.frameViewer`). The
   *  CAD analogue of `boardArt` for frames: the 3" and 5" tiers each carry
   *  their own GLB so the teardown viewer explodes the selected model. Tiers
   *  without their own model fall back to `teardown.frameViewer`. */
  frameViewer?: {src: string; inspectUrl?: string; kind?: 'frame' | 'motor'};
  /** When true the tier renders as a greyed, non-selectable "Coming soon"
   *  card: a designed model that is not yet a purchasable catalog variant.
   *  It shows on the ladder for line completeness but can't be added to cart. */
  comingSoon?: boolean;
  /** A tier that is not in production (made before, cancelled, may return).
   *  It stays selectable so its specs, board and contents can be read, but
   *  its card reads "Not in production" without a price and the buy module
   *  offers a signup tagged `notify-<product handle>-<tier>` instead. The
   *  Shopify variant stops selling on its own (inventory policy DENY). */
  paused?: boolean;
  /** OSHWA open-source-hardware certification UID for this specific tier (each
   *  certified board has its own UID, e.g. "BE000026"). The PDP renders a
   *  certification chip linking to `certification.oshwa.org/<uid>.html` for the
   *  selected tier; falls back to the product-level `oshwaUid` when unset. */
  oshwaUid?: string;
  /** True when the Shopify SKU (and option value) names a spec that is not
   *  final: the PDP then keeps the SKU off the page
   *  and out of the structured data. The SKU stays the internal ID. */
  internalSku?: boolean;
  /** The mono line under the product name while this version is picked,
   *  spec-sheet style: "RP2354, BMI270, Betaflight, 3-6S, 20x20".
   *  Published facts only; unset prints nothing. */
  subtitle?: string;
  /** Other spellings of this option value a link may carry (the visible
   *  label `5"`, `5in`). The PDP redirects them to the catalog value. */
  aliases?: string[];
  /** Per-tier plugs. They replace the product's `plugs` while this tier
   *  is picked. */
  plugs?: Plug[];
  /** Plugs that differ on an older revision, by revision and plug name. The
   *  visitor switches between the revisions; `plugs` draws the newest. */
  plugRevisions?: Record<string, Record<string, Partial<Pick<Plug, 'pins' | 'warn'>>>>;
};

export type ProductContent = {
  fileNumber: string;           // "01" etc - shown in the eyebrow
  family: string;               // Category shown next to file number
  hero: {
    line1: string;
    line2Italic: string;        // middle line rendered in gold italic
    line3: string;
    lead: string;               // subhead paragraph in mono
  };
  /** How the part goes in a build, shown as the spec row "Install"
   *  ("Solder"). Kept out of `specs` because those rows are mirrored from
   *  the board README by `npm run sync:specs`. */
  install?: string;
  firmware: {
    project: string;            // "AM32" / "Betaflight" / "ExpressLRS" / null
    projectUrl?: string;
    /** Optional project wordmark shown in the firmware chapter media slot
     *  (public path, e.g. `/logos/betaflight.svg`). Falls back to the
     *  geometric placeholder glyph when unset. */
    logo?: string;
    /** Set when the wordmark is white-on-transparent (e.g. AM32) so it gets
     *  rendered on a fixed dark tile that reads in both light and dark themes,
     *  instead of the transparent slot a multi-colour mark uses. */
    logoDark?: boolean;
  };
  repoUrl: string;
  /** Who developed this product, in the order the contributor wall lists them,
   *  by GitHub login. The first is the maintainer and their tile says so.
   *  Authored, not derived: commit counts credit whoever churned the most
   *  files, which on OpenRX put the docs ahead of the boards. Logins not in
   *  the roster are ignored; contributors not listed here follow, so a new
   *  name still appears without an edit. Unset means the API's own order. */
  credits?: string[];
  /** A "build video" for the product - the JustFPV teardown films. When set, the
   *  "Open for learning" chapter swaps its second card from the GitHub-issues
   *  bubble to a Watch card (real YouTube thumbnail + in-page lightbox player).
   *  Only products that actually have a film carry this; the rest fall back to
   *  the issues card. `title`/`channel` come from the video's oEmbed metadata. */
  video?: {id: string; title: string; channel?: string};
  teardown?: {
    pins: ChapterPin[];
    /** Optional layered SVG of the board, generated by
     *  `scripts/export-board-art.mjs <kicad_pcb> <handle>`. The component
     *  fetches `/boards/<handle>/board.svg`, inlines it, and reveals
     *  layers on scroll. Set `inspectUrl` to link out to KiCanvas's
     *  hosted viewer for users who want pan/zoom. */
    /** `layers` maps a copper-layer slug (`f`, `in1`…`in4`, `b`) to a short
     *  function blurb shown beside its name in the layer rail (e.g. "Ground
     *  plane", "Signal · 5V"). Optional - {@link BoardArt} falls back to a
     *  position-based guess (outer = signal+components, second = ground plane,
     *  middle = signal+power) when a slug is unset. */
    boardArt?: {
      src: string;
      /** KiCanvas deep-link to the `.kicad_pcb` (single file only - a repo
       *  root, directory, or `.kicad_pro` will NOT load). Teardown layers link. */
      inspectUrl?: string;
      /** KiCanvas deep-link to the root `.kicad_sch` (single file only).
       *  Schematic chapter link. */
      schematicUrl?: string;
      layers?: Record<string, string>;
    };
    /** Optional exploded 3D model - the CAD analogue of `boardArt`, for
     *  products that are an OnShape assembly rather than a KiCad board
     *  (the frame, the motors). `src` is a public Onshape assembly GLB whose
     *  direct children are the part occurrences the {@link FrameViewer}
     *  explodes; `kind: 'motor'` shows one motor of a drive assembly. Set
     *  `inspectUrl` to the public Onshape document. When present the
     *  teardown renders FrameViewer instead of BoardArt. */
    frameViewer?: {src: string; inspectUrl?: string; kind?: 'frame' | 'motor'};
  };
  /** Beginner orientation chapter. See {@link WhatIsThis}. */
  whatIsThis?: WhatIsThis;
  inTheBox: BoxItem[];          // physical items shipped
  /** In-the-box render shared by every tier. See {@link InTheBoxImage}. */
  inTheBoxImage?: InTheBoxImage;
  /** Schematic PDFs, STEP files, manuals, etc. Each SKU also carries its
   *  EU Declaration of Conformity here (kind: 'doc') once CE closes -
   *  don't add DoC entries before the signed PDF exists. */
  downloads: DownloadAsset[];
  /** Spec rows in display order. A row renders only when it is set. A
   *  value not yet on file is a placeholder named in `placeholders`. Use
   *  these row names for the common FPV rows: "Weight", "Mount", "Shaft",
   *  "Rated cells", "Max current". */
  specs: Array<[string, string]>;
  /** Storefront-side spec rows merged after the mirrored `specs` (and each
   *  tier's `specs`) with {@link mergeSpecs} rules. Rows the board README does
   *  not carry live here, so `npm run sync:specs` leaves them alone. */
  specsExtra?: Array<[string, string | null]>;
  /** One line above the spec table when the specs are not final yet. */
  specsNote?: string;
  /** Spec keys whose product-level value (`specs` or `specsExtra`) is a
   *  placeholder awaiting the final value. Never rendered; listed by
   *  `npm run specs:placeholders`. */
  placeholders?: string[];
  /** Extra words the catalog search matches for this product, the terms FPV
   *  buyers type that the name does not carry ("stack", "4in1"). */
  keywords?: string[];
  /** When set, the PDP renders a comparison-ladder selector. `optionAxis`
   *  is the catalog option NAME that carries the line's variants
   *  (standardised to "Model"); `variants` is keyed by the option VALUE. See
   *  {@link VariantContent}. */
  optionAxis?: string;
  /** A second catalog option NAME ("Cells") on top of `optionAxis`. The
   *  ladder still owns the first axis; the buy module's option pills offer
   *  this one, in the order of `secondOrder`. Each tier's `bySecond` carries
   *  what a value changes. */
  secondAxis?: string;
  /** Display order of the second axis values, left to right. */
  secondOrder?: string[];
  /** Offer the two option axes as ONE row of cards, one per tier and second
   *  value (tier order, then `secondOrder`), instead of the ladder plus a
   *  second picker. Needs `optionAxis`, `secondAxis` and a `label` on every
   *  `bySecond` entry. UI only: the catalog options stay as they are. */
  flatPicker?: boolean;
  variants?: Record<string, VariantContent>;
  /** OSHWA certification UID for a single-board product (no per-tier split).
   *  Lines whose tiers each carry their own UID set it on the variant instead. */
  oshwaUid?: string;
  stack?: StackConfig;          // FC/ESC pairing offered on the catalog cards
  bundle?: {                    // when set, the PDP renders as a bundle
    components: BundleComponent[];
  };
  /** Per-product coming-soon override. Unset = follow the global
   *  PUBLIC_COMING_SOON flag. `false` unlocks this SKU for sale while the
   *  global flag is still on; `true` keeps teasing it after the flag drops.
   *  Superseded by `status`; kept while existing callers migrate. */
  comingSoon?: boolean;
  /** Lifecycle status. 'idea': a published concept with no hardware yet -
   *  not purchasable, the PDP invites people to help design it.
   *  'development': designed, launch pending - notify-at-launch signup
   *  (the classic coming-soon UX). 'preorder': purchasable at full price
   *  ahead of stock; the order ships when the batch lands (the buy module
   *  shows the ship promise and the whole order is held until every line
   *  is on hand).
   *  Rendered as 'development' while the global PUBLIC_COMING_SOON flag
   *  is on. 'live': purchasable; the catalog's availability decides in
   *  stock vs sold out. Unset = the catalog's availability when the shop
   *  carries the product, else the global PUBLIC_COMING_SOON flag
   *  ('development' while set, 'live' once cleared), or the legacy
   *  `comingSoon` boolean when present. */
  status?: ProductStatus;
  /** The product's name where a page names it without the catalog at hand:
   *  "OpenFC Lite" in "Ships with the OpenFC Lite batch". */
  name?: string;
  /** The product line in a list of lines: "FC", "ESC", "RX", "frames".
   *  Copy reads it through `app/lib/sales-model.ts` ("FC and ESC"). */
  lineName?: string;
  /** The Shopify SKUs of this product. `app/lib/sales-model.ts` maps every
   *  SKU in `content/preorders.json` to its product through this list. */
  skus?: string[];
  /** Set to false to omit open-hardware licence and contributor sections. */
  editorial?: boolean;
  /** One line shown next to the status on the PDP buy module: "Restock
   *  expected late August", "First prototypes at the mill". Free text,
   *  keep it current fact only. */
  statusNote?: string;
  /** What one unit of the price buys, printed after the price on the PDP
   *  and the cards: "per motor" for a product sold singly that buyers
   *  expect in sets of four. Unset prints nothing. */
  priceUnit?: string;
  /** The product images are CAD renders, not photos: cards and the
   *  gallery set them on the paper tone of the board photos and label them
   *  "Render". */
  imagesAreRenders?: boolean;
  /** Units one build uses, when the product is sold singly (4 motors per
   *  quad). The PDP starts the quantity there and the cart says so when a
   *  line is not a whole set. */
  setOf?: number;
  /** The mono line under the product name, for a product without
   *  versions or as the default for versions without their own. */
  subtitle?: string;
  /** The heading in the board's README that lists every pad and port ("connectors"). */
  padsAnchor?: string;
  /** Plugs, solder-pad groups and power rails drawn under the spec
   *  table, pin order checked against the board schematic. Not part of the
   *  README-mirrored `specs`. */
  plugs?: Plug[];
};

/** What a pin carries; sets its colour in the plug drawing. */
export type PlugPinKind = 'power' | 'ground' | 'signal' | 'motor' | 'nc';

/** One contact, numbered by position, pin 1 first. */
export type PlugPin = {
  /** Short silkscreen-style label under the pin: "VBAT", "GND", "M1". */
  label: string;
  kind: PlugPinKind;
  /** The full name, shown as the pin's tooltip: "Battery voltage". */
  title?: string;
  /** Take this wire out of the cable when a receiver is fitted. */
  cut?: boolean;
};

/** One regulated output of an on-board supply. */
export type PlugRail = {
  voltage: string;
  /** "switchable", "always-on". */
  mode: string;
  current: string;
};

/**
 * One entry of the plug drawings: a JST-SH plug (`pins` in pin order) or a
 * set of power rails (`rails`).
 */
export type Plug = {
  name: string;
  kind: 'jst-sh' | 'rail';
  pins?: PlugPin[];
  rails?: PlugRail[];
  /** One short warning in the card's corner: "Not for a GPS". */
  warn?: string;
};

export const PLUG_KINDS: ReadonlyArray<Plug['kind']> = ['jst-sh', 'rail'];
export const PLUG_PIN_KINDS: readonly PlugPinKind[] = ['power', 'ground', 'signal', 'motor', 'nc'];

/*
 * Provenance and open items.
 *
 * These notes used to sit as comments next to the values they describe. JSON
 * carries no comments, so they live here. Verify a note against the design
 * files before trusting it, and update it when you edit `content/products/`.
 *
 * All products
 * - `specs` is a buyer-facing summary, deliberately not a BOM: no part
 *   numbers, no build targets. The teardown viewer and the repo carry those.
 * - The shared `specs` list holds the default tier's value for every row a
 *   tier later replaces, purely so the merged table keeps this row order. The
 *   active tier's value always wins.
 * - Pin `refs` are case-sensitive refdes keyed to the
 *   `/boards/<handle>/components.json` of the board that tier renders.
 *
 * openesc
 * - Base `teardown.pins` are the 20x20 board; the 30x30 tier overrides them,
 *   keyed to /boards/openesc-30x30/components.json.
 * - Motor pads draw one union box per motor: 3 phases, 2 pads each.
 * - Battery pads are the two big PTH lugs. CSA+ is the post-shunt B+
 *   terminal, GND_1 the B- terminal, +BATT the raw pre-shunt rail tap. The
 *   four corner mounting holes are NOT battery pads (an old, wrong highlight).
 * - Signal pads: CURR is the current-sense output, M1-M4 per-motor telemetry,
 *   GND_2 the small signal-row ground. Not the +BATT rail, not the CSA+ lug.
 * - 30x30 MOSFETs sit 10 on the front and 14 on the back. All 24 are listed;
 *   the viewer shows each side's subset on its own face.
 * - Specs come from the OpenESC repos (KiCad files + production BOMs). Field
 *   order follows FPV retail convention: firmware,
 *   current, input, protocol, silicon, sensing, connector, physical. Weight
 *   rows land once boards are weighed.
 * - The stack BXGY discounts the ESC itself when the FC joins the cart.
 * - Launching with 20x20 and 30x30. Pro (higher-current) variants land later
 *   as further values on the same "Model" axis.
 * - Downloads mirror the latest GitHub release assets (scripts/sync-downloads.mjs).
 *
 * openfc-lite
 * - The shipping cost-down flight controller: one design, two mount sizes
 *   sharing nearly the whole BOM. The catalog product (handle
 *   `openfc-lite`, Model "20x20"/"30x30") is the one that sells; the old
 *   `openfc` is a concept page only.
 * - `boardArt` is supplied per variant, so the layer reveal follows the ladder.
 * - Buck pins use one enlarged box per region, IC plus inductor plus in/out
 *   caps, so it reads as the whole buck rather than just the chip.
 * - The 20x20 (Mini) is its own repo and its own refdes layout: RP2354A
 *   QFN-60, no op-amp in the OSD front end.
 * - Specs come from the OpenFC-Lite / OpenFC-Lite-Mini repos (KiCad files and
 *   production BOMs). The IMU is BMI270.
 * - The stack BXGY discounts the added ESC, not this FC and not the pair.
 * - Downloads mirror the latest GitHub release assets (scripts/sync-downloads.mjs).
 *
 * openrx
 * - Base `teardown.pins` match the Lite tier; every variant overrides them.
 *   The Wi-Fi antenna and the ELRS link antenna are SEPARATE: AE1 is on the
 *   /WIFI net to the ESP32-C3, the link path is AE2 or U.FL.
 * - Downloads mirror the latest GitHub release assets (scripts/sync-downloads.mjs);
 *   Lite and Gemini are not sold and get none.
 * - Specs come from the four OpenRX board repos (KiCad boards, release BOMs
 *   and firmware target JSON): bands rather than radio part
 *   numbers, no flash targets.
 *
 * openframe
 * - Material and thicknesses follow the OpenFrame repos;
 *   the weights are placeholders.
 * - OpenFrame-3F and OpenFrame-5F are public. Each size carries its own
 *   variant `repoUrl`; the product-level `repoUrl` is the 5 inch repository.
 * - Downloads are hand-written: the frames have no release asset for the
 *   current revision, so each links the per-part STEP folder on main.
 */

/** Minimal structural view of the two `node:fs` calls the disk fallback uses. */
type NodeFs = {
  readdirSync(dir: URL): string[];
  readFileSync(file: URL, encoding: 'utf8'): string;
};

/** One loaded `content/products/*.json`, as the glob hands it over. */
type ProductFile = {default: ProductContent};

/** `_fallback.json` holds {@link PRODUCT_CONTENT_FALLBACK}, not a product. */
const FALLBACK_HANDLE = '_fallback';

// Path of the content directory relative to this module, assembled rather
// than written as a literal: Vite rewrites `new URL('<literal>',
// import.meta.url)` into an asset reference, which is not what we want here.
const CONTENT_DIR = ['..', '..', 'content', 'products', ''].join('/');

/**
 * Bundler-free fallback so the node:test suites can import this module: they
 * run the TypeScript directly, with no Vite and so no `import.meta.glob`.
 * `node:fs` is reached through `process.getBuiltinModule` instead of an import
 * statement so that no bundler ever sees a Node builtin in the module graph.
 * In the worker build this branch is dead, because `import.meta.env` is always
 * truthy there, and both paths read the same files, so both see the same data.
 */
function readProductsFromDisk(): Record<string, ProductFile> {
  const fs = (
    globalThis as unknown as {
      process?: {getBuiltinModule?: (id: string) => NodeFs};
    }
  ).process?.getBuiltinModule?.('node:fs');
  if (!fs) return {};
  const dir = new URL(CONTENT_DIR, import.meta.url);
  const files: Record<string, ProductFile> = {};
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    files[`/content/products/${name}`] = {
      // ts-reset types JSON.parse as unknown; the shape is asserted by
      // app/lib/product-content.test.ts, which is what this branch exists for.
      default: JSON.parse(
        fs.readFileSync(new URL(name, dir), 'utf8'),
      ) as ProductContent,
    };
  }
  return files;
}

// Absolute-from-repo-root glob. `content/` sits outside `app/`, so the `~`
// alias cannot reach it; Vite resolves a leading slash against the project
// root. Guarded on `import.meta.env` exactly as `app/lib/copy.ts` is.
const FILES: Record<string, ProductFile> = import.meta.env
  ? import.meta.glob<ProductFile>('/content/products/*.json', {eager: true})
  : readProductsFromDisk();

/** `/content/products/openesc.json` -> `openesc` */
function handleOf(filePath: string): string {
  return filePath.slice(filePath.lastIndexOf('/') + 1, -'.json'.length);
}

const LOADED: Array<[string, ProductContent]> = [];
let loadedFallback: ProductContent | undefined;
for (const [filePath, mod] of Object.entries(FILES)) {
  const handle = handleOf(filePath);
  if (handle === FALLBACK_HANDLE) {
    loadedFallback = mod.default;
  } else if (handle) {
    LOADED.push([handle, mod.default]);
  }
}

/**
 * Ordered by `fileNumber`, the number the PDP prints in its eyebrow and the
 * order the line-up reads in. Glob keys come back alphabetical by path, which
 * would put OpenFrame (04) ahead of OpenRX (03); products without a number
 * sort last. Handle breaks ties so the order never depends on the filesystem.
 */
LOADED.sort(([handleA, a], [handleB, b]) => {
  if (a.fileNumber !== b.fileNumber) return a.fileNumber < b.fileNumber ? -1 : 1;
  if (handleA !== handleB) return handleA < handleB ? -1 : 1;
  return 0;
});

export const PRODUCT_CONTENT: Record<string, ProductContent> =
  Object.fromEntries(LOADED);

/**
 * The name a buyer sees for one variant (option value) of a product: the
 * variant's content `label` when set, else the value itself. The Shopify
 * option value stays the key for links and the cart; only the shown text
 * changes. OpenMotor's value "2306" is shown as 5" (2306).
 */
export function variantDisplayName(handle: string | null | undefined, value: string): string {
  if (!handle) return shopSize(value);
  const variants = PRODUCT_CONTENT[handle]?.variants;
  const direct = variants?.[value]?.label;
  if (direct) return shopSize(direct);
  // Shopify joins a two-axis variant's values: "1604 / 6S". The first axis
  // keeps its label, the rest follows as written.
  const [first, ...rest] = value.split(' / ');
  const combined = rest.length ? variants?.[first]?.bySecond?.[rest.join(' / ')]?.name : undefined;
  if (combined) return shopSize(combined);
  const label = rest.length ? variants?.[first]?.label : undefined;
  return shopSize(label ? [label, ...rest].join(' ') : value);
}

/** A size as FPV shops write it: "20x20", not "20×20". */
export function shopSize(name: string): string {
  return name.replace(/(\d)\s*×\s*(\d)/g, '$1x$2');
}

/** A cart line's name as the buyer reads it: the product title plus the
 *  variant's display name, never a bare option value. */
export function lineDisplayName(handle: string | null | undefined, title: string, variantTitle: string | null | undefined): string {
  return variantTitle && variantTitle !== 'Default Title'
    ? `${title} ${variantDisplayName(handle, variantTitle)}`
    : title;
}

/** Units one build uses for a product sold singly (4 motors), or null. */
export function setSize(handle: string | null | undefined): number | null {
  if (!handle) return null;
  const n = PRODUCT_CONTENT[handle]?.setOf;
  return n && n > 1 ? n : null;
}

/** The other names of each option value of a product or accessory. */
function valueAliases(handle: string): Record<string, string[] | undefined> {
  return (
    ACCESSORY_SPECS[handle]?.aliases ??
    Object.fromEntries(Object.entries(PRODUCT_CONTENT[handle]?.variants ?? {}).map(([k, v]) => [k, v.aliases]))
  );
}

/**
 * The catalog option value a link means, when it carries an alias
 * (`?Model=5"` or the retired `?Model=2207` for the value `2306`). Case, spaces and inch marks are
 * ignored. An accessory's aliases are in `content/accessories.json`. Null when the value is already
 * canonical or unknown.
 */
export function canonicalOptionValue(
  handle: string | null | undefined,
  value: string | null | undefined,
): string | null {
  if (!handle || !value) return null;
  const names = valueAliases(handle);
  if (value in names) return null;
  const norm = (v: string) => v.toLowerCase().replace(/["”″\s-]|inch|in$/g, '');
  const wanted = norm(value);
  for (const [key, aliases] of Object.entries(names)) {
    if (norm(key) === wanted) return key;
    if (aliases?.some((a) => norm(a) === wanted)) return key;
  }
  return null;
}

/** Every name of an option value: as given, as the content names it, then its other names. */
export function optionValueNames(handle: string | null | undefined, value: string): string[] {
  const current = currentVariantName(handle, value);
  return [...new Set([value, current, ...((handle && valueAliases(handle)[current]) || [])])];
}

/**
 * An option value or variant title as the content names it: `5" Freestyle` is
 * "5F", `Arm / 3"` is "Arm / 3F". Applied where a name enters the site (the
 * catalog, a cart line, an order, a review), so a value renamed in Shopify
 * reads and links the same before and after the rename.
 */
export function currentVariantName(handle: string | null | undefined, name: string): string {
  return name.split(' / ').map((part) => canonicalOptionValue(handle, part) ?? part).join(' / ');
}

/**
 * {@link currentVariantName} for an order line, which carries the SKU and not
 * the handle. The app's order history has no SKU either: there the product
 * title names the product.
 */
export function orderVariantName(sku: string | null | undefined, name: string, title?: string | null): string {
  const slug = title?.trim().toLowerCase().replace(/\s+/g, '-');
  const products: Record<string, {skus?: string[]; title?: string}> = {...ACCESSORY_SPECS, ...PRODUCT_CONTENT};
  const handle =
    Object.keys(products).find((h) => sku && products[h].skus?.includes(sku)) ??
    Object.keys(products).find((h) => title && (h === slug || products[h].title === title.trim()));
  return currentVariantName(handle, name);
}

/**
 * Merge a variant's spec overrides into the product's base spec table,
 * matched by row key. A delta value of `null` hides the base row; a value
 * replaces the base row in place; an unknown key appends.
 */
export function mergeSpecs(
  base: Array<[string, string]>,
  overrides?: Array<[string, string | null]>,
): Array<[string, string]> {
  if (!overrides?.length) return base;
  const out: Array<[string, string]> = base.map(([k, v]) => [k, v]);
  for (const [k, v] of overrides) {
    const idx = out.findIndex(([bk]) => bk === k);
    if (v === null) {
      if (idx !== -1) out.splice(idx, 1);
    } else if (idx !== -1) {
      out[idx] = [k, v];
    } else {
      out.push([k, v]);
    }
  }
  return out;
}

/** Row names as a spec sheet shows them. The mirrored data keeps the
 *  board README names. */
const SPEC_LABELS: Readonly<Record<string, string>> = {
  IMU: 'Gyro',
  'General-purpose I/O': 'GPIO',
  Dimensions: 'Size',
  'Dimensions, rev3.3': 'Size, rev3.3',
  'Current sense': 'Current sensor',
  'ESC protocol': 'Protocol',
  Band: 'Frequency',
};

/** Rows the spec sheet leaves out: covered by Pinout or not a spec. */
const SPEC_HIDDEN = new Set(['Barometer', 'Frame fit', 'FC connector', 'Connectors']);

/** Row order. Rows not listed keep their data order, before Mounting. */
const SPEC_ORDER = [
  'MCU',
  'Gyro',
  'Firmware',
  'ELRS version',
  'Input',
  'Continuous',
  'Burst',
  'BEC',
  'UARTs',
  'GPIO',
  'Protocol',
  'Telemetry',
  'MOSFETs',
  'RX',
  'OSD',
  'Analog VTX control',
  'Blackbox',
  'Current sensor',
  'USB',
  'Frequency',
  'Radio',
  'Antenna',
  'Telemetry power',
  'Flashing',
  'Mounting',
  'Size',
  'Size, rev3.3',
  'PCB',
  'Install',
  'Weight',
];

/**
 * A mirrored spec value in spec-sheet form: "3–6S LiPo (9.0–25.2 V)" is
 * "3-6S", "20 × 20 mm, 3.0 mm holes" with M2 grommets in the box is
 * "20x20, M2". A value no rule matches shows as written.
 */
export function terseSpecValue(
  label: string,
  value: string,
  box: readonly BoxItem[] = [],
): string {
  let v = value
    .replace(/(\d)\s*×\s*(\d)/g, '$1x$2')
    .replace(/(\d)×(?=\s)/g, '$1x')
    .replace(/(\d)[–-](?=\d)/g, '$1-')
    .replace(/(\d) ([AV])\b/g, '$1$2')
    .replace(/\bbidirectional\b/g, 'bidir')
    .replace(/DShot, bidir/g, 'bidir DShot')
    .replace(/^External, /, '')
    .replace(/ and /g, ' + ')
    .replace(/ or /g, ', ');
  if (label === 'Input') v = v.replace(/\s*LiPo\b\s*(\([^)]*\))?/, '');
  if (label === 'MCU') v = v.replace(/^(.+), one per motor$/, '4x $1');
  if (label === 'Current sensor') v = v.replace(/^On-board, (\d+A)$/, '0-$1');
  if (label === 'GPIO') v = v.replace(/^(\d+) PWM-capable pins.*$/, '$1x PWM');
  if (label === 'PCB') v = v.replace(/ copper$/, '');
  if (label === 'BEC') {
    v = v.replace(/^(\d+V) switchable \+ (\d+V) always-on, ([\d.]+A)$/, '$2 + $1, $3');
  }
  if (label === 'Mounting') {
    const grommet = box.find((b) => /grommet/i.test(b.item));
    const screw = grommet ? /\b(M\d)\b/.exec(grommet.item)?.[1] : undefined;
    v = v.replace(/^([\d.]+x[\d.]+) mm, [\d.]+ mm holes$/, screw ? `$1, ${screw}` : '$1');
  }
  return v;
}

export type SpecSheetRow = {
  /** Row key in the data, for studio edit tags. */
  key: string;
  label: string;
  /** One value per column; null where that column has no value. */
  values: Array<string | null>;
  /** Where each value lives in the product JSON (`specs.3`,
   *  `variants.20×20.specsExtra.0`), for studio edit tags. */
  paths: Array<string | null>;
};

type SpecLayer = {rows?: Array<[string, string | null]>; path: string};

/** The spec layers of one column, lowest first. `second` is the selected
 *  value of the second option axis, when the product has one. */
function specLayers(
  content: Pick<ProductContent, 'specs' | 'specsExtra' | 'variants'>,
  column: string,
  second?: string,
): SpecLayer[] {
  const variant = column ? content.variants?.[column] : undefined;
  return [
    {rows: content.specs, path: 'specs'},
    {rows: variant?.specs, path: `variants.${column}.specs`},
    {rows: content.specsExtra, path: 'specsExtra'},
    {rows: variant?.specsExtra, path: `variants.${column}.specsExtra`},
    {
      rows: second ? variant?.bySecond?.[second]?.specs : undefined,
      path: `variants.${column}.bySecond.${second}.specs`,
    },
  ];
}

/** One column's spec table: mirrored rows, tier deltas, then storefront rows. */
export function columnSpecs(
  content: Pick<ProductContent, 'specs' | 'specsExtra' | 'variants'>,
  column: string,
  second?: string,
): Array<[string, string]> {
  return specLayers(content, column, second).reduce(
    (table, layer) => mergeSpecs(table, layer.rows),
    [] as Array<[string, string]>,
  );
}

/** The JSON path of the value a column shows for `key`, or null. */
function specPath(
  content: Pick<ProductContent, 'specs' | 'specsExtra' | 'variants'>,
  column: string,
  key: string,
  second?: string,
): string | null {
  for (const layer of specLayers(content, column, second).reverse()) {
    const i = layer.rows?.findIndex(([k, v]) => k === key && v !== null) ?? -1;
    if (i >= 0) return `${layer.path}.${i}`;
  }
  return null;
}

/**
 * Whether a column's value for `key` is a placeholder: the tier's
 * `placeholders` decide when the tier's own layers set the key, the
 * product's `placeholders` otherwise.
 */
export function isPlaceholderSpec(
  content: Pick<ProductContent, 'specs' | 'specsExtra' | 'variants' | 'placeholders'>,
  column: string,
  key: string,
  second?: string,
): boolean {
  const path = specPath(content, column, key, second);
  if (!path) return false;
  if (path.includes('.bySecond.')) {
    return second
      ? (content.variants?.[column]?.bySecond?.[second]?.placeholders?.includes(key) ?? false)
      : false;
  }
  if (path.startsWith('variants.')) {
    return content.variants?.[column]?.placeholders?.includes(key) ?? false;
  }
  return content.placeholders?.includes(key) ?? false;
}

/**
 * The product's spec table as a sheet: one column per variant (one column
 * without variants), rows renamed, ordered and tersed for display. Only
 * rows with at least one value render.
 */
export function specSheet(
  content: Pick<ProductContent, 'specs' | 'specsExtra' | 'inTheBox' | 'variants' | 'install' | 'placeholders'>,
  second?: string,
): {columns: string[]; rows: SpecSheetRow[]} {
  const keys = Object.keys(content.variants ?? {});
  const columns = keys.length > 1 ? keys : [keys[0] ?? ''];
  const tables = columns.map((k) => {
    const variant = k ? content.variants?.[k] : undefined;
    const box = [...content.inTheBox, ...(variant?.inTheBox ?? [])];
    const table = new Map(columnSpecs(content, k, second));
    if (content.install) table.set('Install', content.install);
    return {table, box};
  });
  const order: string[] = [];
  for (const {table} of tables) for (const key of table.keys()) if (!order.includes(key)) order.push(key);
  const mountAt = SPEC_ORDER.indexOf('Mounting');
  const rank = (label: string) => {
    const i = SPEC_ORDER.indexOf(label);
    return i === -1 ? mountAt - 0.5 : i;
  };
  const rows = order
    .filter((key) => !SPEC_HIDDEN.has(key))
    .map((key): SpecSheetRow => {
      const label = SPEC_LABELS[key] ?? key;
      const raw = tables.map(({table}) => {
        const value = table.get(key);
        return value && !/^none$/i.test(value.trim()) ? value : null;
      });
      // A placeholder is not a measured value: it shows marked as an estimate.
      const values = raw.map((value, i) =>
        value === null
          ? null
          : terseSpecValue(label, value, tables[i].box) +
            (isPlaceholderSpec(content, columns[i], key, second) ? ' (est.)' : ''),
      );
      const paths = raw.map((value, i) =>
        value === null ? null : specPath(content, columns[i], key, second),
      );
      return {key, label, values, paths};
    })
    .filter((row) => row.values.some((v) => v !== null));
  // Stable sort: equal ranks keep data order.
  const sorted = rows
    .map((row, i) => ({row, i}))
    .sort((a, b) => rank(a.row.label) - rank(b.row.label) || a.i - b.i)
    .map(({row}) => row);
  return {columns, rows: sorted};
}

/**
 * A ship promise as one short line for a cart row or a dialog row. A
 * funding-target promise (`pendingShips` in `content/preorders.json`,
 * "ships by <shipsBy> if the target is reached by <endsOn>, otherwise ...")
 * becomes a label plus "ships by <shipsBy> if reached", both dates taken
 * from the promise itself; a dated promise ("ships late November 2026")
 * keeps its words.
 */
export type ShortShipPromise = {kind: 'target' | 'date'; label: string | null; text: string};

/**
 * `kind: 'target'` is a unit of a pre-order batch,
 * `date` anything with its own date or stock on hand. A confirmed campaign
 * (`CAMPAIGN_CONFIRMED`) has no condition: its promise, and the one an order
 * placed before the confirmation carries, both read "ships by <shipsBy>".
 */
export function shortShipPromise(
  promise: string | null | undefined,
  confirmed: boolean = CAMPAIGN_CONFIRMED,
): ShortShipPromise | null {
  const text = promise?.trim();
  if (!text) return null;
  const funding = fundingPromise(text);
  if (funding) {
    return funding.conditional && !confirmed
      ? {kind: 'target', label: 'Funding target', text: `ships by ${funding.latestShip} if reached`}
      : {kind: 'target', label: null, text: `ships by ${funding.latestShip}`};
  }
  if (/after its target/i.test(text)) return {kind: 'target', label: 'Funding target', text: 'ships after its target is reached'};
  return {kind: 'date', label: null, text: text.charAt(0).toUpperCase() + text.slice(1)};
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/**
 * The month and year of a dated ship promise, short: "ships late November
 * 2026" gives "Nov 2026". Null when the promise names no month and year.
 */
export function shipMonth(promise: string | null | undefined): string | null {
  const m = /\b([A-Z][a-z]+) (\d{4})\b/.exec(promise ?? '');
  if (!m || !MONTHS.includes(m[1])) return null;
  return `${m[1].slice(0, 3)} ${m[2]}`;
}

/** Whether a variant's SKU stays off customer-facing pages. See
 *  {@link VariantContent.internalSku}. */
export function isInternalSku(handle: string | null | undefined, value: string | null | undefined): boolean {
  if (!handle || !value) return false;
  return PRODUCT_CONTENT[handle]?.variants?.[value]?.internalSku === true;
}

/** Product lifecycle. See {@link ProductContent.status}. */
export type ProductStatus = 'idea' | 'development' | 'preorder' | 'live';

/**
 * Whether a status puts a price and an add-to-cart on the page. 'live'
 * ships from stock; 'preorder' takes the order now and ships later. Every
 * "can this be bought" decision goes through here, never `=== 'live'`.
 */
export function isPurchasableStatus(status: ProductStatus): boolean {
  return status === 'live' || status === 'preorder';
}

/**
 * Whether the content file declares a status that sells ('preorder' or
 * 'live'). Such a product is a product page, not a concept, whatever its
 * roadmap word says: the frame is 'in-progress' on the roadmap while it
 * takes pre-orders. The roadmap word stays on the chip as display
 * vocabulary; only the concept gate (plate, listings, feeds) is lifted.
 */
export function hasExplicitPurchasableStatus(
  handle: string | null | undefined,
): boolean {
  const s = handle ? PRODUCT_CONTENT[handle]?.status : undefined;
  return s !== undefined && isPurchasableStatus(s);
}

/**
 * A resold part with no editorial file (antenna, strap, spare parts) stays
 * out of the catalog grid and the Related strip while none of its variants
 * can be bought, or once it is no longer sold (`paused` in
 * `content/accessories.json`): a launched store does not lead with sold-out
 * placeholders. Editorial products stay listed when sold out, with their badge.
 */
export function hiddenWhileSoldOut(p: {
  handle: string;
  variants: {nodes: Array<{availableForSale: boolean}>};
}): boolean {
  return !PRODUCT_CONTENT[p.handle] && (pausedAccessory(p.handle) !== null || !p.variants.nodes.some((v) => v.availableForSale));
}

/**
 * The concept gate for a handle with a resolved roadmap word (client
 * surfaces, which hold the root loader's live map): planned / in-progress
 * hides the product from listings and shows the plate, unless the content
 * file declares a purchasable status. See {@link hasExplicitPurchasableStatus}.
 */
export function isConceptFor(
  handle: string | null | undefined,
  roadmapWord: RoadmapStatus | null | undefined,
): boolean {
  return isConceptStatus(roadmapWord) && !hasExplicitPurchasableStatus(handle);
}

/**
 * The same gate for server loaders that carry the fetched topic flags
 * (feeds), resolving the roadmap word itself.
 */
export function isConceptProduct(
  handle: string,
  flags: Record<string, RoadmapStatus> = {},
): boolean {
  return isConceptHandle(handle, flags) && !hasExplicitPurchasableStatus(handle);
}

/**
 * Whether ANY content file declares a pre-order product. Guards the
 * pre-order stamping in the cart action so a shop without pre-orders pays
 * nothing for the feature.
 */
export function anyPreorderProducts(): boolean {
  return Object.values(PRODUCT_CONTENT).some((c) => c.status === 'preorder');
}

/**
 * The roadmap's five-stage vocabulary collapsed to the page tri-state:
 * launched and beta sell, alpha and in-progress present a locked page,
 * planned presents the concept plate. Undefined for handles that are not
 * on the roadmap (accessories).
 */
export function roadmapTriState(
  handle: string,
  flags: Record<string, RoadmapStatus> = {},
): ProductStatus | undefined {
  const s = statusForHandle(handle, flags);
  if (!s) return undefined;
  if (s === 'launched' || s === 'beta') return 'live';
  if (s === 'planned') return 'idea';
  return 'development';
}

/**
 * Resolve a product's lifecycle status.
 *
 * Precedence: an explicit per-product `status` in content JSON (the manual
 * kill-switch) > the legacy `comingSoon` boolean > the ROADMAP status (the
 * `status-*` GitHub topic over the static list - pass `flags` from
 * fetchStatusFlags* where the caller can) > the global flag.
 *
 * The roadmap status is the truth in BOTH directions: status-beta means
 * the price is on the page and the board can be ordered (the catalog's
 * availability permitting), whatever PUBLIC_COMING_SOON says; status-alpha means the
 * waitlist, even on an open shop. The topics are admin-only on the repos,
 * so "flip to beta" is a deliberate release act by a maintainer, and the
 * global flag remains only the default for products with no roadmap entry
 * (accessories) plus the per-product JSON kill-switch above it.
 *
 * The one exception to "explicit status wins": 'preorder' only opens once
 * the shop itself is open (global flag off). Until then it renders as
 * 'development', so a pre-order status can sit in the content files
 * before launch day without taking orders on the production site.
 *
 * `availability` is the catalog's word for the product: the SKU's sale
 * policy, denied by Shopify's availableForSale. The catalog decides which
 * products are orderable, so it sits above the roadmap topic and the
 * global default. It does NOT outrank the two switches above it: a local
 * 'idea' or 'development' status is the storefront saying the product is
 * not for sale at all, and PUBLIC_COMING_SOON is the kill switch, so a
 * product the catalog calls in stock before launch day still renders as
 * coming soon.
 */
export function resolveStatus(
  handle: string | null | undefined,
  globalFlag: boolean,
  flags: Record<string, RoadmapStatus> = {},
  availability?: CatalogAvailability,
  content: ProductContent | undefined = handle ? PRODUCT_CONTENT[handle] : undefined,
): ProductStatus {
  if (content?.status === 'idea' || content?.status === 'development') {
    return content.status;
  }
  if (content?.status === 'live') return 'live';
  if (availability) {
    if (globalFlag) return 'development';
    return availability === 'preorder' ? 'preorder' : 'live';
  }
  if (content?.status === 'preorder') {
    return globalFlag ? 'development' : 'preorder';
  }
  if (content?.status) return content.status;
  if (content?.comingSoon !== undefined) {
    return content.comingSoon ? 'development' : 'live';
  }
  const fromRoadmap = handle ? roadmapTriState(handle, flags) : undefined;
  if (fromRoadmap) return fromRoadmap;
  return globalFlag ? 'development' : 'live';
}

/**
 * Whether a product renders as not-yet-purchasable (no prices, no
 * add-to-cart). True for both 'idea' and 'development'; the buy module
 * differentiates the two via {@link resolveStatus}. 'preorder' is
 * purchasable, so it is NOT coming soon.
 */
export function isComingSoon(
  handle: string | null | undefined,
  globalFlag: boolean,
  flags: Record<string, RoadmapStatus> = {},
  availability?: CatalogAvailability,
): boolean {
  return !isPurchasableStatus(
    resolveStatus(handle, globalFlag, flags, availability),
  );
}

/**
 * Fallback when a handle has no editorial content yet. Edited as
 * `content/products/_fallback.json`; the literal below is only reached if that
 * file is deleted, and is deliberately blank rather than a second copy of it.
 */
export const PRODUCT_CONTENT_FALLBACK: ProductContent = loadedFallback ?? {
  fileNumber: '',
  family: '',
  hero: {line1: '', line2Italic: '', line3: '', lead: ''},
  firmware: {project: ''},
  repoUrl: '',
  inTheBox: [],
  downloads: [],
  specs: [],
};

/** Spec rows for a product with no editorial file (an accessory), from
 *  `content/accessories.json`, keyed by catalog handle. */
export type AccessorySpecs = {
  /** The product's title and SKUs in the shop, so an order line that names no
   *  handle finds the entry (`orderVariantName`). */
  title?: string;
  skus?: string[];
  /** The spec line under the name on the product page. */
  subtitle?: string;
  specs: Array<[string, string]>;
  /** Spec keys whose value is a placeholder. Never rendered. */
  placeholders?: string[];
  /** Other names per option value, as `VariantContent.aliases`. */
  aliases?: Record<string, string[]>;
  /** Words the search finds it by, as `ProductContent.keywords`. */
  keywords?: string[];
  /** The page's meta description when Shopify's text is under 70
   *  characters, too short for a search result. */
  metaDescription?: string;
  /** No longer sold (a resold part we stopped stocking). Its page stays
   *  readable and reads "No longer sold" with a link to `replacedBy`; it is
   *  left out of listings, cart extras and compatibility swaps. */
  paused?: boolean;
  /** The set that ships in its place, for orders that already hold it. */
  replacedBy?: {handle: string; sku: string; name: string};
};

type AccessoryFile = {default: Record<string, AccessorySpecs>};

/** The disk twin of the glob below, for the node:test suites. */
function readAccessoriesFromDisk(): Record<string, AccessoryFile> {
  const fs = (
    globalThis as unknown as {
      process?: {getBuiltinModule?: (id: string) => NodeFs};
    }
  ).process?.getBuiltinModule?.('node:fs');
  if (!fs) return {};
  const file = new URL(['..', '..', 'content', 'accessories.json'].join('/'), import.meta.url);
  return {
    '/content/accessories.json': {
      default: JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, AccessorySpecs>,
    },
  };
}

export const ACCESSORY_SPECS: Readonly<Record<string, AccessorySpecs>> =
  Object.values(
    import.meta.env
      ? import.meta.glob<AccessoryFile>('/content/accessories.json', {eager: true})
      : readAccessoriesFromDisk(),
  )[0]?.default ?? {};

/**
 * The content a PDP renders: the product's editorial file, else the fallback
 * carrying the accessory's spec rows when `content/accessories.json` has them.
 */
export function pageContent(handle: string): ProductContent {
  const own = PRODUCT_CONTENT[handle];
  if (own) return own;
  const accessory = ACCESSORY_SPECS[handle];
  if (!accessory) return PRODUCT_CONTENT_FALLBACK;
  return {
    ...PRODUCT_CONTENT_FALLBACK,
    ...(accessory.subtitle ? {subtitle: accessory.subtitle} : {}),
    specs: accessory.specs,
    placeholders: accessory.placeholders,
  };
}

/** Whether a product's images are CAD renders rather than photos. */
export function imagesAreRenders(handle: string | null | undefined): boolean {
  return Boolean(handle && PRODUCT_CONTENT[handle]?.imagesAreRenders);
}

/** The notify handle of a paused tier: "openrx" + "Lite-UFL" gives "openrx-lite-ufl". */
export function pausedNotifyHandle(productHandle: string, tier: string): string {
  return `${productHandle}-${tier}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

/** Whether a catalog variant is a paused tier of its product (by the
 *  product's option axis), e.g. OpenRX with Model = Gemini, or belongs to
 *  an accessory no longer sold. */
export function isPausedVariant(
  handle: string,
  options: ReadonlyArray<{name: string; value: string}>,
): boolean {
  if (pausedAccessory(handle)) return true;
  const content = PRODUCT_CONTENT[handle];
  const axis = content?.optionAxis?.trim().toLowerCase();
  if (!axis || !content?.variants) return false;
  const value = options.find((o) => o.name.trim().toLowerCase() === axis)?.value.trim().toLowerCase();
  const key = Object.keys(content.variants).find((k) => k.trim().toLowerCase() === value);
  return Boolean(key && content.variants[key].paused);
}

/** A resold accessory no longer sold (`paused` in `content/accessories.json`):
 *  what ships in its place, or `{}` without a replacement; null when it is sold. */
export function pausedAccessory(handle: string): {replacedBy?: AccessorySpecs['replacedBy']} | null {
  const accessory = PRODUCT_CONTENT[handle] ? undefined : ACCESSORY_SPECS[handle];
  return accessory?.paused ? {replacedBy: accessory.replacedBy} : null;
}
