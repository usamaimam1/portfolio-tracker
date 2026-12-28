/** Reads an index history file: any CSV with a date column and a closing level. */

export interface IndexLevel {
  date: string
  close: number
}

const DATE_HEADERS = ['date', 'time']
const CLOSE_HEADERS = ['close', 'price', 'last', 'closing', 'close level', 'level', 'current index']
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

function splitLine(line: string): string[] {
  const cells = line.match(/("([^"]|"")*"|[^,]*)(,|$)/g) ?? []
  return cells.map((cell) => cell.replace(/,$/, '').replace(/^"|"$/g, '').trim())
}

function isoDate(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day))
  // Rejects dates that roll over, such as 31 February.
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null
  return date.toISOString().slice(0, 10)
}

const SLASHED = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/

/**
 * Whether dates like 03/04/2026 put the month first. Guessing would shift levels
 * by months without any visible error, so an undecidable file is refused.
 */
function monthComesFirst(dates: string[]): boolean | null {
  let first = 0
  let second = 0
  for (const raw of dates) {
    const match = raw.match(SLASHED)
    if (!match) continue
    first = Math.max(first, Number(match[1]))
    second = Math.max(second, Number(match[2]))
  }
  if (first > 12 && second <= 12) return false
  if (second > 12 && first <= 12) return true
  return null
}

function parseDate(raw: string, monthFirst: boolean | null): string | null {
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (iso) return isoDate(Number(iso[1]), Number(iso[2]), Number(iso[3]))

  const slashed = raw.match(SLASHED)
  if (slashed) {
    if (monthFirst === null) return null
    const [a, b, year] = slashed.slice(1).map(Number)
    return monthFirst ? isoDate(year, a, b) : isoDate(year, b, a)
  }

  // "Dec 11, 2026", "11 Dec 2026" or "11-Dec-2026"
  const parts = raw.replace(/,/g, ' ').split(/[\s-]+/)
  if (parts.length !== 3) return null
  const at = parts.findIndex((part) => /^[a-z]/i.test(part))
  if (at !== 0 && at !== 1) return null
  const month = MONTHS.indexOf(parts[at].slice(0, 3).toLowerCase()) + 1
  const day = Number(parts[at === 0 ? 1 : 0])
  const year = Number(parts[2])
  return month > 0 && day > 0 && year > 1900 ? isoDate(year, month, day) : null
}

export function parseIndexCsv(text: string): { levels: IndexLevel[]; error: string | null } {
  const fail = (error: string) => ({ levels: [], error })
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim())
  const headers = splitLine(lines[0] ?? '').map((header) => header.toLowerCase())
  const dateAt = headers.findIndex((header) => DATE_HEADERS.includes(header))
  const closeAt = CLOSE_HEADERS.map((name) => headers.indexOf(name)).find((at) => at >= 0) ?? -1
  if (dateAt < 0 || closeAt < 0) {
    return fail('The first row must name a Date column and a Close (or Price) column.')
  }

  const rows = lines.slice(1).map(splitLine)
  const monthFirst = monthComesFirst(rows.map((row) => row[dateAt] ?? ''))
  const byDate = new Map<string, number>()
  for (const [index, row] of rows.entries()) {
    const rawDate = row[dateAt] ?? ''
    if (SLASHED.test(rawDate) && monthFirst === null) {
      return fail('Cannot tell the day from the month in this file. Use dates like 2026-12-31.')
    }
    const date = parseDate(rawDate, monthFirst)
    const close = Number((row[closeAt] ?? '').replace(/,/g, ''))
    if (!date || !(close > 0)) return fail(`Row ${index + 2} has no readable date and level.`)
    byDate.set(date, close)
  }
  if (byDate.size === 0) return fail('The file has no rows.')

  const levels = [...byDate].map(([date, close]) => ({ date, close }))
  return { levels: levels.sort((a, b) => a.date.localeCompare(b.date)), error: null }
}
