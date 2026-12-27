/**
 * Data subject rights for OpenDrone accounts (GDPR): the erase and export of
 * one Shopify customer's opendrone.be account rows, used by the Shopify
 * compliance webhooks and the founder CLI (compliance.ts).
 */

type RightsEnv = {SUPPORT_DB?: D1Database};

/**
 * Remove every opendrone.be account row of one Shopify customer (account,
 * sessions, old sign-in codes, pilot map pin). Idempotent. Returns how many
 * accounts went.
 */
export async function redactCustomer(env: RightsEnv, gid: string): Promise<{accounts: number}> {
  const db = env.SUPPORT_DB;
  if (!db) return {accounts: 0};
  // The opt-in pilot map pin (docs/accounts.md "Owners map") goes whether or not an account row exists.
  await db.prepare('DELETE FROM pilot_map_pins WHERE shopify_gid = ?').bind(gid).run();
  const row = await db.prepare('SELECT id FROM od_accounts WHERE shopify_gid = ?').bind(gid).first<{id: string}>();
  if (!row) return {accounts: 0};
  await db.batch([
    db.prepare('DELETE FROM oauth_codes WHERE account_id = ?').bind(row.id),
    db.prepare('DELETE FROM od_sessions WHERE account_id = ?').bind(row.id),
    db.prepare('DELETE FROM od_accounts WHERE id = ?').bind(row.id),
  ]);
  return {accounts: 1};
}

/** Everything opendrone.be holds about one Shopify customer's account; empty when the customer never signed in or was purged. */
export async function exportCustomer(env: RightsEnv, gid: string): Promise<Record<string, unknown>> {
  const db = env.SUPPORT_DB;
  let account: {created_at: number; last_login_at: number} | null = null;
  let sessions: {created_at: number; expires_at: number; revoked_at: number | null}[] = [];
  if (db) {
    const row = await db
      .prepare('SELECT id, created_at, last_login_at FROM od_accounts WHERE shopify_gid = ?')
      .bind(gid)
      .first<{id: string; created_at: number; last_login_at: number}>();
    if (row) {
      account = {created_at: row.created_at, last_login_at: row.last_login_at};
      const res = await db
        .prepare('SELECT created_at, expires_at, revoked_at FROM od_sessions WHERE account_id = ? ORDER BY created_at')
        .bind(row.id)
        .all<{created_at: number; expires_at: number; revoked_at: number | null}>();
      sessions = res.results ?? [];
    }
  }
  return {opendrone: {account, sessions}};
}
