/**
 * The portfolio against KMI-30, by putting the same money into both.
 *
 * Every purchase buys the index on the same day with the same rupees; every sale
 * and dividend takes the same rupees out. Whatever the two are worth at the end is
 * then a fair comparison, however unevenly the money went in. KMI-30 is a total
 * return index, so the portfolio's dividends have to be counted too.
 */

import { normalizeSymbol, parseNum, userTransactionFees } from './portfolio'
import type { Dividend, Holding, IndexConstituent, Transaction } from '../types'
import type { IndexLevel } from './index-levels'

/** Longest market closure to look back across for a level (Eid can take a week). */
const MAX_LOOKBACK_DAYS = 7
const DAY_MS = 86_400_000

/** Points a year the portfolio is meant to beat the index by. */
export const TARGET_POINTS = 5

export interface CashFlow {
  date: string
  symbol: string
  /** Rupees put in; negative when a sale or dividend takes them out. */
  amount: number
}

export interface Score {
  invested: number
  returned: number
  value: number
  /** What the index would be worth after the same money in and out. */
  indexValue: number
  /** Rupees ahead of the index; negative when behind. */
  lead: number
  /** Profit as a percentage of the average money invested. */
  returnPct: number | null
  indexReturnPct: number | null
  leadPoints: number | null
}

export type ScoreboardResult =
  | { status: 'no-trades' }
  | { status: 'no-price'; symbols: string[] }
  | { status: 'old-prices'; priceDate: string; lastFlow: string }
  | { status: 'missing-levels'; from: string; to: string; days: number }
  | {
      status: 'ready'
      start: string
      end: string
      levelDate: string
      days: number
      total: Score
      bySymbol: Array<Score & { symbol: string }>
    }

const toDays = (date: string) => Math.floor(Date.parse(`${date}T00:00:00Z`) / DAY_MS)

/** The close on `date`, or the last one before it when the market was shut. */
export function levelOn(levels: IndexLevel[], date: string): IndexLevel | null {
  let found: IndexLevel | null = null
  for (const level of levels) {
    if (level.date > date) break
    found = level
  }
  return found && toDays(date) - toDays(found.date) <= MAX_LOOKBACK_DAYS ? found : null
}

export function cashFlows(transactions: Transaction[], dividends: Dividend[]): CashFlow[] {
  const trades = transactions.map((tx) => {
    const gross = parseNum(tx.quantity) * parseNum(tx.price_per_share)
    const fees = userTransactionFees(tx)
    return {
      date: tx.trade_date,
      symbol: normalizeSymbol(tx.symbol),
      amount: tx.type === 'buy' ? gross + fees : fees - gross,
    }
  })
  const paid = dividends.map((row) => ({
    date: row.payment_date,
    symbol: normalizeSymbol(row.symbol),
    amount: -parseNum(row.amount),
  }))
  return [...trades, ...paid].sort((a, b) => a.date.localeCompare(b.date))
}

function score(flows: CashFlow[], value: number, levels: IndexLevel[], end: string): Score {
  const last = levelOn(levels, end)!.close
  const endDay = toDays(end)
  const start = toDays(flows[0].date)
  let invested = 0
  let returned = 0
  let indexValue = 0
  let rupeeDays = 0
  for (const { date, amount } of flows) {
    if (amount > 0) invested += amount
    else returned -= amount
    indexValue += (amount / levelOn(levels, date)!.close) * last
    rupeeDays += amount * (endDay - toDays(date))
  }
  const averageMoney = endDay > start ? rupeeDays / (endDay - start) : 0
  const percent = (rupees: number) => (averageMoney > 0 ? (rupees / averageMoney) * 100 : null)
  return {
    invested,
    returned,
    value,
    indexValue,
    lead: value - indexValue,
    returnPct: percent(value + returned - invested),
    indexReturnPct: percent(indexValue + returned - invested),
    leadPoints: percent(value - indexValue),
  }
}

export function buildScoreboard(input: {
  transactions: Transaction[]
  dividends: Dividend[]
  holdings: Holding[]
  /** Sorted by date, oldest first. */
  levels: IndexLevel[]
  /** The day the holdings' prices are from. */
  end: string
}): ScoreboardResult {
  const { holdings, levels, end } = input
  const flows = cashFlows(input.transactions, input.dividends)
  if (flows.length === 0) return { status: 'no-trades' }

  // Shares bought after the prices were taken would count without their cost.
  const lastFlow = flows[flows.length - 1].date
  if (lastFlow > end) return { status: 'old-prices', priceDate: end, lastFlow }

  // An unpriced holding counts as worthless, which would look like a loss.
  const unpriced = holdings.filter((row) => row.currentPrice === null)
  if (unpriced.length > 0) return { status: 'no-price', symbols: unpriced.map((row) => row.symbol) }

  const missing = [...new Set([...flows.map((flow) => flow.date), end])]
    .filter((date) => !levelOn(levels, date))
    .sort()
  if (missing.length > 0) {
    return {
      status: 'missing-levels',
      from: missing[0],
      to: missing[missing.length - 1],
      days: missing.length,
    }
  }

  const values = new Map(holdings.map((row) => [normalizeSymbol(row.symbol), row.marketValue]))
  const flowsBySymbol = new Map<string, CashFlow[]>()
  for (const flow of flows) {
    flowsBySymbol.set(flow.symbol, [...(flowsBySymbol.get(flow.symbol) ?? []), flow])
  }
  const start = flows[0].date
  return {
    status: 'ready',
    start,
    end,
    levelDate: levelOn(levels, end)!.date,
    days: toDays(end) - toDays(start),
    total: score(flows, holdings.reduce((sum, row) => sum + row.marketValue, 0), levels, end),
    bySymbol: [...flowsBySymbol]
      .map(([symbol, own]) => ({ symbol, ...score(own, values.get(symbol) ?? 0, levels, end) }))
      .sort((a, b) => b.lead - a.lead),
  }
}

/** Share of the portfolio (0-100) invested differently from the index. */
export function activeShare(holdings: Holding[], constituents: IndexConstituent[]): number | null {
  if (holdings.length === 0 || constituents.length === 0) return null
  const weights = new Map(
    constituents.map((row) => [normalizeSymbol(row.symbol), parseNum(row.weight_pct)]),
  )
  let difference = 0
  for (const row of holdings) {
    const symbol = normalizeSymbol(row.symbol)
    difference += Math.abs(row.portfolioWeight - (weights.get(symbol) ?? 0))
    weights.delete(symbol)
  }
  for (const weight of weights.values()) difference += weight
  return difference / 2
}

/**
 * Points a year by which the overweight part must beat the underweight part for
 * the whole portfolio to beat the index by `target` points.
 */
export function requiredEdge(share: number | null, target = TARGET_POINTS): number | null {
  return share && share > 0 ? target / (share / 100) : null
}
