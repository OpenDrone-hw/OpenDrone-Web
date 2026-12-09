-- The support ticket opened for an order self-service request (warranty claim, withdrawal), by the app's request id.
-- A retry of the same request reuses the ticket instead of opening a second one. ref '' is a claim while the
-- ticket is being opened. Removed with the ticket.
CREATE TABLE order_request_tickets (
  request_id TEXT PRIMARY KEY,
  ref TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX order_request_tickets_ref ON order_request_tickets (ref);
