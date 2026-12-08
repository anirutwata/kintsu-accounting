-- Customers may not submit a tax-invoice request through the system for a
-- receipt whose month is already closed: a receipt from an earlier month is
-- accepted only up to and including the 5th of the following month (the day
-- the month's summary goes to the accounting firm). After that the customer
-- must contact the admin, who handles it outside the request flow.
--
-- The public form and POST /api/tax-invoice-request already refuse such a
-- request. This trigger is the backstop, because tax_invoice_requests still has
-- the permissive "allow_all" RLS policy from migration 014, so the public anon
-- key can insert into the table directly.
--
-- INSERT only: existing rows (including ones submitted before the cutoff and
-- still awaiting approval) are never touched by this guard; those are handled
-- at approval time by reserve_tax_invoice_revenue (migration 058).
-- The marker 'tax_invoice_month_closed' is matched by the API
-- (MONTH_CLOSED_DB_MARKER in lib/taxInvoiceRequestMonthClose.ts).

create or replace function guard_tax_invoice_request_month_close()
returns trigger language plpgsql set search_path = public as $$
declare
  v_today date := (now() at time zone 'Asia/Bangkok')::date;
  v_cutoff date;
begin
  if new.document_date is null then return new; end if;
  v_cutoff := (date_trunc('month', new.document_date) + interval '1 month' + interval '4 days')::date;
  if v_today > v_cutoff then
    raise exception using
      errcode = 'check_violation',
      message = format('tax_invoice_month_closed: document_date %s, cutoff %s', new.document_date, v_cutoff);
  end if;
  return new;
end; $$;

drop trigger if exists tax_invoice_requests_month_close_guard on tax_invoice_requests;
create trigger tax_invoice_requests_month_close_guard
  before insert on tax_invoice_requests
  for each row execute function guard_tax_invoice_request_month_close();
