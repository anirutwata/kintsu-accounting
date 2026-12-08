import { isPastMonthCloseCutoff, monthCloseCutoff } from './taxInvoiceDedupPolicy'

// Shown to customers on the public "ขอใบกำกับภาษี" form, so this module must stay
// client-safe (no server-only imports). lib/email.ts falls back to the same number.
export const KINTSU_ADMIN_PHONE = '093-638-6471'

// Marker in the exception raised by the tax_invoice_requests insert trigger
// (migration 059), so the API can tell it apart from any other check violation.
export const MONTH_CLOSED_DB_MARKER = 'tax_invoice_month_closed'

const THAI_MONTHS = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม',
]

// Deterministic Thai long date (พ.ศ.) — independent of the device/server locale.
export function thaiLongDate(isoDate: string): string {
  const [year, month, day] = isoDate.split('-').map(Number)
  return `${day} ${THAI_MONTHS[month - 1]} ${year + 543}`
}

// A receipt from an earlier month can only be requested through the system up to
// and including the 5th of the following month (the day the month's summary goes
// to the accounting firm). After that the customer must contact the admin.
export function isTaxInvoiceRequestMonthClosed(documentDate: string, today: string): boolean {
  return isPastMonthCloseCutoff(documentDate, today)
}

export function monthClosedCustomerMessage(documentDate: string): string {
  return `บิลวันที่ ${thaiLongDate(documentDate)} เลยรอบปิดบัญชีแล้ว `
    + `(ขอใบกำกับภาษีผ่านระบบได้ถึงวันที่ ${thaiLongDate(monthCloseCutoff(documentDate))} เท่านั้น) `
    + `ไม่สามารถส่งคำขอผ่านระบบได้ กรุณาติดต่อแอดมินของร้านโดยตรง โทร ${KINTSU_ADMIN_PHONE}`
}
