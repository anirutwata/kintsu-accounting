-- tax_invoice_requests holds customers' company names, tax IDs, addresses and
-- emails. Migration 014 gave it a permissive "allow_all" RLS policy, so anyone
-- with the public anon key (shipped to every browser) could read, edit or
-- insert rows directly — including flipping a request's status.
--
-- Every server route that touches the table now uses the service-role client
-- (POST /api/tax-invoice-request, GET /api/tax-invoice-requests, the Telegram
-- webhook and the approval service), which bypasses RLS. Apply this migration
-- only AFTER that code is deployed, otherwise the public form and the staff
-- list stop working until it is.
--
-- RLS stays enabled with no policy, which denies anon/authenticated entirely;
-- the table grants are revoked as well so a future permissive policy alone
-- cannot reopen it.

drop policy if exists "allow_all" on tax_invoice_requests;
alter table tax_invoice_requests enable row level security;
revoke all on table tax_invoice_requests from anon, authenticated;
