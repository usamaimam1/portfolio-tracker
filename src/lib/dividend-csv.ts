import { normalizeSymbol } from './portfolio'

export interface DividendCsvRow {
  eventId: string | null
  symbol: string
  securityName: string | null
  financialYear: string | null
  grossAmount: number | null
  netAmount: number
  status: string | null
  paymentDate: string
  rowNumber: number
}

export interface DividendCsvParseResult {
  rows: DividendCsvRow[]
  errors: { row: number; message: string }[]
}

const HEADER_ALIASES: Record<string, string> = {
  'event id': 'event_id',
  event_id: 'event_id',
  eventid: 'event_id',
  'security symbol': 'symbol',
  symbol: 'symbol',
  scrip: 'symbol',
  'security name': 'security_name',
  security_name: 'security_name',
  name: 'security_name',
  company: 'security_name',
  'financial year': 'financial_year',
  financial_year: 'financial_year',
  fy: 'financial_year',
  'gross dividend amount (pkr)': 'gross_amount',
  'gross dividend amount': 'gross_amount',
  'gross amount (pkr)': 'gross_amount',
  'gross amount': 'gross_amount',
  gross_amount: 'gross_amount',
  gross: 'gross_amount',
  'net dividend amount (pkr)': 'net_amount',
  'net dividend amount': 'net_amount',
  'net amount (pkr)': 'net_amount',
  'net amount': 'net_amount',
  net_amount: 'net_amount',
  net: 'net_amount',
  amount: 'net_amount',
  status: 'status',
  'payment date': 'payment_date',
  payment_date: 'payment_date',
  'credit date': 'payment_date',
  date: 'payment_date',
}

function normalizeHeader(h: string): string {
  const key = h
    .trim()
    .toLowerCase()
    .replace(/\ufeff/g, '')
    .replace(/\s+/g, ' ')
  return HEADER_ALIASES[key] ?? key
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = []
  let current = ''
  let inQuotes = false

  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"'
        i += 1
        continue
      }
      inQuotes = !inQuotes
      continue
    }
    if (ch === ',' && !inQuotes) {
      cells.push(current)
      current = ''
      continue
    }
    current += ch
  }
  cells.push(current)
  return cells.map((c) => c.trim())
}

function parseAmount(raw: string): number | null {
  const cleaned = raw.replace(/,/g, '').replace(/pkr/gi, '').trim()
  if (!cleaned) return null
  const value = Number(cleaned)
  return Number.isFinite(value) ? value : null
}

/** Accept YYYY-MM-DD, DD/MM/YYYY, DD-MM-YYYY, MM/DD/YYYY when unambiguous. */
function parsePaymentDate(raw: string): string | null {
  const value = raw.trim()
  if (!value) return null

  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value

  const slash = value.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/)
  if (slash) {
    let [, a, b, y] = slash
    const year = y.length === 2 ? `20${y}` : y
    const first = Number(a)
    const second = Number(b)
    // Prefer DD/MM/YYYY (common in PK statements) when day > 12.
    let day: number
    let month: number
    if (first > 12) {
      day = first
      month = second
    } else if (second > 12) {
      month = first
      day = second
    } else {
      // Ambiguous — assume DD/MM/YYYY for local statements.
      day = first
      month = second
    }
    if (month < 1 || month > 12 || day < 1 || day > 31) return null
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  }

  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return null
  return parsed.toISOString().slice(0, 10)
}

export function parseDividendCsv(text: string): DividendCsvParseResult {
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0)

  if (lines.length === 0) {
    return { rows: [], errors: [{ row: 0, message: 'CSV is empty.' }] }
  }

  const headers = parseCsvLine(lines[0]).map(normalizeHeader)
  const col = (name: string) => headers.indexOf(name)

  const symbolIdx = col('symbol')
  const netIdx = col('net_amount')
  const dateIdx = col('payment_date')

  if (symbolIdx < 0 || netIdx < 0 || dateIdx < 0) {
    return {
      rows: [],
      errors: [
        {
          row: 1,
          message:
            'Missing required columns. Need Security Symbol, Net Dividend Amount (PKR), and Payment Date.',
        },
      ],
    }
  }

  const eventIdx = col('event_id')
  const nameIdx = col('security_name')
  const fyIdx = col('financial_year')
  const grossIdx = col('gross_amount')
  const statusIdx = col('status')

  const rows: DividendCsvRow[] = []
  const errors: { row: number; message: string }[] = []

  for (let i = 1; i < lines.length; i++) {
    const rowNumber = i + 1
    const cells = parseCsvLine(lines[i])
    if (cells.every((c) => !c.trim())) continue

    const symbol = normalizeSymbol(cells[symbolIdx] ?? '')
    const netAmount = parseAmount(cells[netIdx] ?? '')
    const paymentDate = parsePaymentDate(cells[dateIdx] ?? '')
    const eventId = eventIdx >= 0 ? (cells[eventIdx] ?? '').trim() || null : null
    const securityName = nameIdx >= 0 ? (cells[nameIdx] ?? '').trim() || null : null
    const financialYear = fyIdx >= 0 ? (cells[fyIdx] ?? '').trim() || null : null
    const grossAmount = grossIdx >= 0 ? parseAmount(cells[grossIdx] ?? '') : null
    const status = statusIdx >= 0 ? (cells[statusIdx] ?? '').trim() || null : null

    if (!symbol) {
      errors.push({ row: rowNumber, message: 'Missing security symbol.' })
      continue
    }
    if (netAmount == null || netAmount <= 0) {
      errors.push({ row: rowNumber, message: 'Invalid net dividend amount.' })
      continue
    }
    if (!paymentDate) {
      errors.push({ row: rowNumber, message: 'Invalid payment date.' })
      continue
    }

    rows.push({
      eventId,
      symbol,
      securityName,
      financialYear,
      grossAmount,
      netAmount,
      status,
      paymentDate,
      rowNumber,
    })
  }

  return { rows, errors }
}

/**
 * CDC/broker statements reuse the same Event ID across multiple credits
 * (different lots / amounts / payment dates). Deduplicate on the full credit,
 * not Event ID alone.
 */
export function dividendDedupeKey(row: {
  event_id?: string | null
  eventId?: string | null
  symbol: string
  payment_date?: string
  paymentDate?: string
  amount?: number
  netAmount?: number
}): string {
  const eventId = (row.event_id ?? row.eventId ?? '').trim()
  const symbol = normalizeSymbol(row.symbol)
  const date = row.payment_date ?? row.paymentDate ?? ''
  const net = Number(row.amount ?? row.netAmount ?? 0).toFixed(4)
  if (eventId) return `event:${eventId}|${date}|${net}`
  return `fallback:${symbol}|${date}|${net}`
}
