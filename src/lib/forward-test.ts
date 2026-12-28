/**
 * Judging the ranking on what happens after it was saved.
 *
 * The rules were fixed before any result was known: the top ten companies, bought in
 * equal amounts and held, against the average of every ranked company. That is the
 * fair comparison, because neither side counts dividends. KMI-30 is shown as well,
 * but its level includes dividends.
 */

import type { IndexLevel } from './index-levels'

export const TOP = 10
export const MIN_DAYS = 365
/** A new record this often gives more than one start date without near-copies. */
export const DAYS_BETWEEN_TESTS = 90
/** Prices this far apart are not from the same day's market. */
const MAX_LEVEL_AGE_DAYS = 7
const SHARES_CHANGED = 0.05
const SUSPICIOUS_FALL = -0.35

export interface TestEntry {
  symbol: string
  /** Null when the company had a stance but could not be ranked. */
  rank: number | null
  score: number | null
  price: number
  shares: number | null
  stance: string | null
  confidence: number | null
  fairValue: number | null
}

export interface ForwardTest {
  startedOn: string
  method: string
  entries: TestEntry[]
}

export interface CurrentQuote {
  price: number
  /** Day of the price, in Karachi. */
  date: string
  shares: number | null
}

export interface GroupResult {
  label: string
  symbols: string[]
  returnPct: number
}

export interface TestResult {
  end: string
  days: number
  finished: boolean
  top: GroupResult | null
  all: GroupResult | null
  bottom: GroupResult | null
  stances: GroupResult[]
  /** Top ten minus the average ranked company, in percentage points. */
  lead: number | null
  index: { returnPct: number; from: string; to: string } | null
  /** Companies left without a later price; they count at their last known one. */
  stale: string[]
  /** Share count or price moved so much that a split or new issue is likely. */
  check: string[]
  bySymbol: Array<TestEntry & { priceNow: number; returnPct: number }>
}

export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000)

/** The level on a day, or the last one shortly before it (weekends, holidays). */
function levelOn(levels: IndexLevel[], date: string): IndexLevel | null {
  const level = levels.filter((row) => row.date <= date).at(-1)
  return level && daysBetween(level.date, date) <= MAX_LEVEL_AGE_DAYS ? level : null
}

export function evaluateTest(
  test: ForwardTest,
  quotes: Map<string, CurrentQuote>,
  levels: IndexLevel[],
): TestResult {
  const end = test.entries.reduce((latest, entry) => {
    const date = quotes.get(entry.symbol)?.date ?? test.startedOn
    return date > latest ? date : latest
  }, test.startedOn)

  const stale: string[] = []
  const check: string[] = []
  const bySymbol = test.entries.map((entry) => {
    const quote = quotes.get(entry.symbol)
    // Dropping a company that stopped trading would hide the worst results.
    if (!quote || daysBetween(quote.date, end) > MAX_LEVEL_AGE_DAYS) stale.push(entry.symbol)
    const priceNow = quote?.price ?? entry.price
    const sharesRatio = entry.shares && quote?.shares ? quote.shares / entry.shares : 1
    const sharesChanged = Math.abs(sharesRatio - 1) > SHARES_CHANGED
    // A split or bonus gives more shares at a lower price, so count the extra shares.
    const growth = (priceNow / entry.price) * (sharesChanged ? sharesRatio : 1)
    if (sharesChanged || growth - 1 < SUSPICIOUS_FALL) check.push(entry.symbol)
    return { ...entry, priceNow, returnPct: (growth - 1) * 100 }
  })

  const group = (label: string, rows: typeof bySymbol): GroupResult | null =>
    rows.length === 0
      ? null
      : {
          label,
          symbols: rows.map((row) => row.symbol),
          returnPct: rows.reduce((sum, row) => sum + row.returnPct, 0) / rows.length,
        }

  const ranked = bySymbol
    .filter((row) => row.rank !== null)
    .sort((a, b) => a.rank! - b.rank! || a.symbol.localeCompare(b.symbol))
  // With fewer than two full groups the top and bottom would share companies.
  const enough = ranked.length >= TOP * 2
  const top = enough ? group(`Top ${TOP}`, ranked.slice(0, TOP)) : null
  const all = group(`All ${ranked.length} ranked`, ranked)

  const from = levelOn(levels, test.startedOn)
  const to = levelOn(levels, end)
  const days = daysBetween(test.startedOn, end)
  return {
    end,
    days,
    finished: days >= MIN_DAYS,
    top,
    all,
    bottom: enough ? group(`Bottom ${TOP}`, ranked.slice(-TOP)) : null,
    stances: ['buy', 'hold', 'sell'].flatMap(
      (stance) =>
        group(
          `Stance: ${stance}`,
          bySymbol.filter((row) => row.stance === stance),
        ) ?? [],
    ),
    lead: top && all ? top.returnPct - all.returnPct : null,
    index:
      from && to
        ? { returnPct: (to.close / from.close - 1) * 100, from: from.date, to: to.date }
        : null,
    stale,
    check,
    bySymbol,
  }
}

/** Why today's ranking cannot be saved as a new test, or null when it can. */
export function cannotStart(
  entries: TestEntry[],
  quotes: Map<string, CurrentQuote>,
  tests: ForwardTest[],
  today: string,
): string | null {
  const ranked = entries.filter((entry) => entry.rank !== null)
  if (ranked.length < TOP * 2) return `At least ${TOP * 2} ranked companies are needed.`
  const dates = new Set(ranked.map((entry) => quotes.get(entry.symbol)?.date))
  if (dates.size > 1) return 'The prices are from different days. Sync prices first.'
  const [date] = dates
  if (!date || daysBetween(date, today) > 4) return `Prices are from ${date}. Sync prices first.`
  const last = tests.map((test) => test.startedOn).sort().at(-1)
  if (last && daysBetween(last, date) < DAYS_BETWEEN_TESTS) {
    const wait = DAYS_BETWEEN_TESTS - daysBetween(last, date)
    return `The next ranking can be saved in ${wait} day${wait === 1 ? '' : 's'}.`
  }
  return null
}
