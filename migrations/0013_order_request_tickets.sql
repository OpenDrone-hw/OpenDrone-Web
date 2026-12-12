-- The support ticket of an order self-service request (warranty claim, withdrawal), by the app's request id.
-- The first submit fixes the ticket's ref here before it opens the ticket; every retry opens it with that same ref,
-- so support_tickets' primary key allows one ticket per request even when two submits run at once.
-- claimed_at: when a submit last started opening it. Removed with the ticket.
CREATE TABLE order_request_tickets (
  request_id TEXT PRIMARY KEY,
  ref TEXT NOT NULL,
  claimed_at INTEGER NOT NULL
);
CREATE INDEX order_request_tickets_ref ON order_request_tickets (ref);
