/**
 * The batch availability block of a campaign SKU, as plain data: which batches
 * a buyer can choose between, where each one ships, and which one is theirs.
 * The product page, the cart line and the checkout line property all read the
 * same words from here. Pure and relative-imported, so node:test runs it
 * without Vite; the words come from `content/copy/preorder.json` through the
 * `words` lookup the caller passes.
 */

import {
  datedShipParts,
  fundingPromise,
  stockPromise,
  promiseBatchMonth,
  shortCampaignDate,
  type CampaignState,
  type Region,
} from './preorder-campaign.ts';
import {productNameOfSku} from './sales-model.ts';
import {stockShips} from './stock-ships.ts';

export type Words = (key: string, fallback: string, vars?: Record<string, string | number>) => string;

type Batch = CampaignState['batches'][number];

export type BatchRow = {
  batch: number;
  /** "Batch 1" for paid stock, "March 2027 batch" for a funding target. */
  label: string;
  /** Where it ships: "EU only", "EU and US". */
  scope: string;
  /** The ship words: dated, or deadline and ship-by for a funding target. */
  detail: string;
  /** The buyer's batch is `current`; a batch their region cannot get is
   *  `other_region`. */
  state: Batch['status'];
  /** "249 left", "Sold out", "Not available in the US"; null when nothing to add. */
  note: string | null;
};

/** The dates a funding-target row names, short ("15 Dec 2026"). */
export type TargetDates = {deadline: string; eta: string};

function scopeOf(regions: Batch['regions'], words: Words): string {
  if (regions.length === 1 && regions[0] === 'EU') return words('scope_eu', 'EU only');
  if (regions.length === 1 && regions[0] === 'US') return words('scope_us', 'US only');
  if (regions.includes('EU') && regions.includes('NEAR') && !regions.includes('INT') && !regions.includes('US')) {
    return words('scope_eu_near', 'EU, UK, Switzerland and Norway');
  }
  if (regions.includes('INT') && !regions.includes('US')) return words('scope_eu_international', 'EU and international, not the US');
  if (regions.includes('INT')) return words('scope_international', 'International preorders');
  return words('scope_both', 'EU and US');
}

/**
 * The product a shipsWith SKU waits for ("OpenFC Lite"), from its lead SKU.
 * Null without a lead, or for a lead SKU no product file lists.
 */
export function leadName(sku: string | null | undefined, _words?: Words): string | null {
  // `name` and `skus` in content/products/<handle>.json (sales-model.ts).
  return productNameOfSku(sku);
}

type LabelCampaign = Partial<Pick<CampaignState, 'shipsWith'>>;

/**
 * "Batch 1" for paid stock, "March 2027 batch" for anything else. An item that
 * ships with another product's funding target names that product ("Ships with
 * the OpenFC Lite March 2027 batch") when `shipsWith` is passed, so the target
 * is never left without an owner. The name never carries a date: the ship line
 * gives the one date.
 */
export function batchLabel(
  batch: Pick<Batch, 'batch' | 'paid' | 'shipPromise'>,
  words: Words,
  shipsWith?: string | null,
): string {
  const month = batch.paid ? null : promiseBatchMonth(batch.shipPromise);
  if (!month) return words('batch_n', 'Batch {n}', {n: batch.batch});
  const lead = leadName(shipsWith, words);
  return lead
    ? words('ships_with_batch', 'Ships with the {lead} {month} batch', {lead, month})
    : words('batch_month', '{month} batch', {month});
}

/** The batch inside a sentence: "batch 1", "the March 2027 batch". */
export function batchPhrase(batch: Pick<Batch, 'batch' | 'paid' | 'shipPromise'>, words: Words): string {
  const month = batch.paid ? null : promiseBatchMonth(batch.shipPromise);
  return month
    ? words('batch_phrase_month', 'the {month} batch', {month})
    : words('batch_phrase_n', 'batch {n}', {n: batch.batch});
}

/** The batch a buyer's next unit falls into, from the campaign state. */
export function currentBatch(campaign: Pick<CampaignState, 'batches' | 'batch'>): Batch | null {
  return campaign.batches.find((b) => b.batch === campaign.batch) ?? null;
}

/**
 * The one name of a batch, on the cart line, the drawer and the checkout line
 * property: "Batch 1, EU only" for the paid November stock (FC, ESC and the
 * accessories that ship with it), "March 2027 batch, EU and US" for a funding
 * target, whose name already carries its month. Never a date: the ship line
 * and the `Preorder` property carry it, once.
 */
export function batchText(
  campaign: Pick<CampaignState, 'batches' | 'batch'> & LabelCampaign,
  words: Words,
): string | null {
  const b = currentBatch(campaign);
  if (!b) return null;
  return `${batchLabel(b, words, campaign.shipsWith)}, ${scopeOf(b.regions, words)}`;
}

function detailOf(b: Batch, dates: TargetDates, reached: boolean, words: Words, lead: string | null): string {
  const funding = fundingPromise(b.shipPromise);
  if (!funding) {
    // Stock on hand names no month: one short line, the scope says where.
    if (stockPromise(b.shipPromise)) return words('ship_stock', 'In stock, ships {when}', {when: stockShips('in days')});
    const parts = datedShipParts(b.shipPromise);
    return parts ? words('ship_ships', 'Ships {date}', {date: parts.when}) : b.shipPromise;
  }
  const eta = words('ship_eta', 'Ships by {date}', {date: dates.eta});
  // A confirmed batch (its promise names no target) or a reached target: the date alone.
  if (reached || !funding.conditional) return eta;
  return `${words('ship_deadline', 'Deadline {date}', {date: dates.deadline})}. ${
    lead
      ? words('ship_eta_if_lead_funded', 'Ships by {date} if that target is reached', {date: dates.eta})
      : words('ship_eta_if_funded', 'Ships by {date} if the target is reached', {date: dates.eta})
  }`;
}

/**
 * The rows of the availability block, in batch order: every batch up to the
 * buyer's, with the next one after it. A batch the buyer's region cannot get
 * stays listed and says so. Empty without a campaign state.
 */
export function availabilityRows(
  campaign: Pick<CampaignState, 'batches' | 'targetReached' | 'batch'> & Partial<Pick<CampaignState, 'shipsWith' | 'paidLeft'>>,
  dates: TargetDates,
  region: Region,
  words: Words,
): BatchRow[] {
  const rows = campaign.batches.map((b) => {
    let note: string | null = null;
    if (b.status === 'other_region') {
      note = region === 'INT' || region === 'NEAR'
        ? words('not_in_international', 'Not available in your country')
        : words('not_in_region', 'Not available in the {region}', {region: region === 'US' ? 'US' : 'EU'});
    } else if (b.status === 'sold_out') {
      note = words('batch_sold_out', 'Sold out');
    } else if (b.paid) {
      // An accessory that ships with paid stock counts its own units, not the lead's.
      const left = campaign.shipsWith ? campaign.paidLeft : b.units - b.ordered;
      if (left != null) note = words('batch_left', '{count} left', {count: Math.max(0, left)});
    }
    return {
      batch: b.batch,
      label: batchLabel(b, words, campaign.shipsWith),
      scope: scopeOf(b.regions, words),
      detail: detailOf(b, dates, !b.paid && campaign.targetReached && b.batch === campaign.batch, words, leadName(campaign.shipsWith, words)),
      state: b.status,
      note,
    };
  });
  // Chronological in every region: batch 1 first. The buyer's batch is the
  // highlighted one; a batch their region cannot get stays in place and says so.
  return rows;
}

/** The short dates a funding-target row names, from the campaign's long ones. */
export function targetDates(deadlineLong: string | null | undefined, etaLong: string | null | undefined): TargetDates {
  return {
    deadline: shortCampaignDate(deadlineLong) ?? deadlineLong ?? '',
    eta: shortCampaignDate(etaLong) ?? etaLong ?? '',
  };
}
