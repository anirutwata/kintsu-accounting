import { describe, expect, it } from 'vitest'
import { isPastMonthCloseCutoff, monthCloseCutoff, planTaxInvoiceDedup } from './taxInvoiceDedupPolicy'

describe('planTaxInvoiceDedup', () => {
  it('uses a reversal journal for a cash receipt already included in daily revenue', () => {
    expect(planTaxInvoiceDedup({
      paymentMethod: 'cash', documentDate: '2026-08-24', today: '2026-08-27',
      totalSatang: 146_900, authoritativeSatang: 758_400, allocatedSatang: 0,
      sourceRevenueJournalExists: true, edcCashSaleExists: false,
    })).toEqual({ action: 'reversal_journal', remainingSatang: 611_500 })
  })

  it('uses a reversal journal for a TTB transfer receipt', () => {
    expect(planTaxInvoiceDedup({
      paymentMethod: 'transfer', documentDate: '2026-08-23', today: '2026-08-27',
      totalSatang: 163_400, authoritativeSatang: 2_500_000, allocatedSatang: 149_800,
      sourceRevenueJournalExists: true, edcCashSaleExists: false,
    })).toEqual({ action: 'reversal_journal', remainingSatang: 2_186_800 })
  })

  it('reduces the future cash JV when the source revenue has not been posted yet', () => {
    expect(planTaxInvoiceDedup({
      paymentMethod: 'cash', documentDate: '2026-08-27', today: '2026-08-27',
      totalSatang: 78_900, authoritativeSatang: 500_000, allocatedSatang: 0,
      sourceRevenueJournalExists: false, edcCashSaleExists: false,
    })).toEqual({ action: 'reduce_future_revenue_journal', remainingSatang: 421_100 })
  })

  it('issues a same-day cash invoice while daily sales are still pending', () => {
    expect(planTaxInvoiceDedup({
      paymentMethod: 'cash', documentDate: '2026-08-28', today: '2026-08-28',
      totalSatang: 158_500, authoritativeSatang: null, allocatedSatang: 0,
      sourceRevenueJournalExists: false, edcCashSaleExists: false,
    })).toEqual({ action: 'pending_cash_sales', remainingSatang: null })
  })

  it('issues a same-day transfer invoice while the TTB report is pending', () => {
    expect(planTaxInvoiceDedup({
      paymentMethod: 'transfer', documentDate: '2026-08-28', today: '2026-08-28',
      totalSatang: 158_500, authoritativeSatang: null, allocatedSatang: 0,
      sourceRevenueJournalExists: false, edcCashSaleExists: false,
    })).toEqual({ action: 'pending_ttb_report', remainingSatang: null })
  })

  it('issues a cash invoice requested after midnight for yesterday\'s receipt while daily sales are still pending', () => {
    expect(planTaxInvoiceDedup({
      paymentMethod: 'cash', documentDate: '2026-08-27', today: '2026-08-28',
      totalSatang: 158_500, authoritativeSatang: null, allocatedSatang: 0,
      sourceRevenueJournalExists: false, edcCashSaleExists: false,
    })).toEqual({ action: 'pending_cash_sales', remainingSatang: null })
  })

  it('issues a transfer invoice requested after midnight for yesterday\'s receipt while the TTB report is pending', () => {
    expect(planTaxInvoiceDedup({
      paymentMethod: 'transfer', documentDate: '2026-08-27', today: '2026-08-28',
      totalSatang: 158_500, authoritativeSatang: null, allocatedSatang: 0,
      sourceRevenueJournalExists: false, edcCashSaleExists: false,
    })).toEqual({ action: 'pending_ttb_report', remainingSatang: null })
  })

  it('still rejects a missing cash pool for an older date instead of deferring', () => {
    expect(() => planTaxInvoiceDedup({
      paymentMethod: 'cash', documentDate: '2026-08-20', today: '2026-08-28',
      totalSatang: 158_500, authoritativeSatang: null, allocatedSatang: 0,
      sourceRevenueJournalExists: false, edcCashSaleExists: false,
    })).toThrow('ยอดใบกำกับภาษีรวมเกินยอดเงินสดของวันที่ 2026-08-20')
  })

  it('reduces a future EDC Cash Sale when the daily document does not exist yet', () => {
    expect(planTaxInvoiceDedup({
      paymentMethod: 'credit_card', documentDate: '2026-08-27', today: '2026-08-27',
      totalSatang: 300_400, authoritativeSatang: 2_427_100, allocatedSatang: 147_000,
      sourceRevenueJournalExists: false, edcCashSaleExists: false,
    })).toEqual({ action: 'reduce_future_edc_cash_sale', remainingSatang: 1_979_700 })
  })

  it('replaces an existing EDC Cash Sale inside the current VAT month', () => {
    expect(planTaxInvoiceDedup({
      paymentMethod: 'credit_card', documentDate: '2026-08-23', today: '2026-08-27',
      totalSatang: 300_400, authoritativeSatang: 2_427_100, allocatedSatang: 147_000,
      sourceRevenueJournalExists: false, edcCashSaleExists: true,
    })).toEqual({ action: 'replace_edc_cash_sale', remainingSatang: 1_979_700 })
  })

  it('requires accounting review before changing an EDC tax document from a prior month', () => {
    expect(planTaxInvoiceDedup({
      paymentMethod: 'credit_card', documentDate: '2026-07-31', today: '2026-08-27',
      totalSatang: 107_000, authoritativeSatang: 900_000, allocatedSatang: 0,
      sourceRevenueJournalExists: false, edcCashSaleExists: true,
    })).toEqual({ action: 'manual_review_closed_vat_period', remainingSatang: null })
  })

  it('defers to pending_edc_report when the settlement report for today has not arrived yet', () => {
    expect(planTaxInvoiceDedup({
      paymentMethod: 'credit_card', documentDate: '2026-08-27', today: '2026-08-27',
      totalSatang: 158_500, authoritativeSatang: null, allocatedSatang: 0,
      sourceRevenueJournalExists: false, edcCashSaleExists: false,
    })).toEqual({ action: 'pending_edc_report', remainingSatang: null })
  })

  it('defers to pending_edc_report when yesterday\'s report has not been imported by cron yet', () => {
    expect(planTaxInvoiceDedup({
      paymentMethod: 'credit_card', documentDate: '2026-08-26', today: '2026-08-27',
      totalSatang: 158_500, authoritativeSatang: null, allocatedSatang: 0,
      sourceRevenueJournalExists: false, edcCashSaleExists: false,
    })).toEqual({ action: 'pending_edc_report', remainingSatang: null })
  })

  it('still rejects a missing EDC pool for an older date instead of deferring', () => {
    expect(() => planTaxInvoiceDedup({
      paymentMethod: 'credit_card', documentDate: '2026-08-20', today: '2026-08-27',
      totalSatang: 158_500, authoritativeSatang: null, allocatedSatang: 0,
      sourceRevenueJournalExists: false, edcCashSaleExists: false,
    })).toThrow('ยอดใบกำกับภาษีรวมเกินยอดEDCของวันที่ 2026-08-20')
  })

  it('rejects an allocation that exceeds the authoritative channel total', () => {
    expect(() => planTaxInvoiceDedup({
      paymentMethod: 'cash', documentDate: '2026-08-24', today: '2026-08-27',
      totalSatang: 146_900, authoritativeSatang: 200_000, allocatedSatang: 100_000,
      sourceRevenueJournalExists: false, edcCashSaleExists: false,
    })).toThrow('ยอดใบกำกับภาษีรวมเกินยอดเงินสดของวันที่ 2026-08-24')
  })
})

describe('month-close cutoff (5th of the following month)', () => {
  it('puts the cutoff on the 5th of the month after the receipt, across a year end', () => {
    expect(monthCloseCutoff('2026-11-24')).toBe('2026-12-05')
    expect(monthCloseCutoff('2026-11-01')).toBe('2026-12-05')
    expect(monthCloseCutoff('2026-12-31')).toBe('2027-01-05')
    expect(monthCloseCutoff('2026-01-31')).toBe('2026-02-05')
  })

  it('allows the 5th itself and blocks from the 6th', () => {
    expect(isPastMonthCloseCutoff('2026-11-24', '2026-12-05')).toBe(false)
    expect(isPastMonthCloseCutoff('2026-11-24', '2026-12-06')).toBe(true)
    expect(isPastMonthCloseCutoff('2026-10-18', '2026-12-01')).toBe(true)
    expect(isPastMonthCloseCutoff('2026-12-01', '2026-12-31')).toBe(false)
  })

  for (const paymentMethod of ['cash', 'transfer', 'credit_card'] as const) {
    it(`auto-approves a ${paymentMethod} receipt from last month up to the 5th`, () => {
      const plan = planTaxInvoiceDedup({
        paymentMethod, documentDate: '2026-11-24', today: '2026-12-05',
        totalSatang: 190_400, authoritativeSatang: 1_000_000, allocatedSatang: 0,
        sourceRevenueJournalExists: true, edcCashSaleExists: true,
      })
      expect(plan.action).not.toBe('manual_review_closed_vat_period')
      expect(plan.remainingSatang).toBe(809_600)
    })

    it(`sends a ${paymentMethod} receipt from last month to the accountant from the 6th`, () => {
      expect(planTaxInvoiceDedup({
        paymentMethod, documentDate: '2026-11-24', today: '2026-12-06',
        totalSatang: 190_400, authoritativeSatang: 1_000_000, allocatedSatang: 0,
        sourceRevenueJournalExists: true, edcCashSaleExists: true,
      })).toEqual({ action: 'manual_review_closed_vat_period', remainingSatang: null })
    })

    it(`sends a past-cutoff ${paymentMethod} receipt to the accountant even with no revenue pool`, () => {
      expect(planTaxInvoiceDedup({
        paymentMethod, documentDate: '2026-10-18', today: '2026-12-07',
        totalSatang: 96_400, authoritativeSatang: null, allocatedSatang: 0,
        sourceRevenueJournalExists: false, edcCashSaleExists: false,
      })).toEqual({ action: 'manual_review_closed_vat_period', remainingSatang: null })
    })
  }
})
