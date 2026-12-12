import { userTransactionFees } from './portfolio'
import type { Transaction } from '../types'

export type TradeFlowPoint = {
  /** `YYYY-MM` */
  month: string
  bought: number
  sold: number
  /** Cash in (buys) minus cash out (sells) for the month. */
  netInvested: number
}

export type TradeFlowSummary = {
  boughtQty: number
  soldQty: number
  netQty: number
  invested: number
  proceeds: number
  avgBuyPrice: number | null
  firstMonth: string | null
  lastMonth: string | null
  months: number
}

export function monthKey(date: string): string {
  return (date ?? '').slice(0, 7)
}

function nextMonth(month: string): string {
  const [year, index] = month.split('-').map(Number)
  const nextIndex = index === 12 ? 1 : index + 1
  const nextYear = index === 12 ? year + 1 : year
  return `${nextYear}-${String(nextIndex).padStart(2, '0')}`
}

function monthRange(first: string, last: string): string[] {
  const months: string[] = []
  let current = first
  // Guard against a malformed range turning into an endless loop.
  for (let guard = 0; guard < 240 && current <= last; guard += 1) {
    months.push(current)
    current = nextMonth(current)
  }
  return months
}

/**
 * Month-by-month buy and sell activity, with months of no trading kept as gaps
 * so a pause in trading is visible rather than silently collapsed.
 */
export function buildTradeFlow(transactions: Transaction[]): {
  points: TradeFlowPoint[]
  summary: TradeFlowSummary
} {
  const byMonth = new Map<string, TradeFlowPoint>()
  let boughtQty = 0
  let soldQty = 0
  let invested = 0
  let proceeds = 0

  for (const tx of transactions) {
    const month = monthKey(tx.trade_date)
    if (!month) continue

    const quantity = Number(tx.quantity) || 0
    const price = Number(tx.price_per_share) || 0
    const fees = userTransactionFees(tx)
    const point = byMonth.get(month) ?? { month, bought: 0, sold: 0, netInvested: 0 }

    if (tx.type === 'buy') {
      point.bought += quantity
      point.netInvested += quantity * price + fees
      boughtQty += quantity
      invested += quantity * price + fees
    } else {
      point.sold += quantity
      point.netInvested -= quantity * price - fees
      soldQty += quantity
      proceeds += quantity * price - fees
    }
    byMonth.set(month, point)
  }

  const traded = [...byMonth.keys()].sort()
  const months = traded.length ? monthRange(traded[0], traded[traded.length - 1]) : []
  const points = months.map(
    (month) => byMonth.get(month) ?? { month, bought: 0, sold: 0, netInvested: 0 },
  )

  return {
    points,
    summary: {
      boughtQty,
      soldQty,
      netQty: boughtQty - soldQty,
      invested,
      proceeds,
      avgBuyPrice: boughtQty > 0 ? invested / boughtQty : null,
      firstMonth: traded[0] ?? null,
      lastMonth: traded[traded.length - 1] ?? null,
      months: points.length,
    },
  }
}

export function monthLabel(month: string): string {
  const [year, index] = month.split('-').map(Number)
  const date = new Date(Date.UTC(year, index - 1, 1))
  return new Intl.DateTimeFormat('en-PK', { month: 'short', year: '2-digit', timeZone: 'UTC' })
    .format(date)
}
