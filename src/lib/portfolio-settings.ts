import type { BenchmarkIndex, Holding, IndexConstituent } from '../types'

export type { BenchmarkIndex }

function normalizeSymbol(symbol: string): string {
  return symbol.replace(/XD$/i, '').trim().toUpperCase()
}

export type RestDistribution = 'equal' | 'custom'

export interface IndexPortfolioRule {
  topNCount: number
  topNBudgetPct: number
  enabled: boolean
  restDistribution: RestDistribution
  /** Percent of remainder bucket per symbol (should sum to 100 when custom). */
  customRestWeights: Record<string, number>
  /**
   * Whether a custom-bucket symbol should receive preferred weight.
   * Missing key defaults to true. false → 0% preferred target.
   */
  customRestShouldHold: Record<string, boolean>
}

export interface PortfolioSettings {
  primaryIndex: BenchmarkIndex
  rules: Record<BenchmarkIndex, IndexPortfolioRule>
}

export interface TopNIndexMetrics {
  topNCount: number
  indexWeightPct: number
  symbols: string[]
}

export interface CustomBucketMetrics {
  symbolCount: number
  restBudgetPct: number
  equalWeightPct: number
  symbols: string[]
  groupA: string[]
  groupB: string[]
  /** Auto-computed % of remainder per symbol (before custom overrides). */
  autoRestShares: Record<string, number>
}

export interface PlannerConstraints {
  topNCount: number
  topNBudgetPct: number
  restDistribution: RestDistribution
  customRestWeights: Record<string, number>
  customRestShouldHold: Record<string, boolean>
}

const BENCHMARK_INDEXES: BenchmarkIndex[] = ['KMI30', 'KSE100']
/** Dual-index preferred weights: KMI30 first, then KSE100. */
export const PREFERRED_INDEX_ORDER: BenchmarkIndex[] = ['KMI30', 'KSE100']

export const DEFAULT_INDEX_RULE: IndexPortfolioRule = {
  topNCount: 15,
  topNBudgetPct: 80,
  enabled: true,
  restDistribution: 'equal',
  customRestWeights: {},
  customRestShouldHold: {},
}

export const DEFAULT_PORTFOLIO_SETTINGS: PortfolioSettings = {
  primaryIndex: 'KMI30',
  rules: {
    KMI30: {
      ...DEFAULT_INDEX_RULE,
      customRestWeights: {},
      customRestShouldHold: {},
    },
    KSE100: {
      ...DEFAULT_INDEX_RULE,
      topNCount: 15,
      customRestWeights: {},
      customRestShouldHold: {},
    },
  },
}

function parseNum(value: number | string): number {
  return typeof value === 'string' ? parseFloat(value) : value
}

function normalizeBoolMap(raw: Record<string, unknown> | undefined): Record<string, boolean> {
  const out: Record<string, boolean> = {}
  if (!raw) return out
  for (const [sym, value] of Object.entries(raw)) {
    out[normalizeSymbol(sym)] = value !== false
  }
  return out
}

function normalizeRule(raw: unknown): IndexPortfolioRule {
  const r = (raw ?? {}) as Record<string, unknown>
  const customRaw = (r.custom_rest_weights ?? r.customRestWeights ?? {}) as Record<string, number>
  const customRestWeights: Record<string, number> = {}
  for (const [sym, w] of Object.entries(customRaw)) {
    customRestWeights[normalizeSymbol(sym)] = Number(w) || 0
  }

  const holdRaw = (r.custom_rest_should_hold ?? r.customRestShouldHold ?? {}) as Record<
    string,
    unknown
  >

  const restDistribution =
    r.rest_distribution === 'custom' || r.restDistribution === 'custom' ? 'custom' : 'equal'

  return {
    topNCount: Math.min(30, Math.max(1, Number(r.top_n_count ?? r.topNCount) || DEFAULT_INDEX_RULE.topNCount)),
    topNBudgetPct: Math.min(
      100,
      Math.max(0, Number(r.top_n_budget_pct ?? r.topNBudgetPct) || DEFAULT_INDEX_RULE.topNBudgetPct),
    ),
    enabled: r.enabled !== false,
    restDistribution,
    customRestWeights,
    customRestShouldHold: normalizeBoolMap(holdRaw),
  }
}

export function parsePortfolioSettings(row: {
  primary_index?: string
  rules?: unknown
} | null): PortfolioSettings {
  if (!row) {
    return {
      primaryIndex: DEFAULT_PORTFOLIO_SETTINGS.primaryIndex,
      rules: {
        KMI30: normalizeRule(DEFAULT_INDEX_RULE),
        KSE100: normalizeRule({ ...DEFAULT_INDEX_RULE, topNCount: 15 }),
      },
    }
  }

  const rawRules = (row.rules ?? {}) as Record<string, unknown>
  const rules = {} as Record<BenchmarkIndex, IndexPortfolioRule>

  for (const code of BENCHMARK_INDEXES) {
    rules[code] = normalizeRule(rawRules[code])
  }

  const primaryIndex =
    row.primary_index === 'KSE100' ? 'KSE100' : ('KMI30' as BenchmarkIndex)

  return { primaryIndex, rules }
}

export function serializePortfolioSettings(settings: PortfolioSettings) {
  const rules: Record<
    string,
    {
      top_n_count: number
      top_n_budget_pct: number
      enabled: boolean
      rest_distribution: RestDistribution
      custom_rest_weights: Record<string, number>
      custom_rest_should_hold: Record<string, boolean>
    }
  > = {}
  for (const code of BENCHMARK_INDEXES) {
    const r = settings.rules[code]
    rules[code] = {
      top_n_count: r.topNCount,
      top_n_budget_pct: r.topNBudgetPct,
      enabled: r.enabled,
      rest_distribution: r.restDistribution,
      custom_rest_weights: r.customRestWeights,
      custom_rest_should_hold: r.customRestShouldHold,
    }
  }
  return {
    primary_index: settings.primaryIndex,
    rules,
    updated_at: new Date().toISOString(),
  }
}

export function shouldHoldCustomSymbol(rule: IndexPortfolioRule, symbol: string): boolean {
  return rule.customRestShouldHold[normalizeSymbol(symbol)] !== false
}

export function getTopNSymbolsFromConstituents(
  constituents: IndexConstituent[],
  topNCount: number,
): Set<string> {
  const sorted = [...constituents].sort(
    (a, b) => parseNum(b.weight_pct) - parseNum(a.weight_pct),
  )
  return new Set(sorted.slice(0, topNCount).map((c) => normalizeSymbol(c.symbol)))
}

/** Owned holdings + watchlist symbols outside top N (includes off-index). */
export function getCustomBucketSymbols(
  holdings: Holding[],
  topNSymbols: Set<string>,
  watchlistSymbols: string[] = [],
): string[] {
  const set = new Set<string>()
  for (const h of holdings) {
    if (h.quantity > 0 && !topNSymbols.has(h.symbol)) set.add(h.symbol)
  }
  for (const raw of watchlistSymbols) {
    const symbol = normalizeSymbol(raw)
    if (!topNSymbols.has(symbol)) set.add(symbol)
  }
  return [...set].sort((a, b) => a.localeCompare(b))
}

export function computeTopNIndexMetrics(
  constituents: IndexConstituent[],
  topNCount: number,
): TopNIndexMetrics {
  const sorted = [...constituents].sort(
    (a, b) => parseNum(b.weight_pct) - parseNum(a.weight_pct),
  )
  const top = sorted.slice(0, topNCount)
  const indexWeightPct = top.reduce((sum, c) => sum + parseNum(c.weight_pct), 0)

  return {
    topNCount,
    indexWeightPct,
    symbols: top.map((c) => normalizeSymbol(c.symbol)),
  }
}

function indexWeightMap(constituents: IndexConstituent[]): Map<string, number> {
  const map = new Map<string, number>()
  for (const c of constituents) {
    map.set(normalizeSymbol(c.symbol), parseNum(c.weight_pct))
  }
  return map
}

/**
 * Split remainder across:
 * - Group A (in index, outside Top N): proportional to index weight among rest-of-index
 * - Group B (off-index holdings + non-held watchlist not in index): leftover, equally
 */
export function computeAutoRestShares(
  constituents: IndexConstituent[],
  topNSymbols: Set<string>,
  customSymbols: string[],
  restBudgetPct: number,
): { groupA: string[]; groupB: string[]; shares: Record<string, number> } {
  const weights = indexWeightMap(constituents)
  const indexSymbols = new Set(weights.keys())

  const groupA = customSymbols.filter((s) => indexSymbols.has(s))
  const groupB = customSymbols.filter((s) => !indexSymbols.has(s))

  const shares: Record<string, number> = {}
  for (const s of customSymbols) shares[s] = 0

  if (restBudgetPct <= 0 || customSymbols.length === 0) {
    return { groupA, groupB, shares }
  }

  let restOfIndexWeight = 0
  for (const [sym, w] of weights) {
    if (!topNSymbols.has(sym)) restOfIndexWeight += w
  }

  let groupATotal = 0
  if (restOfIndexWeight > 0 && groupA.length > 0) {
    for (const symbol of groupA) {
      const claim = ((weights.get(symbol) ?? 0) / restOfIndexWeight) * restBudgetPct
      shares[symbol] = claim
      groupATotal += claim
    }
  }

  const leftover = Math.max(0, restBudgetPct - groupATotal)
  if (groupB.length > 0 && leftover > 0) {
    const each = leftover / groupB.length
    for (const symbol of groupB) {
      shares[symbol] = each
    }
  } else if (groupA.length === 0 && groupB.length > 0) {
    const each = restBudgetPct / groupB.length
    for (const symbol of groupB) {
      shares[symbol] = each
    }
  } else if (groupA.length > 0 && groupB.length === 0 && groupATotal < restBudgetPct - 1e-9) {
    // No Group B — renormalize Group A to fill the remainder bucket.
    if (groupATotal > 0) {
      const scale = restBudgetPct / groupATotal
      for (const symbol of groupA) {
        shares[symbol] = (shares[symbol] ?? 0) * scale
      }
    } else {
      const each = restBudgetPct / groupA.length
      for (const symbol of groupA) shares[symbol] = each
    }
  }

  return { groupA, groupB, shares }
}

export function computeCustomBucketMetrics(
  holdings: Holding[],
  rule: IndexPortfolioRule,
  topNSymbols: Set<string>,
  constituents: IndexConstituent[] = [],
  watchlistSymbols: string[] = [],
): CustomBucketMetrics {
  const allSymbols = getCustomBucketSymbols(holdings, topNSymbols, watchlistSymbols)
  const symbols = allSymbols.filter((s) => shouldHoldCustomSymbol(rule, s))
  const restBudgetPct = 100 - rule.topNBudgetPct
  const { groupA, groupB, shares } = computeAutoRestShares(
    constituents,
    topNSymbols,
    symbols,
    restBudgetPct,
  )
  const equalWeightPct = symbols.length > 0 ? restBudgetPct / symbols.length : 0

  return {
    symbolCount: symbols.length,
    restBudgetPct,
    equalWeightPct,
    symbols: allSymbols,
    groupA,
    groupB,
    autoRestShares: shares,
  }
}

function allocateTopNWeights(
  constituents: IndexConstituent[],
  topNCount: number,
  topNBudgetPct: number,
): { weights: Map<string, number>; topNSymbols: Set<string> } {
  const sorted = [...constituents].sort(
    (a, b) => parseNum(b.weight_pct) - parseNum(a.weight_pct),
  )
  const top = sorted.slice(0, topNCount)
  const topNSymbols = new Set(top.map((c) => normalizeSymbol(c.symbol)))
  const topIndexSum = top.reduce((sum, c) => sum + parseNum(c.weight_pct), 0)
  const weights = new Map<string, number>()

  for (const c of top) {
    const symbol = normalizeSymbol(c.symbol)
    const share =
      topIndexSum > 0
        ? parseNum(c.weight_pct) / topIndexSum
        : top.length > 0
          ? 1 / top.length
          : 0
    weights.set(symbol, topNBudgetPct * share)
  }

  return { weights, topNSymbols }
}

function allocateRestWeights(
  constituents: IndexConstituent[],
  rule: IndexPortfolioRule,
  holdings: Holding[],
  topNSymbols: Set<string>,
  watchlistSymbols: string[],
): Map<string, number> {
  const restBudgetPct = 100 - rule.topNBudgetPct
  const allCustom = getCustomBucketSymbols(holdings, topNSymbols, watchlistSymbols)
  const customSymbols = allCustom.filter((s) => shouldHoldCustomSymbol(rule, s))
  const weights = new Map<string, number>()

  // Explicitly zero excluded symbols that appear in the custom universe.
  for (const symbol of allCustom) {
    if (!shouldHoldCustomSymbol(rule, symbol)) weights.set(symbol, 0)
  }

  if (customSymbols.length === 0 || restBudgetPct <= 0) return weights

  if (rule.restDistribution === 'custom') {
    const rawSum = customSymbols.reduce(
      (sum, sym) => sum + (rule.customRestWeights[sym] ?? 0),
      0,
    )
    const divisor = rawSum > 0 ? rawSum : customSymbols.length

    for (const symbol of customSymbols) {
      const share =
        rawSum > 0
          ? (rule.customRestWeights[symbol] ?? 0) / divisor
          : 1 / customSymbols.length
      weights.set(symbol, restBudgetPct * share)
    }
  } else {
    const { shares } = computeAutoRestShares(
      constituents,
      topNSymbols,
      customSymbols,
      restBudgetPct,
    )
    for (const symbol of customSymbols) {
      weights.set(symbol, shares[symbol] ?? 0)
    }
  }

  return weights
}

export function buildPreferredWeights(
  constituents: IndexConstituent[],
  rule: IndexPortfolioRule,
  holdings: Holding[],
  watchlistSymbols: string[] = [],
): Map<string, number> {
  const { weights, topNSymbols } = allocateTopNWeights(
    constituents,
    rule.topNCount,
    rule.topNBudgetPct,
  )
  const rest = allocateRestWeights(constituents, rule, holdings, topNSymbols, watchlistSymbols)
  for (const [symbol, w] of rest) {
    // Top N takes priority; never overwrite with rest.
    if (!weights.has(symbol)) weights.set(symbol, w)
  }
  return weights
}

/**
 * Preferred weights for Watchlist compare: KMI30 first, KSE100 second.
 * Top N = KMI30 Top N ∪ KSE100 Top N (KMI30 weights win on overlap).
 * Top N / remainder % come from the KMI30 rule; Group A/B uses merged indexes.
 */
export function buildDualIndexPreferredWeights(
  constituentsByIndex: Record<BenchmarkIndex, IndexConstituent[]>,
  settings: PortfolioSettings,
  holdings: Holding[],
  watchlistSymbols: string[] = [],
): Map<string, number> {
  const primary = settings.rules.KMI30
  const secondary = settings.rules.KSE100
  const kmi = constituentsByIndex.KMI30 ?? []
  const kse = constituentsByIndex.KSE100 ?? []

  const kmiTopN = getTopNSymbolsFromConstituents(kmi, primary.topNCount)
  const kseTopN = getTopNSymbolsFromConstituents(kse, secondary.topNCount)
  const topNSymbols = new Set<string>([...kmiTopN, ...kseTopN])

  const kmiW = indexWeightMap(kmi)
  const kseW = indexWeightMap(kse)
  const topEntries: { symbol: string; weight: number }[] = []

  for (const symbol of kmiTopN) {
    topEntries.push({ symbol, weight: kmiW.get(symbol) ?? 0 })
  }
  for (const symbol of kseTopN) {
    if (kmiTopN.has(symbol)) continue
    topEntries.push({ symbol, weight: kseW.get(symbol) ?? 0 })
  }

  const weights = new Map<string, number>()
  const topSum = topEntries.reduce((sum, e) => sum + e.weight, 0)
  for (const entry of topEntries) {
    const share =
      topSum > 0 ? entry.weight / topSum : topEntries.length > 0 ? 1 / topEntries.length : 0
    weights.set(entry.symbol, primary.topNBudgetPct * share)
  }

  const combined = mergeConstituentsPreferPrimary(kmi, kse)
  const rest = allocateRestWeights(combined, primary, holdings, topNSymbols, watchlistSymbols)
  for (const [symbol, w] of rest) {
    if (!weights.has(symbol)) weights.set(symbol, w)
  }
  return weights
}

export function getDualIndexTopNSymbols(
  constituentsByIndex: Record<BenchmarkIndex, IndexConstituent[]>,
  settings: PortfolioSettings,
): Set<string> {
  const kmiTopN = getTopNSymbolsFromConstituents(
    constituentsByIndex.KMI30 ?? [],
    settings.rules.KMI30.topNCount,
  )
  const kseTopN = getTopNSymbolsFromConstituents(
    constituentsByIndex.KSE100 ?? [],
    settings.rules.KSE100.topNCount,
  )
  return new Set<string>([...kmiTopN, ...kseTopN])
}

function mergeConstituentsPreferPrimary(
  primary: IndexConstituent[],
  secondary: IndexConstituent[],
): IndexConstituent[] {
  const map = new Map<string, IndexConstituent>()
  for (const c of secondary) map.set(normalizeSymbol(c.symbol), c)
  for (const c of primary) map.set(normalizeSymbol(c.symbol), c)
  return [...map.values()]
}

export function getPlannerConstraints(
  settings: PortfolioSettings,
  indexCode?: BenchmarkIndex,
): PlannerConstraints {
  const code = indexCode ?? settings.primaryIndex
  const rule = settings.rules[code]
  return {
    topNCount: rule.topNCount,
    topNBudgetPct: rule.topNBudgetPct,
    restDistribution: rule.restDistribution,
    customRestWeights: rule.customRestWeights,
    customRestShouldHold: rule.customRestShouldHold,
  }
}

export interface AllocationBucketSpend {
  id: 'topN' | 'indexCustom' | 'offIndex'
  label: string
  priority: number
  symbols: string[]
  marketValue: number
  costBasis: number
  marketPct: number
  costPct: number
  /** Target portfolio weight from Settings (null when no fixed sub-target). */
  targetPct: number | null
  gapPct: number | null
}

export interface AllocationSpendSummary {
  indexCode: BenchmarkIndex
  topNCount: number
  topNBudgetPct: number
  restBudgetPct: number
  totalMarketValue: number
  totalCostBasis: number
  buckets: AllocationBucketSpend[]
  customCombined: {
    marketValue: number
    costBasis: number
    marketPct: number
    costPct: number
    targetPct: number
    gapPct: number
    symbolCount: number
  }
  guidance: string
  priorityHint: 'fund-top-n' | 'fund-custom' | 'balanced'
}

/** Compare cost + market value in Top N vs in-index custom vs off-index vs Settings targets. */
export function summarizeAllocationSpend(
  holdings: Holding[],
  constituents: IndexConstituent[],
  rule: IndexPortfolioRule,
  indexCode: BenchmarkIndex,
): AllocationSpendSummary {
  const topNSymbols = getTopNSymbolsFromConstituents(constituents, rule.topNCount)
  const indexSymbols = new Set(constituents.map((c) => normalizeSymbol(c.symbol)))

  const totalMarketValue = holdings.reduce((sum, h) => sum + h.marketValue, 0)
  const totalCostBasis = holdings.reduce((sum, h) => sum + h.costBasis, 0)

  const topNHoldings: Holding[] = []
  const indexCustomHoldings: Holding[] = []
  const offIndexHoldings: Holding[] = []

  for (const h of holdings) {
    if (h.quantity <= 0) continue
    if (topNSymbols.has(h.symbol)) topNHoldings.push(h)
    else if (indexSymbols.has(h.symbol)) indexCustomHoldings.push(h)
    else offIndexHoldings.push(h)
  }

  const pct = (part: number, total: number) => (total > 0 ? (part / total) * 100 : 0)

  const buildBucket = (
    id: AllocationBucketSpend['id'],
    label: string,
    priority: number,
    rows: Holding[],
    targetPct: number | null,
  ): AllocationBucketSpend => {
    const marketValue = rows.reduce((sum, h) => sum + h.marketValue, 0)
    const costBasis = rows.reduce((sum, h) => sum + h.costBasis, 0)
    const marketPct = pct(marketValue, totalMarketValue)
    const costPct = pct(costBasis, totalCostBasis)
    return {
      id,
      label,
      priority,
      symbols: rows.map((h) => h.symbol).sort((a, b) => a.localeCompare(b)),
      marketValue,
      costBasis,
      marketPct,
      costPct,
      targetPct,
      gapPct: targetPct == null ? null : marketPct - targetPct,
    }
  }

  const restBudgetPct = 100 - rule.topNBudgetPct
  const buckets = [
    buildBucket(
      'topN',
      `Top ${rule.topNCount} (${indexCode})`,
      1,
      topNHoldings,
      rule.topNBudgetPct,
    ),
    buildBucket('indexCustom', 'In index · outside Top N', 2, indexCustomHoldings, null),
    buildBucket('offIndex', 'Off-index holdings', 3, offIndexHoldings, null),
  ]

  const customMarket =
    buckets[1].marketValue + buckets[2].marketValue
  const customCost = buckets[1].costBasis + buckets[2].costBasis
  const customMarketPct = pct(customMarket, totalMarketValue)
  const customCostPct = pct(customCost, totalCostBasis)
  const customCombined = {
    marketValue: customMarket,
    costBasis: customCost,
    marketPct: customMarketPct,
    costPct: customCostPct,
    targetPct: restBudgetPct,
    gapPct: customMarketPct - restBudgetPct,
    symbolCount: buckets[1].symbols.length + buckets[2].symbols.length,
  }

  const topGap = buckets[0].gapPct ?? 0
  let priorityHint: AllocationSpendSummary['priorityHint'] = 'balanced'
  let guidance: string

  if (totalMarketValue <= 0) {
    guidance = 'Add holdings to compare spend against your Top N / custom targets.'
  } else if (topGap < -2) {
    priorityHint = 'fund-top-n'
    guidance = `Top ${rule.topNCount} is ${Math.abs(topGap).toFixed(1)}pp under the ${rule.topNBudgetPct}% target — prioritize index Top N buys before custom or off-index.`
  } else if (topGap > 2) {
    priorityHint = 'fund-custom'
    guidance = `Top ${rule.topNCount} is ${topGap.toFixed(1)}pp over target — next capital can go to in-index custom, then off-index (${restBudgetPct}% remainder).`
  } else if (customCombined.gapPct > 2) {
    priorityHint = 'fund-top-n'
    guidance = `Custom bucket is overweight vs the ${restBudgetPct}% remainder — favor Top N names on the next buy.`
  } else {
    priorityHint = 'balanced'
    guidance = `Near target: ~${rule.topNBudgetPct}% Top N, ~${restBudgetPct}% custom. Keep funding in priority order — Top N, then in-index custom, then off-index.`
  }

  return {
    indexCode,
    topNCount: rule.topNCount,
    topNBudgetPct: rule.topNBudgetPct,
    restBudgetPct,
    totalMarketValue,
    totalCostBasis,
    buckets,
    customCombined,
    guidance,
    priorityHint,
  }
}

