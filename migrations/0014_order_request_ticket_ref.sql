-- order_request_tickets now holds the ticket ref chosen by the first submit of a request, before the ticket is opened.
-- Every retry opens the ticket with that same ref, and support_tickets' primary key lets only one in, even when two
-- submits run at once. claimed_at: when a submit last started opening it. A row with ref '' was a claim of the old
-- scheme without a ref: it goes, and the next submit makes a new one.
DELETE FROM order_request_tickets WHERE ref = '';
ALTER TABLE order_request_tickets RENAME COLUMN created_at TO claimed_at;
