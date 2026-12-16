-- The shop's own visit statistics (app/lib/growth/visit-server.ts,
-- docs/growth-architecture.md "Own visit statistics"). visit_events is a
-- buffer: the internal app copies it by seq through GET /api/staff/visits and
-- rows older than 14 days are deleted. No IP address, User-Agent, full URL or
-- city is stored. AUTOINCREMENT: a seq is never used twice, so a purge cannot
-- make the reader skip rows.
CREATE TABLE IF NOT EXISTS visit_events (
  seq           INTEGER PRIMARY KEY AUTOINCREMENT,
  id            TEXT NOT NULL UNIQUE,
  received_at   INTEGER NOT NULL,
  at            INTEGER NOT NULL,
  visit         TEXT NOT NULL,
  visitor       TEXT NOT NULL,
  name          TEXT NOT NULL,
  path          TEXT NOT NULL,
  ref_host      TEXT,
  utm_source    TEXT,
  utm_medium    TEXT,
  utm_campaign  TEXT,
  utm_content   TEXT,
  ref           TEXT,
  country       TEXT,
  region        TEXT,
  device        TEXT,
  browser       TEXT,
  os            TEXT,
  props         TEXT,
  revenue_minor INTEGER,
  currency      TEXT,
  eng_ms        INTEGER,
  scroll        INTEGER,
  pv            TEXT,
  bot           INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS visit_events_received ON visit_events (received_at);
CREATE INDEX IF NOT EXISTS visit_events_visitor ON visit_events (visitor, received_at);
-- One random salt per Europe/Brussels day for the visitor hash, deleted after 48 hours.
CREATE TABLE IF NOT EXISTS visit_salts (
  day        TEXT PRIMARY KEY,
  salt       TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
