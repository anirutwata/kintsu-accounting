import { describe, expect, it } from 'vitest'
import {
  isTaxInvoiceRequestMonthClosed,
  monthClosedCustomerMessage,
  thaiLongDate,
} from './taxInvoiceRequestMonthClose'

describe('customer tax-invoice request month-close block', () => {
  it('lets a same-month receipt through', () => {
    expect(isTaxInvoiceRequestMonthClosed('2026-12-01', '2026-12-08')).toBe(false)
  })

  it('lets last month\'s receipt through up to and including the 5th', () => {
    expect(isTaxInvoiceRequestMonthClosed('2026-11-24', '2026-12-01')).toBe(false)
    expect(isTaxInvoiceRequestMonthClosed('2026-11-24', '2026-12-05')).toBe(false)
  })

  it('blocks last month\'s receipt from the 6th, and anything older', () => {
    expect(isTaxInvoiceRequestMonthClosed('2026-11-24', '2026-12-06')).toBe(true)
    expect(isTaxInvoiceRequestMonthClosed('2026-11-30', '2026-12-08')).toBe(true)
    expect(isTaxInvoiceRequestMonthClosed('2026-10-18', '2026-11-20')).toBe(true)
  })

  it('handles the year end', () => {
    expect(isTaxInvoiceRequestMonthClosed('2026-12-31', '2027-01-05')).toBe(false)
    expect(isTaxInvoiceRequestMonthClosed('2026-12-31', '2027-01-06')).toBe(true)
  })

  it('formats Thai dates in พ.ศ.', () => {
    expect(thaiLongDate('2026-11-24')).toBe('24 พฤศจิกายน 2569')
    expect(thaiLongDate('2027-01-05')).toBe('5 มกราคม 2570')
  })

  it('tells the customer the cutoff and to contact the admin', () => {
    const message = monthClosedCustomerMessage('2026-11-24')
    expect(message).toContain('24 พฤศจิกายน 2569')
    expect(message).toContain('5 ธันวาคม 2569')
    expect(message).toContain('กรุณาติดต่อแอดมิน')
    expect(message).toContain('093-638-6471')
  })
})
