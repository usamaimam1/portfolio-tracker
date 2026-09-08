import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchSymbolQuotes, normalizeSymbol } from './psx-parser.ts'

const INSERT_BATCH = 200
const MAX_SYMBOLS = 100

function karachiDate() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Karachi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date())
  const value = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${value.year}-${value.month}-${value.day}`
}

export async function runWatchlistPriceSync(
  supabase: SupabaseClient,
  symbols: string[],
) {
  const unique = [...new Set(symbols.map(normalizeSymbol).filter(Boolean))].slice(0, MAX_SYMBOLS)
  if (unique.length === 0) {
    return { requested: 0, updated: 0, historyRows: 0, missing: [] as string[] }
  }

  const quotes = await fetchSymbolQuotes(unique, { concurrency: 6, historyDays: 45 })
  const quoted = new Set(quotes.map((q) => q.symbol))
  const missing = unique.filter((symbol) => !quoted.has(symbol))

  const { data: existingRows } = await supabase
    .from('stock_prices')
    .select('symbol, name, shariah_compliant')
    .in('symbol', unique)

  const existing = new Map(
    ((existingRows ?? []) as Array<{
      symbol: string
      name: string | null
      shariah_compliant: boolean | null
    }>).map((row) => [normalizeSymbol(row.symbol), row]),
  )

  const now = new Date().toISOString()
  const today = karachiDate()
  const priceRows = quotes.map((quote) => {
    const prior = existing.get(quote.symbol)
    return {
      symbol: quote.symbol,
      name: prior?.name ?? quote.symbol,
      price: quote.price,
      prev_close: quote.prev_close,
      shariah_compliant: prior?.shariah_compliant ?? false,
      updated_at: now,
    }
  })

  for (let i = 0; i < priceRows.length; i += INSERT_BATCH) {
    const batch = priceRows.slice(i, i + INSERT_BATCH)
    const { error } = await supabase.from('stock_prices').upsert(batch, { onConflict: 'symbol' })
    if (error) throw new Error(error.message)
  }

  const historyRows = quotes.flatMap((quote) => {
    const fromEod = quote.eodHistory.map((row) => ({
      symbol: quote.symbol,
      price_date: row.price_date,
      close_price: row.close_price,
      source: 'psx_watchlist',
      updated_at: now,
    }))
    // Ensure today's live print is recorded even before official EOD lands.
    if (!fromEod.some((row) => row.price_date === today)) {
      fromEod.push({
        symbol: quote.symbol,
        price_date: today,
        close_price: quote.price,
        source: 'psx_watchlist',
        updated_at: now,
      })
    }
    return fromEod
  })

  for (let i = 0; i < historyRows.length; i += INSERT_BATCH) {
    const batch = historyRows.slice(i, i + INSERT_BATCH)
    const { error } = await supabase
      .from('stock_price_history')
      .upsert(batch, { onConflict: 'symbol,price_date' })
    if (error) throw new Error(error.message)
  }

  return {
    requested: unique.length,
    updated: priceRows.length,
    historyRows: historyRows.length,
    missing,
  }
}
