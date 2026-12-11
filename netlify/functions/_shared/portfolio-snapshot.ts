import type { SupabaseClient } from '@supabase/supabase-js'

function normalizeSymbol(symbol: string): string {
  return symbol.replace(/XD$/i, '').trim().toUpperCase()
}

function parseNum(value: unknown): number {
  if (typeof value === 'number') return value
  if (typeof value === 'string') return parseFloat(value)
  return Number(value) || 0
}

export type PortfolioSnapshot = {
  generatedAt: string
  primaryIndex: string
  topNCount: number
  topNBudgetPct: number
  restBudgetPct: number
  totalMarketValue: number
  totalCost: number
  holdings: Array<{
    symbol: string
    quantity: number
    marketValue: number
    costBasis: number
    portfolioWeight: number
    avgCost: number
    currentPrice: number | null
  }>
  watchlist: string[]
  allowlist: string[]
  topNSymbols: string[]
  allocation: {
    topNMarketPct: number
    indexCustomMarketPct: number
    offIndexMarketPct: number
    topNGapPct: number
  }
  dividendsYtdNet: number
  stances: Array<{ symbol: string; stance: string; validation: string | null; confidence: number | null }>
}

export async function buildPortfolioSnapshot(
  supabase: SupabaseClient,
  userId: string,
): Promise<PortfolioSnapshot> {
  const [
    { data: settings },
    { data: txs },
    { data: prices },
    { data: watchRows },
    { data: dividends },
    { data: stances },
  ] = await Promise.all([
    supabase.from('portfolio_settings').select('*').eq('user_id', userId).maybeSingle(),
    supabase.from('transactions').select('*').eq('user_id', userId),
    supabase.from('stock_prices').select('*'),
    supabase.from('watchlist_items').select('symbol').eq('user_id', userId),
    supabase.from('dividends').select('amount, payment_date').eq('user_id', userId),
    supabase.from('holding_ai_stances').select('symbol, stance, validation, confidence').eq('user_id', userId),
  ])

  const primaryIndex = settings?.primary_index === 'KSE100' ? 'KSE100' : 'KMI30'
  const rules = (settings?.rules ?? {}) as Record<string, Record<string, unknown>>
  const rule = rules[primaryIndex] ?? {}
  const topNCount = Number(rule.top_n_count ?? rule.topNCount ?? 15)
  const topNBudgetPct = Number(rule.top_n_budget_pct ?? rule.topNBudgetPct ?? 80)

  const { data: latestSync } = await supabase
    .from('index_syncs')
    .select('id')
    .eq('index_code', primaryIndex)
    .order('synced_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  let constituents: Array<{ symbol: string; weight_pct: number }> = []
  if (latestSync?.id) {
    const { data: rows } = await supabase
      .from('index_constituents')
      .select('symbol, weight_pct')
      .eq('sync_id', latestSync.id)
      .order('weight_pct', { ascending: false })
    constituents = ((rows ?? []) as Array<{ symbol: string; weight_pct: number | string }>).map(
      (r) => ({
        symbol: normalizeSymbol(r.symbol),
        weight_pct: parseNum(r.weight_pct),
      }),
    )
  }

  const topNSymbols = constituents.slice(0, topNCount).map((c) => c.symbol)
  const topNSet = new Set(topNSymbols)
  const indexSet = new Set(constituents.map((c) => c.symbol))

  const priceMap = new Map(
    ((prices ?? []) as Array<{ symbol: string; price: number | string }>).map((p) => [
      normalizeSymbol(p.symbol),
      parseNum(p.price),
    ]),
  )

  const state = new Map<string, { qty: number; totalCost: number }>()
  const sortedTx = [...((txs ?? []) as Array<Record<string, unknown>>)].sort(
    (a, b) =>
      new Date(String(a.trade_date)).getTime() - new Date(String(b.trade_date)).getTime(),
  )

  for (const tx of sortedTx) {
    const symbol = normalizeSymbol(String(tx.symbol ?? ''))
    const qty = parseNum(tx.quantity)
    const price = parseNum(tx.price_per_share)
    const fees =
      parseNum(tx.fees) ||
      parseNum(tx.commission_amount) +
        parseNum(tx.cvt_wht) +
        parseNum(tx.secp_laga) +
        parseNum(tx.psx_laga) +
        parseNum(tx.sales_tax) +
        parseNum(tx.nccpl) +
        parseNum(tx.advance_tax) +
        parseNum(tx.cdc_charges)
    const current = state.get(symbol) ?? { qty: 0, totalCost: 0 }
    if (tx.type === 'buy') {
      current.totalCost += qty * price + fees
      current.qty += qty
    } else if (current.qty > 0) {
      const avg = current.totalCost / current.qty
      current.qty -= qty
      current.totalCost = current.qty > 0 ? current.qty * avg : 0
    }
    if (current.qty <= 0) state.delete(symbol)
    else state.set(symbol, current)
  }

  let totalMarketValue = 0
  let totalCost = 0
  const holdingsRaw: PortfolioSnapshot['holdings'] = []
  for (const [symbol, { qty, totalCost: cost }] of state) {
    const currentPrice = priceMap.get(symbol) ?? null
    const marketValue = currentPrice != null ? qty * currentPrice : 0
    totalMarketValue += marketValue
    totalCost += cost
    holdingsRaw.push({
      symbol,
      quantity: qty,
      marketValue,
      costBasis: cost,
      portfolioWeight: 0,
      avgCost: qty > 0 ? cost / qty : 0,
      currentPrice,
    })
  }
  for (const h of holdingsRaw) {
    h.portfolioWeight = totalMarketValue > 0 ? (h.marketValue / totalMarketValue) * 100 : 0
  }
  holdingsRaw.sort((a, b) => b.marketValue - a.marketValue)

  let topNValue = 0
  let indexCustomValue = 0
  let offIndexValue = 0
  for (const h of holdingsRaw) {
    if (topNSet.has(h.symbol)) topNValue += h.marketValue
    else if (indexSet.has(h.symbol)) indexCustomValue += h.marketValue
    else offIndexValue += h.marketValue
  }

  const pct = (v: number) => (totalMarketValue > 0 ? (v / totalMarketValue) * 100 : 0)
  const topNMarketPct = pct(topNValue)
  const year = new Date().getFullYear()
  const dividendsYtdNet = ((dividends ?? []) as Array<{ amount: number; payment_date: string }>)
    .filter((d) => String(d.payment_date).startsWith(String(year)))
    .reduce((sum, d) => sum + parseNum(d.amount), 0)

  const watchlist = ((watchRows ?? []) as Array<{ symbol: string }>).map((w) =>
    normalizeSymbol(w.symbol),
  )
  const held = holdingsRaw.map((h) => h.symbol)
  const allowlist = [...new Set([...held, ...watchlist])]

  return {
    generatedAt: new Date().toISOString(),
    primaryIndex,
    topNCount,
    topNBudgetPct,
    restBudgetPct: 100 - topNBudgetPct,
    totalMarketValue,
    totalCost,
    holdings: holdingsRaw,
    watchlist,
    allowlist,
    topNSymbols,
    allocation: {
      topNMarketPct,
      indexCustomMarketPct: pct(indexCustomValue),
      offIndexMarketPct: pct(offIndexValue),
      topNGapPct: topNMarketPct - topNBudgetPct,
    },
    dividendsYtdNet,
    stances: ((stances ?? []) as Array<{
      symbol: string
      stance: string
      validation: string | null
      confidence: number | null
    }>).map((s) => ({
      symbol: normalizeSymbol(s.symbol),
      stance: s.stance,
      validation: s.validation,
      confidence: s.confidence,
    })),
  }
}
