/**
 * Suggested answers the retired assistant left in D1 (`support_ai_drafts`).
 * Nothing asks for a new one. A stored draft still waits for a person, and
 * never goes to a customer by itself:
 *
 *   the staff API lists it; a staff reply there settles it (crm.ts)
 *   support-role approve reaction on its post in a ticket thread (checked on
 *   every sync, whatever SUPPORT_MODERATION_MODE says: 'log' and 'off' never
 *   approve)
 *     -> the STORED body plus the AI suffix and source links, through
 *        scrubForPublic, relayed as an OpenDrone staff message: approved
 *   a staff reply relayed after the post -> replaced
 *   the ticket closes with a draft pending -> rejected
 *   the ticket is deleted -> its drafts go too
 *
 * Every step runs behind `deps.drafts` (server.ts).
 */
import {compareSnowflakes, type DiscordMessage} from './discord.ts';
import {approveEmoji} from './moderation.ts';
import {scrubForPublic} from './scrubber.ts';
import type {Ticket} from './store.ts';
import type {Deps} from './tickets.ts';

/** A source link of a draft. */
type Citation = {n: number; title: string; url: string; source: string; kind: string};

export type DraftStatus = 'pending' | 'approved' | 'replaced' | 'rejected' | 'superseded';

export type StoredDraft = {
  draftId: string;
  ref: string;
  discordMessageId: string | null;
  body: string;
  citations: Citation[];
  status: DraftStatus;
  createdAt: number;
  decidedAt: number | null;
  decidedBy: string | null;
};

type DraftRow = {
  draft_id: string;
  ref: string;
  discord_message_id: string | null;
  body: string;
  citations: string;
  status: DraftStatus;
  created_at: number;
  decided_at: number | null;
  decided_by: string | null;
};

function toDraft(r: DraftRow): StoredDraft {
  let citations: Citation[] = [];
  try {
    citations = JSON.parse(r.citations) as Citation[];
  } catch {
    citations = [];
  }
  return {
    draftId: r.draft_id,
    ref: r.ref,
    discordMessageId: r.discord_message_id,
    body: r.body,
    citations,
    status: r.status,
    createdAt: Number(r.created_at),
    decidedAt: r.decided_at === null ? null : Number(r.decided_at),
    decidedBy: r.decided_by,
  };
}

export function createDraftStore(db: D1Database) {
  return {
    async get(draftId: string): Promise<StoredDraft | null> {
      const row = await db.prepare('SELECT * FROM support_ai_drafts WHERE draft_id = ?').bind(draftId).first<DraftRow>();
      return row ? toDraft(row) : null;
    },

    async pending(ref: string): Promise<StoredDraft[]> {
      const {results} = await db
        .prepare(`SELECT * FROM support_ai_drafts WHERE ref = ? AND status = 'pending' ORDER BY created_at ASC`)
        .bind(ref)
        .all<DraftRow>();
      return results.map(toDraft);
    },

    /** Move a pending draft to its final status. False when it was no longer pending. */
    async decide(draftId: string, status: Exclude<DraftStatus, 'pending'>, at: number, by: string): Promise<boolean> {
      const res = await db
        .prepare(
          `UPDATE support_ai_drafts SET status = ?, decided_at = ?, decided_by = ?
           WHERE draft_id = ? AND status = 'pending'`,
        )
        .bind(status, at, by, draftId)
        .run();
      return Number(res.meta?.changes ?? 0) > 0;
    },

    /** Pending drafts whose ticket is closed. */
    async pendingOnClosed(limit: number): Promise<StoredDraft[]> {
      const {results} = await db
        .prepare(
          `SELECT d.* FROM support_ai_drafts d JOIN support_tickets t ON t.ref = d.ref
           WHERE d.status = 'pending' AND t.status = 'closed' LIMIT ?`,
        )
        .bind(limit)
        .all<DraftRow>();
      return results.map(toDraft);
    },

    /** Drafts of tickets the retention job deleted. */
    async pruneOrphans(): Promise<void> {
      await db.prepare('DELETE FROM support_ai_drafts WHERE ref NOT IN (SELECT ref FROM support_tickets)').run();
    },
  };
}

export type DraftStore = ReturnType<typeof createDraftStore>;

/** decidedBy for decisions no person made (closed, blocked). */
export const SYSTEM_DECIDER = 'system';

/** Source lines for the citations the body does not already list. */
function sourceLines(citations: Citation[], body: string): string[] {
  return citations.filter((c) => !body.includes(c.url)).map((c) => `[${c.n}] ${c.title}: ${c.url}`);
}

export const APPROVED_SUFFIX = 'This reply was drafted with AI (ChatFPV) and checked by the OpenDrone team.';

/** The customer-facing text of an approved draft, before the scrubber. */
export function approvedText(d: Pick<StoredDraft, 'body' | 'citations'>): string {
  const sources = sourceLines(d.citations, d.body);
  return [d.body.trim(), APPROVED_SUFFIX, ...(sources.length ? [`Sources:\n${sources.join('\n')}`] : [])].join('\n\n');
}

/** Settle one pending draft. False when another pass settled it first. */
export async function settleDraft(deps: Deps, d: StoredDraft, status: Exclude<DraftStatus, 'pending'>, by: string): Promise<boolean> {
  if (!deps.drafts) return false;
  return deps.drafts.decide(d.draftId, status, (deps.now ?? Date.now)(), by);
}

/**
 * Reactor lookups that found no support-role holder, per message id and
 * reaction count, until the entry expires: a reaction removed and replaced
 * by a support-role holder's leaves the count unchanged.
 */
const NOT_APPROVED = new Map<string, number>();
const NOT_APPROVED_TTL_MS = 5 * 60 * 1000;
let lastSweep = 0;
const SWEEP_EVERY_MS = 60 * 1000;

export function _resetDraftCache(): void {
  NOT_APPROVED.clear();
  lastSweep = 0;
}

export type ApprovedDraft = {draft: StoredDraft; by: string; body: string};

/**
 * Drafts of this ticket approved since the last sync: a holder of
 * SUPPORT_MOD_ROLE_ID reacted with the approve emoji. The mode never
 * matters here. A draft whose message was deleted is rejected; a draft
 * the scrubber blocks is rejected with a note in the thread. Never throws.
 */
export async function reviewDrafts(
  deps: Deps,
  ticket: Ticket,
  recent: DiscordMessage[],
): Promise<{approved: ApprovedDraft[]; pending: StoredDraft[]}> {
  if (!deps.drafts) return {approved: [], pending: []};
  let pending: StoredDraft[];
  try {
    pending = await deps.drafts.pending(ticket.ref);
  } catch {
    return {approved: [], pending: []};
  }
  // A closed ticket sends nothing: its pending drafts are rejected by the caller.
  if (!pending.length || ticket.status === 'closed') return {approved: [], pending};
  const env = deps.env;
  const emoji = approveEmoji(env);
  const role = env.SUPPORT_MOD_ROLE_ID;
  const byId = new Map(recent.map((m) => [m.id, m]));
  const approved: ApprovedDraft[] = [];
  const still: StoredDraft[] = [];

  for (const d of pending) {
    try {
      if (!d.discordMessageId) {
        still.push(d);
        continue;
      }
      let live = byId.get(d.discordMessageId) ?? null;
      if (!live) live = await deps.discord.message(ticket.threadId, d.discordMessageId).catch(() => null);
      if (!live) {
        await settleDraft(deps, d, 'rejected', SYSTEM_DECIDER);
        continue;
      }
      const hint = live.reactions.find((r) => r.emoji === emoji);
      const others = hint ? hint.count - (hint.me ? 1 : 0) : 0;
      const key = `${d.discordMessageId}:${hint?.count ?? 0}`;
      if (!role || others <= 0 || (NOT_APPROVED.get(key) ?? 0) > Date.now()) {
        still.push(d);
        continue;
      }
      let by: string | null = null;
      for (const id of await deps.discord.reactors(ticket.threadId, d.discordMessageId, emoji)) {
        if (await deps.discord.hasRole(id, role)) {
          by = id;
          break;
        }
      }
      if (!by) {
        if (NOT_APPROVED.size >= 500) NOT_APPROVED.clear();
        NOT_APPROVED.set(key, Date.now() + NOT_APPROVED_TTL_MS);
        still.push(d);
        continue;
      }
      const scrubbed = scrubForPublic(approvedText(d), {keepPhones: env.PUBLIC_COMPANY_TEL ? [env.PUBLIC_COMPANY_TEL] : []});
      if (scrubbed.blocked || !scrubbed.content) {
        console.warn('[support] approved draft blocked by scrubber', ticket.ref, d.draftId, scrubbed.reasons.join(','));
        await settleDraft(deps, d, 'rejected', by);
        deps.discord.post(ticket.threadId, `*${ticket.ref}: the approved AI draft was blocked by the scrubber and not sent. Reply normally instead.*`).catch(() => {});
        continue;
      }
      approved.push({draft: d, by, body: scrubbed.content});
    } catch (err) {
      console.warn('[support] draft review failed', ticket.ref, d.draftId, err instanceof Error ? err.message : 'error');
      still.push(d);
    }
  }
  return {approved, pending: still};
}

/** After an approved draft reached the customer: settle it and mark it in the thread. */
export async function draftDelivered(deps: Deps, ticket: Ticket, a: ApprovedDraft): Promise<void> {
  try {
    if (await settleDraft(deps, a.draft, 'approved', a.by)) {
      deps.discord.react(ticket.threadId, a.draft.discordMessageId!, '📨').catch(() => {});
    }
  } catch (err) {
    console.warn('[support] draft settle failed', ticket.ref, a.draft.draftId, err instanceof Error ? err.message : 'error');
  }
}

/**
 * A staff reply was relayed: every draft posted before it and still pending
 * is replaced by it. Returns the drafts that stay pending.
 */
export async function draftsReplaced(deps: Deps, pending: StoredDraft[], reply: DiscordMessage): Promise<StoredDraft[]> {
  const still: StoredDraft[] = [];
  for (const d of pending) {
    if (!d.discordMessageId || compareSnowflakes(d.discordMessageId, reply.id) >= 0) {
      still.push(d);
      continue;
    }
    try {
      await settleDraft(deps, d, 'replaced', reply.author.id);
    } catch (err) {
      console.warn('[support] draft replace failed', d.ref, d.draftId, err instanceof Error ? err.message : 'error');
    }
  }
  return still;
}

/** The ticket closed: every pending draft is rejected. */
export async function draftsRejected(deps: Deps, pending: StoredDraft[], by: string): Promise<void> {
  for (const d of pending) {
    try {
      await settleDraft(deps, d, 'rejected', by);
    } catch (err) {
      console.warn('[support] draft reject failed', d.ref, d.draftId, err instanceof Error ? err.message : 'error');
    }
  }
}

/**
 * The scheduled part (a forced sync, which only the cron runs; at most once
 * a minute per isolate): pending drafts of closed tickets are rejected,
 * drafts of deleted tickets go.
 */
export async function sweepDrafts(deps: Deps): Promise<void> {
  if (!deps.drafts) return;
  const now = (deps.now ?? Date.now)();
  if (now - lastSweep < SWEEP_EVERY_MS) return;
  lastSweep = now;
  try {
    for (const d of await deps.drafts.pendingOnClosed(20)) await settleDraft(deps, d, 'rejected', SYSTEM_DECIDER);
    await deps.drafts.pruneOrphans();
  } catch (err) {
    console.warn('[support] draft sweep failed', err instanceof Error ? err.message : 'error');
  }
}
