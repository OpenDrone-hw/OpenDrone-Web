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
  shortCampaignDate,
  type CampaignState,
  type Region,
} from './preorder-campaign.ts';
import {SALES, productNameOfSku, salesBatch} from './sales-model.ts';

export type Words = (key: string, fallback: string, vars?: Record<string, string | number>) => string;

type Batch = CampaignState['batches'][number];

export type BatchRow = {
  batch: number;
  /** "From Belgium" for paid stock, "Batch 2" for a pre-order. */
  label: string;
  /** Where it ships: "EU only", "EU and US". */
  scope: string;
  /** The ship words: "In stock", "Ships with batch 2", or the deadline of a funding target. */
  detail: string;
  /** The buyer's batch is `current`; a batch their region cannot get is
   *  `other_region`. */
  state: Batch['status'];
  /** "249 left", "Sold out", "Not available in the US"; null when nothing to add. */
  note: string | null;
};

/** The deadline a funding-target row names, short ("15 Dec 2026"). */
export type TargetDates = {deadline: string};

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
 * "From Belgium" for paid stock, "Batch 2" for a pre-order. An item that ships
 * with another product's batch names that product ("Ships with the OpenFC Lite
 * batch") when `shipsWith` is passed. The name never carries a date.
 */
export function batchLabel(
  batch: Pick<Batch, 'batch' | 'paid'>,
  words: Words,
  shipsWith?: string | null,
): string {
  if (batch.paid) return words('batch_n', 'Batch {n}', {n: batch.batch});
  const lead = leadName(shipsWith, words);
  return lead ? words('ships_with', 'Ships with the {lead} batch', {lead}) : SALES.preorderBatch;
}

/** The batch inside a sentence: "the EU stock", "batch 2". */
export function batchPhrase(batch: Pick<Batch, 'batch' | 'paid'>, words: Words): string {
  return batch.paid ? words('batch_phrase_n', 'batch {n}', {n: batch.batch}) : salesBatch();
}

/** The batch a buyer's next unit falls into, from the campaign state. */
export function currentBatch(campaign: Pick<CampaignState, 'batches' | 'batch'>): Batch | null {
  return campaign.batches.find((b) => b.batch === campaign.batch) ?? null;
}

/**
 * The one name of a batch: "From Belgium, EU addresses only" for the paid
 * stock (FC, ESC and the accessories that ship with it), "Batch 2, Worldwide"
 * for a pre-order. Never a date: the `Preorder` property at checkout carries
 * it, once.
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
    // Stock on hand: one short line, the scope says where.
    if (stockPromise(b.shipPromise)) return words('ship_stock', 'In stock');
    return datedShipParts(b.shipPromise) ? words('ship_ships', 'Ships with its batch') : b.shipPromise;
  }
  const batch = salesBatch();
  // A confirmed batch (its promise names no target) or a reached target: the batch alone.
  if (reached || !funding.conditional) return words('ship_eta', 'Ships with {batch}', {batch});
  return `${words('ship_deadline', 'Deadline {date}', {date: dates.deadline})}. ${
    lead
      ? words('ship_eta_if_lead_funded', 'Ships with {batch} if that target is reached', {batch})
      : words('ship_eta_if_funded', 'Ships with {batch} if the target is reached', {batch})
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

/** The short deadline a funding-target row names, from the campaign's long one. */
export function targetDates(deadlineLong: string | null | undefined): TargetDates {
  return {deadline: shortCampaignDate(deadlineLong) ?? deadlineLong ?? ''};
}
