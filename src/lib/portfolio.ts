import type { PlannerConstraints } from './portfolio-settings'
import type { IndexPortfolioRule } from './portfolio-settings'
import {
  buildPreferredWeights,
  getCustomBucketSymbols,
  getTopNSymbolsFromConstituents,
} from './portfolio-settings'
import type {
  ComparisonRow,
  ComplianceFilter,
  ComplianceSummary,
  Holding,
  IndexConstituent,
  PortfolioSummary,
  ShareBuyPlan,
  ShareBuySuggestion,
  StockPrice,
  Transaction,
  WeightMode,
} from '../types'

/** Fee columns written by the broker-CSV importer (see csv-import.ts). */
const FEE_COMPONENT_KEYS = [
  'commission_amount',
  'cvt_wht',
  'secp_laga',
  'psx_laga',
  'sales_tax',
  'nccpl',
  'advance_tax',
  'cdc_charges',
] as const

/**
 * Coerce a Postgres numeric (returned as a string) to a finite number.
 * Never returns NaN — one malformed row must not poison every downstream total.
 */
export function parseNum(value: number | string | null | undefined): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0
  if (typeof value === 'string') {
    const parsed = Number.parseFloat(value.replace(/,/g, '').trim())
    return Number.isFinite(parsed) ? parsed : 0
  }
  return 0
}

/** Normalise a ticker: trim first, then strip the ex-dividend marker. */
export function normalizeSymbol(symbol: string): string {
  return symbol
    .trim()
    .toUpperCase()
    .replace(/\s*\(?XD\)?$/, '')
    .trim()
}

export function isShariahCompliant(
  symbol: string,
  prices: Map<string, StockPrice>,
  shariahSymbols?: Set<string>,
): boolean {
  const key = normalizeSymbol(symbol)
  if (shariahSymbols && shariahSymbols.size > 0) return shariahSymbols.has(key)
  return prices.get(key)?.shariah_compliant ?? false
}

export function buildPriceMap(prices: StockPrice[]): Map<string, StockPrice> {
  const map = new Map<string, StockPrice>()
  for (const p of prices) {
    map.set(normalizeSymbol(p.symbol), {
      ...p,
      symbol: normalizeSymbol(p.symbol),
      shariah_compliant: p.shariah_compliant ?? false,
    })
  }
  return map
}

export function buildShariahSymbolSet(symbols: Iterable<string>): Set<string> {
  return new Set([...symbols].map(normalizeSymbol))
}

/**
 * Total transaction cost in PKR.
 *
 * Broker-CSV rows carry an itemised breakdown, which is the source of truth:
 * the legacy `fees` column only ever held a subset of it. Manual entries have
 * no breakdown, so `fees` is used instead.
 */
export function userTransactionFees(tx: Transaction): number {
  const itemised = FEE_COMPONENT_KEYS.reduce((sum, key) => sum + parseNum(tx[key]), 0)
  return itemised > 0 ? itemised : parseNum(tx.fees)
}

/** A sell larger than the quantity held at that point in time. */
export interface OversellWarning {
  symbol: string
  tradeDate: string
  requested: number
  available: number
}

function parseTime(value: string | null | undefined): number {
  if (!value) return 0
  const time = new Date(value).getTime()
  return Number.isFinite(time) ? time : 0
}

/**
 * Chronological order with deterministic same-day tie-breaking.
 * Without intraday timestamps we cannot know the real order, so buys are
 * applied before sells on the same date; that keeps a same-day round trip
 * from being reported as an oversell.
 */
function compareTransactions(a: Transaction, b: Transaction): number {
  const byDate = parseTime(a.trade_date) - parseTime(b.trade_date)
  if (byDate !== 0) return byDate
  if (a.type !== b.type) return a.type === 'buy' ? -1 : 1

  const byCreated = parseTime(a.created_at) - parseTime(b.created_at)
  if (byCreated !== 0) return byCreated

  return (a.id ?? '').localeCompare(b.id ?? '')
}

function replayTransactions(transactions: Transaction[]): {
  state: Map<string, { qty: number; totalCost: number }>
  warnings: OversellWarning[]
} {
  const sorted = [...transactions].sort(compareTransactions)
  const state = new Map<string, { qty: number; totalCost: number }>()
  const warnings: OversellWarning[] = []

  for (const tx of sorted) {
    const symbol = normalizeSymbol(tx.symbol)
    const qty = parseNum(tx.quantity)
    if (qty <= 0) continue

    const price = parseNum(tx.price_per_share)
    const fees = userTransactionFees(tx)
    const current = state.get(symbol) ?? { qty: 0, totalCost: 0 }

    if (tx.type === 'buy') {
      current.totalCost += qty * price + fees
      current.qty += qty
    } else {
      // Never sell more than is held: clamp, and keep the basis exact by
      // subtracting the sold average cost instead of re-deriving it.
      const available = current.qty
      const sold = Math.min(qty, available)

      if (sold < qty) {
        warnings.push({ symbol, tradeDate: tx.trade_date, requested: qty, available })
      }

      if (sold > 0) {
        const avgCost = current.totalCost / available
        current.qty = available - sold
        current.totalCost = current.qty > 0 ? current.totalCost - sold * avgCost : 0
      }
    }

    if (current.qty <= 0) {
      state.delete(symbol)
    } else {
      state.set(symbol, current)
    }
  }

  return { state, warnings }
}

/** Sells that exceed the shares held at that point, for surfacing in the UI. */
export function findOversells(transactions: Transaction[]): OversellWarning[] {
  return replayTransactions(transactions).warnings
}

export function computeHoldings(
  transactions: Transaction[],
  prices: Map<string, StockPrice>,
  shariahSymbols?: Set<string>,
): Holding[] {
  const { state } = replayTransactions(transactions)

  const holdings: Holding[] = []
  let totalValue = 0

  for (const [symbol, { qty, totalCost }] of state) {
    const priceRow = prices.get(symbol)
    const currentPrice = priceRow ? parseNum(priceRow.price) : null
    const marketValue = currentPrice !== null ? qty * currentPrice : 0
    totalValue += marketValue

    const avgCost = qty > 0 ? totalCost / qty : 0
    const prevClose = priceRow?.prev_close ? parseNum(priceRow.prev_close) : null
    const dayChangePct =
      currentPrice !== null && prevClose && prevClose > 0
        ? ((currentPrice - prevClose) / prevClose) * 100
        : null

    holdings.push({
      symbol,
      quantity: qty,
      avgCost,
      currentPrice,
      marketValue,
      costBasis: totalCost,
      unrealizedPnl: marketValue - totalCost,
      portfolioWeight: 0,
      dayChangePct,
      shariahCompliant: isShariahCompliant(symbol, prices, shariahSymbols),
    })
  }

  for (const h of holdings) {
    h.portfolioWeight = totalValue > 0 ? (h.marketValue / totalValue) * 100 : 0
  }

  return holdings.sort((a, b) => b.marketValue - a.marketValue)
}

export function summarizePortfolio(holdings: Holding[]): PortfolioSummary {
  const totalValue = holdings.reduce((s, h) => s + h.marketValue, 0)
  const totalCost = holdings.reduce((s, h) => s + h.costBasis, 0)
  return {
    totalValue,
    totalCost,
    unrealizedPnl: totalValue - totalCost,
    holdings,
  }
}

export function summarizeCompliance(holdings: Holding[]): ComplianceSummary {
  let compliantValue = 0
  let nonCompliantValue = 0
  let compliantCount = 0
  let nonCompliantCount = 0

  for (const h of holdings) {
    if (h.shariahCompliant) {
      compliantValue += h.marketValue
      compliantCount += 1
    } else {
      nonCompliantValue += h.marketValue
      nonCompliantCount += 1
    }
  }

  const total = compliantValue + nonCompliantValue

  return {
    compliantValue,
    nonCompliantValue,
    compliantWeight: total > 0 ? (compliantValue / total) * 100 : 0,
    nonCompliantWeight: total > 0 ? (nonCompliantValue / total) * 100 : 0,
    compliantCount,
    nonCompliantCount,
  }
}

export function buildComparison(
  constituents: IndexConstituent[],
  holdings: Holding[],
  prices: Map<string, StockPrice>,
  shariahSymbols?: Set<string>,
  rule?: IndexPortfolioRule,
  watchlistSymbols: string[] = [],
  options?: {
    preferredWeights?: Map<string, number> | null
    topNSymbols?: Set<string>
  },
): ComparisonRow[] {
  const holdingMap = new Map(holdings.map((h) => [h.symbol, h]))
  const totalPortfolio = holdings.reduce((s, h) => s + h.marketValue, 0)
  const watchNorm = watchlistSymbols.map(normalizeSymbol)

  const preferredWeights =
    options?.preferredWeights !== undefined
      ? options.preferredWeights
      : rule
        ? buildPreferredWeights(constituents, rule, holdings, watchNorm)
        : null
  const topNSymbols =
    options?.topNSymbols ??
    (rule ? getTopNSymbolsFromConstituents(constituents, rule.topNCount) : new Set<string>())
  const customSymbols = rule
    ? new Set(getCustomBucketSymbols(holdings, topNSymbols, watchNorm))
    : new Set(getCustomBucketSymbols(holdings, topNSymbols, watchNorm))

  const rows: ComparisonRow[] = constituents.map((c) => {
    const symbol = normalizeSymbol(c.symbol)
    const holding = holdingMap.get(symbol)
    const actualIndexWeight = parseNum(c.weight_pct)
    const preferredIndexWeight = preferredWeights?.has(symbol)
      ? (preferredWeights.get(symbol) ?? 0)
      : preferredWeights
        ? 0
        : actualIndexWeight
    const portfolioWeight =
      holding && totalPortfolio > 0 ? (holding.marketValue / totalPortfolio) * 100 : 0
    const actualDrift = portfolioWeight - actualIndexWeight
    const preferredDrift = portfolioWeight - preferredIndexWeight

    return {
      symbol,
      name: c.name,
      indexWeight: actualIndexWeight,
      actualIndexWeight,
      preferredIndexWeight,
      portfolioWeight,
      drift: actualDrift,
      actualDrift,
      preferredDrift,
      quantity: holding?.quantity ?? 0,
      marketValue: holding?.marketValue ?? 0,
      indexPrice: parseNum(c.price),
      owned: !!holding && holding.quantity > 0,
      shariahCompliant: isShariahCompliant(symbol, prices, shariahSymbols),
      inTopN: topNSymbols.has(symbol),
      inCustomBucket: customSymbols.has(symbol),
    }
  })

  const seen = new Set(rows.map((r) => r.symbol))

  // Stocks owned but not in the constituent list
  for (const h of holdings) {
    if (seen.has(h.symbol)) continue
    const preferredIndexWeight = preferredWeights?.get(h.symbol) ?? 0
    const preferredDrift = h.portfolioWeight - preferredIndexWeight
    rows.push({
      symbol: h.symbol,
      name: h.symbol,
      indexWeight: preferredWeights ? preferredIndexWeight : 0,
      actualIndexWeight: 0,
      preferredIndexWeight,
      portfolioWeight: h.portfolioWeight,
      drift: preferredWeights ? preferredDrift : h.portfolioWeight,
      actualDrift: h.portfolioWeight,
      preferredDrift,
      quantity: h.quantity,
      marketValue: h.marketValue,
      indexPrice: h.currentPrice ?? 0,
      owned: h.quantity > 0,
      shariahCompliant: h.shariahCompliant,
      inTopN: topNSymbols.has(h.symbol),
      inCustomBucket: customSymbols.has(h.symbol),
    })
    seen.add(h.symbol)
  }

  // Watchlist symbols not already present (non-held / off-index)
  for (const raw of watchNorm) {
    if (seen.has(raw)) continue
    const price = prices.get(raw)
    const preferredIndexWeight = preferredWeights?.get(raw) ?? 0
    const preferredDrift = 0 - preferredIndexWeight
    rows.push({
      symbol: raw,
      name: price?.name ?? raw,
      indexWeight: preferredWeights ? preferredIndexWeight : 0,
      actualIndexWeight: 0,
      preferredIndexWeight,
      portfolioWeight: 0,
      drift: preferredWeights ? preferredDrift : 0,
      actualDrift: 0,
      preferredDrift,
      quantity: 0,
      marketValue: 0,
      indexPrice: price ? parseNum(price.price) : 0,
      owned: false,
      shariahCompliant: isShariahCompliant(raw, prices, shariahSymbols),
      inTopN: topNSymbols.has(raw),
      inCustomBucket: customSymbols.has(raw),
    })
    seen.add(raw)
  }

  return rows.sort((a, b) => a.drift - b.drift)
}

export function withWeightMode(rows: ComparisonRow[], mode: WeightMode): ComparisonRow[] {
  if (mode === 'actual') {
    return rows.map((r) => ({
      ...r,
      indexWeight: r.actualIndexWeight,
      drift: r.actualDrift,
    }))
  }
  return rows.map((r) => ({
    ...r,
    indexWeight: r.preferredIndexWeight,
    drift: r.preferredDrift,
  }))
}

export function filterByCompliance<T extends { shariahCompliant: boolean }>(
  rows: T[],
  filter: ComplianceFilter,
): T[] {
  if (filter === 'shariah') return rows.filter((r) => r.shariahCompliant)
  if (filter === 'non-shariah') return rows.filter((r) => !r.shariahCompliant)
  return rows
}

export function portfolioTopNWeight(holdings: Holding[], topSymbols: Set<string>): number {
  const total = holdings.reduce((s, h) => s + h.marketValue, 0)
  if (total <= 0) return 0
  const topValue = holdings
    .filter((h) => topSymbols.has(h.symbol))
    .reduce((s, h) => s + h.marketValue, 0)
  return (topValue / total) * 100
}

function getTopNSymbols(comparison: ComparisonRow[]): Set<string> {
  return new Set(comparison.filter((r) => r.inTopN).map((r) => r.symbol))
}

function allocateShareBuys(
  budget: number,
  comparison: ComparisonRow[],
  pool: ComparisonRow[],
): { suggestions: ShareBuySuggestion[]; totalSpend: number; leftover: number } {
  if (budget <= 0 || pool.length === 0) {
    return { suggestions: [], totalSpend: 0, leftover: budget }
  }

  const currentTotal = comparison.filter((r) => r.owned).reduce((s, r) => s + r.marketValue, 0)
  const projectedTotal = currentTotal + budget

  interface SimStock {
    symbol: string
    name: string
    indexWeight: number
    price: number
    marketValue: number
    drift: number
    plannedShares: number
  }

  const sim: SimStock[] = pool.map((r) => ({
    symbol: r.symbol,
    name: r.name,
    indexWeight: r.indexWeight,
    price: r.indexPrice,
    marketValue: r.marketValue,
    drift: r.drift,
    plannedShares: 0,
  }))

  const targetValue = (s: SimStock) => projectedTotal * (s.indexWeight / 100)

  const valueGap = (s: SimStock) => {
    const plannedValue = s.plannedShares * s.price
    return targetValue(s) - s.marketValue - plannedValue
  }

  let remaining = budget

  const gaps = sim.map((s) => Math.max(0, targetValue(s) - s.marketValue))
  const totalGap = gaps.reduce((sum, g) => sum + g, 0)

  for (let i = 0; i < sim.length; i++) {
    const s = sim[i]
    const share = totalGap > 0 ? gaps[i] / totalGap : s.indexWeight / 100
    const idealSpend = budget * share
    const shares = Math.floor(idealSpend / s.price)
    if (shares <= 0) continue

    const cost = shares * s.price
    if (cost > remaining) {
      const affordable = Math.floor(remaining / s.price)
      if (affordable <= 0) continue
      s.plannedShares = affordable
      remaining -= affordable * s.price
    } else {
      s.plannedShares = shares
      remaining -= cost
    }
  }

  while (remaining > 0) {
    const candidates = sim.filter((s) => s.price <= remaining)
    if (candidates.length === 0) break

    candidates.sort((a, b) => valueGap(b) - valueGap(a))
    const pick = candidates[0]
    if (valueGap(pick) <= 0 && sim.some((s) => s.plannedShares > 0)) break

    pick.plannedShares += 1
    remaining -= pick.price
  }

  const totalSpend = budget - remaining
  const newTotal = currentTotal + totalSpend

  const suggestions: ShareBuySuggestion[] = sim
    .filter((s) => s.plannedShares > 0)
    .map((s) => {
      const addedValue = s.plannedShares * s.price
      const newValue = s.marketValue + addedValue
      const newWeight = newTotal > 0 ? (newValue / newTotal) * 100 : 0

      return {
        symbol: s.symbol,
        name: s.name,
        shares: s.plannedShares,
        pricePerShare: s.price,
        totalCost: addedValue,
        driftBefore: s.drift,
        driftAfter: newWeight - s.indexWeight,
        indexWeight: s.indexWeight,
        remainingGap: targetValue(s) - newValue,
      }
    })

  return { suggestions, totalSpend, leftover: remaining }
}

function mergeShareSuggestions(
  parts: ShareBuySuggestion[][],
  comparison: ComparisonRow[],
  currentTotal: number,
  totalSpend: number,
): ShareBuySuggestion[] {
  const bySymbol = new Map<string, ShareBuySuggestion>()

  for (const part of parts) {
    for (const s of part) {
      const existing = bySymbol.get(s.symbol)
      if (existing) {
        existing.shares += s.shares
        existing.totalCost += s.totalCost
      } else {
        bySymbol.set(s.symbol, { ...s })
      }
    }
  }

  const newTotal = currentTotal + totalSpend

  return [...bySymbol.values()]
    .map((s) => {
      const row = comparison.find((r) => r.symbol === s.symbol)
      const marketValue = row?.marketValue ?? 0
      const newValue = marketValue + s.totalCost
      const newWeight = newTotal > 0 ? (newValue / newTotal) * 100 : 0
      const projectedTotal = newTotal
      const target = projectedTotal * (s.indexWeight / 100)

      return {
        ...s,
        driftAfter: newWeight - s.indexWeight,
        remainingGap: target - newValue,
      }
    })
    .sort((a, b) => a.driftAfter - b.driftAfter)
}

export function suggestShareBuys(
  budget: number,
  comparison: ComparisonRow[],
  shariahOnly = true,
  constraints?: PlannerConstraints,
  holdings: Holding[] = [],
  indexTopNWeightPct = 0,
  includeCustomHoldings = false,
  watchlistPlanningSymbols: string[] = [],
  prices: Map<string, StockPrice> = new Map(),
): ShareBuyPlan {
  const empty = (message?: string): ShareBuyPlan => ({
    budget,
    totalSpend: 0,
    leftover: budget,
    suggestions: [],
    message,
  })

  if (budget <= 0) return empty('Enter an investment amount.')

  const preferredComparison = withWeightMode(comparison, 'preferred')
  const weightLookup = new Map(preferredComparison.map((r) => [r.symbol, r]))
  const comparisonBySymbol = new Map(comparison.map((r) => [r.symbol, r]))

  const poolBase = preferredComparison.filter(
    (r) => r.indexWeight > 0 && r.indexPrice > 0 && (!shariahOnly || r.shariahCompliant),
  )
  if (poolBase.length === 0 && watchlistPlanningSymbols.length === 0) {
    return empty('Sync indexes from PSX to get stock prices and weights.')
  }

  const withPreferredWeight = (rows: ComparisonRow[]) =>
    rows.map((r) => {
      const pref = weightLookup.get(r.symbol)
      return pref ? { ...r, indexWeight: pref.indexWeight, drift: pref.drift } : r
    })

  const topSymbols = constraints ? getTopNSymbols(comparison) : new Set<string>()
  const includeWatchlist = watchlistPlanningSymbols.length > 0
  const useRestBucket = includeCustomHoldings || includeWatchlist

  const buildCustomPool = (restBudgetPct: number): ComparisonRow[] => {
    const symbolSet = new Set<string>()
    if (includeCustomHoldings) {
      for (const row of preferredComparison) {
        if (row.inCustomBucket) symbolSet.add(row.symbol)
      }
    }
    for (const raw of watchlistPlanningSymbols) {
      const symbol = normalizeSymbol(raw)
      if (!topSymbols.has(symbol)) symbolSet.add(symbol)
    }
    if (symbolSet.size === 0) return []

    // Prefer Settings-driven preferred weights; fall back to equal split of remainder.
    const preferredBySymbol = new Map(
      preferredComparison.map((r) => [r.symbol, r.preferredIndexWeight]),
    )
    let weightSum = 0
    for (const symbol of symbolSet) {
      weightSum += preferredBySymbol.get(symbol) ?? 0
    }
    const usePreferred = weightSum > 0
    const equalWeight = restBudgetPct / symbolSet.size

    const rows: ComparisonRow[] = []

    for (const symbol of symbolSet) {
      const existing =
        preferredComparison.find((r) => r.symbol === symbol) ??
        comparisonBySymbol.get(symbol)
      const priceRow = prices.get(symbol)
      const indexPrice =
        existing && existing.indexPrice > 0
          ? existing.indexPrice
          : priceRow
            ? parseNum(priceRow.price)
            : 0
      if (indexPrice <= 0) continue

      const shariahCompliant = existing
        ? existing.shariahCompliant
        : isShariahCompliant(symbol, prices)
      if (shariahOnly && !shariahCompliant) continue

      const marketValue = existing?.marketValue ?? 0
      const portfolioWeight = existing?.portfolioWeight ?? 0
      const owned = existing?.owned ?? false
      const targetWeight = usePreferred
        ? (preferredBySymbol.get(symbol) ?? 0)
        : equalWeight
      if (targetWeight <= 0) continue

      rows.push({
        symbol,
        name: existing?.name ?? priceRow?.name ?? symbol,
        indexWeight: targetWeight,
        actualIndexWeight: existing?.actualIndexWeight ?? 0,
        preferredIndexWeight: targetWeight,
        portfolioWeight,
        drift: portfolioWeight - targetWeight,
        actualDrift: existing?.actualDrift ?? portfolioWeight,
        preferredDrift: portfolioWeight - targetWeight,
        quantity: existing?.quantity ?? 0,
        marketValue,
        indexPrice,
        owned,
        shariahCompliant,
        inTopN: false,
        inCustomBucket: true,
      })
    }

    return rows
  }

  let suggestions: ShareBuySuggestion[] = []
  let totalSpend = 0
  let leftover = budget
  let customPoolSymbols = new Set<string>()

  if (constraints && constraints.topNBudgetPct > 0 && constraints.topNBudgetPct < 100) {
    const topPool = withPreferredWeight(
      (poolBase.length > 0 ? poolBase : preferredComparison).filter(
        (r) => topSymbols.has(r.symbol) && r.indexPrice > 0 && (!shariahOnly || r.shariahCompliant),
      ),
    )
    const restBudgetPct = 100 - constraints.topNBudgetPct
    const customPool = useRestBucket ? buildCustomPool(restBudgetPct) : []
    customPoolSymbols = new Set(customPool.map((r) => r.symbol))

    const topBudget = budget * (constraints.topNBudgetPct / 100)
    const restBudget = useRestBucket ? budget - topBudget : 0

    const topResult = allocateShareBuys(topBudget, preferredComparison, topPool)
    const customResult =
      customPool.length > 0
        ? allocateShareBuys(restBudget, preferredComparison, customPool)
        : { suggestions: [], totalSpend: 0, leftover: restBudget }

    const currentTotal = preferredComparison.filter((r) => r.owned).reduce((s, r) => s + r.marketValue, 0)
    totalSpend = topResult.totalSpend + customResult.totalSpend
    leftover = topResult.leftover + customResult.leftover + (useRestBucket ? 0 : budget - topBudget)
    suggestions = mergeShareSuggestions(
      [topResult.suggestions, customResult.suggestions],
      preferredComparison,
      currentTotal,
      totalSpend,
    )
  } else if (constraints && constraints.topNBudgetPct >= 100) {
    const topPool = withPreferredWeight(
      poolBase.filter((r) => topSymbols.has(r.symbol)),
    )
    const result = allocateShareBuys(budget, preferredComparison, topPool.length > 0 ? topPool : poolBase)
    suggestions = result.suggestions
    totalSpend = result.totalSpend
    leftover = result.leftover
  } else {
    if (poolBase.length === 0) {
      return empty('Sync indexes from PSX to get stock prices and weights.')
    }
    const result = allocateShareBuys(budget, preferredComparison, withPreferredWeight(poolBase))
    suggestions = result.suggestions
    totalSpend = result.totalSpend
    leftover = result.leftover
  }

  if (suggestions.length === 0) {
    const priced = [
      ...poolBase.map((r) => r.indexPrice),
      ...[...prices.values()].map((p) => parseNum(p.price)).filter((p) => p > 0),
    ]
    const minPrice = priced.length > 0 ? Math.min(...priced) : 0
    if (minPrice > 0 && budget < minPrice) {
      return empty(`Budget is below the cheapest stock (${formatPrice(minPrice)} per share).`)
    }
    return empty('Portfolio is aligned with the index — no underweight Shariah stocks to buy.')
  }

  const topNCount = constraints?.topNCount ?? 0
  const topNBudgetPct = constraints?.topNBudgetPct ?? 0
  const topSpend = suggestions
    .filter((s) => topSymbols.has(s.symbol))
    .reduce((sum, s) => sum + s.totalCost, 0)

  const customSpend = suggestions
    .filter((s) => customPoolSymbols.has(s.symbol) || preferredComparison.find((r) => r.symbol === s.symbol)?.inCustomBucket)
    .reduce((sum, s) => sum + s.totalCost, 0)

  return {
    budget,
    totalSpend,
    leftover,
    suggestions,
    topNMetrics: constraints
      ? {
          topNCount,
          topNBudgetPct,
          indexTopNWeightPct,
          portfolioTopNWeightPct: portfolioTopNWeight(holdings, topSymbols),
          plannedTopNSpendPct: totalSpend > 0 ? (topSpend / totalSpend) * 100 : 0,
        }
      : undefined,
    customMetrics: constraints
      ? {
          restBudgetPct: 100 - topNBudgetPct,
          symbolCount: customPoolSymbols.size || preferredComparison.filter((r) => r.inCustomBucket).length,
          plannedCustomSpendPct: totalSpend > 0 ? (customSpend / totalSpend) * 100 : 0,
          includeCustomHoldings,
          includeWatchlist,
        }
      : undefined,
  }
}

export function suggestAllocation(
  amount: number,
  comparison: ComparisonRow[],
  limit = 5,
  shariahOnly = true,
): { symbol: string; name: string; amount: number; drift: number }[] {
  const pool = shariahOnly ? comparison.filter((r) => r.shariahCompliant) : comparison
  const underweight = pool
    .filter((r) => r.drift < 0 && r.indexWeight > 0)
    .sort((a, b) => a.drift - b.drift)
    .slice(0, limit)

  if (underweight.length === 0) return []

  const totalIndexWeight = underweight.reduce((s, r) => s + r.indexWeight, 0)

  return underweight.map((r) => ({
    symbol: r.symbol,
    name: r.name,
    drift: r.drift,
    amount: totalIndexWeight > 0 ? (r.indexWeight / totalIndexWeight) * amount : amount / underweight.length,
  }))
}

export function formatPrice(value: number): string {
  return new Intl.NumberFormat('en-PK', {
    style: 'currency',
    currency: 'PKR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(value)
}

export function formatPkr(value: number): string {
  return new Intl.NumberFormat('en-PK', {
    style: 'currency',
    currency: 'PKR',
    maximumFractionDigits: 0,
  }).format(value)
}

export function formatPct(value: number, digits = 2): string {
  const sign = value > 0 ? '+' : ''
  return `${sign}${value.toFixed(digits)}%`
}

export function formatQty(value: number): string {
  return new Intl.NumberFormat('en-PK', { maximumFractionDigits: 0 }).format(value)
}

/** The day of a timestamp in Karachi, as YYYY-MM-DD. */
export const karachiDate = (timestamp: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date(timestamp))
