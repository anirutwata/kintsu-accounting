-- Tax-invoice approvals for a receipt from an earlier month: the previous
-- month's summary is sent to the accounting firm on the 5th, so a cross-month
-- receipt may be approved automatically up to and including the 5th of the
-- month after its document date, and must go to the accountant from the 6th.
--
-- Before this migration the rule was inconsistent:
--   * credit_card: any month change (even on the 1st) forced manual review.
--   * cash / transfer: no month check at all, so a receipt months old could
--     still issue a tax invoice and a reversal JV into an already-filed month.
-- The cutoff now runs before the revenue-pool lookup and applies to every
-- payment method. reserve_tax_invoice_revenue_v3 (migration 052) only defers
-- same-day/yesterday receipts, which are always inside the window, and calls
-- this function for everything else, so it needs no change.

create or replace function reserve_tax_invoice_revenue(p_request_id uuid, p_today date)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_request tax_invoice_requests%rowtype;
  v_authoritative bigint;
  v_allocated bigint;
  v_remaining bigint;
  v_action text;
  v_edc_record_id integer;
  v_edc_document_serial text;
  v_source_record_id integer;
  v_source_document_serial text;
  v_source_state text;
  v_source_synced_amount bigint;
  v_source_total integer;
  v_source_synced integer;
  v_source_unsynced integer;
begin
  select * into v_request from tax_invoice_requests where id = p_request_id and not is_deleted for update;
  if not found then raise exception 'ไม่พบคำขอใบกำกับภาษี'; end if;
  if v_request.dedup_state <> 'unreserved' then
    return to_jsonb(v_request);
  end if;
  if v_request.status <> 'processing' then
    raise exception 'คำขอใบกำกับภาษียังไม่ได้รับการอนุมัติหรือถูกดำเนินการแล้ว';
  end if;
  if v_request.document_date is null or v_request.payment_method not in ('cash','transfer','credit_card') then
    raise exception 'คำขอใบกำกับภาษีไม่มีวันที่หรือช่องทางชำระที่ถูกต้อง';
  end if;
  if v_request.total_satang is null or v_request.total_satang <= 0 then
    raise exception 'ยอดคำขอใบกำกับภาษีไม่ถูกต้อง';
  end if;

  -- Serialize allocation for one revenue pool even when Telegram callbacks race.
  perform pg_advisory_xact_lock(hashtextextended(v_request.document_date::text || ':' || v_request.payment_method, 0));

  -- Month-close cutoff: on the 5th of every month the previous month's summary
  -- goes to the accounting firm. A receipt dated in an earlier month can still
  -- be invoiced automatically up to and including the 5th of the month after
  -- it; from the 6th that month is closed and every payment method goes to
  -- the accountant instead of auto-posting into it.
  if p_today > (date_trunc('month', v_request.document_date) + interval '1 month' + interval '4 days')::date then
    update tax_invoice_requests set
      dedup_action = 'manual_review_closed_vat_period',
      dedup_state = 'manual_review',
      dedup_authoritative_satang = null,
      dedup_remaining_satang = null,
      dedup_state_changed_at = now(),
      dedup_error = format('บิลวันที่ %s อนุมัติอัตโนมัติได้ถึงวันที่ %s เท่านั้น (ส่งสรุปสำนักงานบัญชีทุกวันที่ 5)',
        v_request.document_date,
        (date_trunc('month', v_request.document_date) + interval '1 month' + interval '4 days')::date)
    where id = v_request.id
    returning * into v_request;
    return to_jsonb(v_request);
  end if;

  if v_request.payment_method = 'cash' then
    select coalesce(cash_satang, 0) + coalesce(papaya_cash_satang, 0),
      flowaccount_cash_record_id, flowaccount_cash_document_serial, flowaccount_cash_journal_state
      , flowaccount_cash_synced_amount_satang
      into v_authoritative, v_source_record_id, v_source_document_serial, v_source_state, v_source_synced_amount
      from daily_sales where id = v_request.document_date::text;
  elsif v_request.payment_method = 'transfer' then
    select coalesce(sum(successful_amount_satang), 0), count(*),
      count(*) filter (where sync_state = 'synced' and flowaccount_record_id is not null and flowaccount_document_serial is not null),
      count(*) filter (where sync_state in ('idle','error') and flowaccount_record_id is null),
      max(flowaccount_record_id), max(flowaccount_document_serial)
      into v_authoritative, v_source_total, v_source_synced, v_source_unsynced,
        v_source_record_id, v_source_document_serial
      from ttb_promptpay_reports
      where report_date = v_request.document_date and not is_deleted;
  else
    select gross_amount_satang, cash_sale_record_id, cash_sale_document_serial
      into v_authoritative, v_edc_record_id, v_edc_document_serial
      from linepay_edc_revenue_days
      where revenue_date = v_request.document_date and not is_deleted;
  end if;

  if coalesce(v_authoritative, 0) <= 0 then
    -- LINE Pay's settlement report for `document_date` is always imported the
    -- next day. Within that unavoidable gap, let the invoice go out now and
    -- finish the revenue-dedup allocation later via reconcile_pending_edc_tax_invoices.
    -- Any other missing-pool case (older dates, cash/transfer) still blocks: it
    -- means the source data is actually missing, not merely not-yet-arrived.
    if v_request.payment_method = 'credit_card' and v_request.document_date >= p_today - 1 then
      update tax_invoice_requests set
        dedup_action = 'pending_edc_report',
        dedup_state = 'reserved',
        dedup_authoritative_satang = null,
        dedup_remaining_satang = null,
        dedup_state_changed_at = now(),
        dedup_error = null
      where id = v_request.id
      returning * into v_request;
      return to_jsonb(v_request);
    end if;
    raise exception 'ไม่พบยอด authoritative ช่องทาง % วันที่ %', v_request.payment_method, v_request.document_date;
  end if;

  select coalesce(sum(total_satang), 0) into v_allocated
    from tax_invoice_requests
    where id <> v_request.id
      and document_date = v_request.document_date
      and payment_method = v_request.payment_method
      and dedup_state in ('reserved','invoice_created','accounting_complete','complete','historical_review')
      and not is_deleted;
  v_remaining := v_authoritative - v_allocated - v_request.total_satang;
  if v_remaining < 0 then
    raise exception 'ยอดใบกำกับภาษีรวมเกินยอด authoritative วันที่ %', v_request.document_date;
  end if;

  if v_request.payment_method = 'cash' then
    if v_source_state = 'synced' and v_source_record_id is not null
      and v_source_document_serial is not null and v_source_synced_amount = v_authoritative then
      v_action := 'reversal_journal';
    elsif v_source_state in ('idle','error') and v_source_record_id is null then
      v_action := 'reduce_future_revenue_journal';
    else
      v_action := 'manual_review_source_document_state';
    end if;
  elsif v_request.payment_method = 'transfer' then
    if v_source_total = 1 and v_source_synced = 1 then
      v_action := 'reversal_journal';
    elsif v_source_total > 0 and v_source_unsynced = v_source_total then
      v_action := 'reduce_future_revenue_journal';
    else
      v_action := 'manual_review_source_document_state';
    end if;
  elsif exists (
    select 1 from tax_invoice_requests
    where id <> v_request.id and document_date = v_request.document_date
      and payment_method = 'credit_card' and dedup_state = 'historical_review' and not is_deleted
  ) then
    v_action := 'manual_review_historical_documents';
  elsif v_edc_record_id is null then
    v_action := 'reduce_future_edc_cash_sale';
  else
    v_action := 'replace_edc_cash_sale';
  end if;

  update tax_invoice_requests set
    dedup_action = v_action,
    dedup_state = case when v_action like 'manual_review%' then 'manual_review' else 'reserved' end,
    dedup_authoritative_satang = v_authoritative,
    dedup_remaining_satang = v_remaining,
    dedup_original_record_id = case when v_request.payment_method in ('cash','transfer') then v_source_record_id else v_edc_record_id end,
    dedup_original_document_serial = case when v_request.payment_method in ('cash','transfer') then v_source_document_serial else v_edc_document_serial end,
    dedup_state_changed_at = now(),
    dedup_error = null
  where id = v_request.id
  returning * into v_request;

  return to_jsonb(v_request);
end;
$$;

revoke all on function reserve_tax_invoice_revenue(uuid,date) from public;
revoke all on function reserve_tax_invoice_revenue(uuid,date) from anon, authenticated;
grant execute on function reserve_tax_invoice_revenue(uuid,date) to service_role;
