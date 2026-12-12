import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { invokeSyncIndexes } from '../lib/sync-indexes'
import { invokeSyncWatchlistPrices } from '../lib/sync-watchlist-prices'
import {
  hashFileContent,
  parseBrokerCsv,
  toImportPayload,
  type CsvImportPayload,
} from '../lib/csv-import'
import {
  dividendDedupeKey,
  parseDividendCsv,
} from '../lib/dividend-csv'
import {
  computeTopNIndexMetrics,
  DEFAULT_PORTFOLIO_SETTINGS,
  getPlannerConstraints,
  parsePortfolioSettings,
  serializePortfolioSettings,
  type PortfolioSettings,
} from '../lib/portfolio-settings'
import {
  buildComparison,
  buildPriceMap,
  buildShariahSymbolSet,
  computeHoldings,
  normalizeSymbol,
  summarizeCompliance,
  summarizePortfolio,
  suggestShareBuys,
} from '../lib/portfolio'
import type {
  BenchmarkIndex,
  Broker,
  ComparisonRow,
  ComplianceSummary,
  Dividend,
  HoldingAllocation,
  HoldingSector,
  IndexConstituent,
  IndexSync,
  PortfolioOwner,
  PortfolioSummary,
  StockPrice,
  SyncMode,
  Transaction,
  PortfolioDailySnapshot,
  UserReportSettings,
  SyncRun,
  WatchlistItem,
  WatchlistPriority,
} from '../types'

async function loadBenchmarkSymbols(): Promise<Set<string>> {
  const symbols = new Set<string>()

  for (const code of ['KMI30', 'KSE100'] as const) {
    const { data: latestSync } = await supabase
      .from('index_syncs')
      .select('id')
      .eq('index_code', code)
      .order('synced_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (!latestSync) continue

    const { data: rows } = await supabase
      .from('index_constituents')
      .select('symbol')
      .eq('sync_id', latestSync.id)

    for (const row of rows ?? []) {
      symbols.add(normalizeSymbol(row.symbol))
    }
  }

  return symbols
}

async function loadIndexSymbols(code: string): Promise<string[]> {
  const { data: latestSync } = await supabase
    .from('index_syncs')
    .select('id')
    .eq('index_code', code)
    .order('synced_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (!latestSync) return []

  const { data: rows } = await supabase
    .from('index_constituents')
    .select('symbol')
    .eq('sync_id', latestSync.id)

  return (rows ?? []).map((r) => normalizeSymbol(r.symbol))
}

/** KMIALLSHR is the full shariah listing; fall back to KMI-30 if not synced yet. */
async function loadShariahSymbols(): Promise<Set<string>> {
  const kmiAllShr = await loadIndexSymbols('KMIALLSHR')
  if (kmiAllShr.length > 0) return buildShariahSymbolSet(kmiAllShr)

  const kmi30 = await loadIndexSymbols('KMI30')
  return buildShariahSymbolSet(kmi30)
}

async function loadBenchmarkConstituents(code: BenchmarkIndex): Promise<IndexConstituent[]> {
  const { data: latestSync } = await supabase
    .from('index_syncs')
    .select('id')
    .eq('index_code', code)
    .order('synced_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (!latestSync) return []

  const { data: rows } = await supabase
    .from('index_constituents')
    .select('*')
    .eq('sync_id', latestSync.id)
    .order('weight_pct', { ascending: false })

  return (rows as IndexConstituent[]) ?? []
}

async function loadKmi30Constituents(): Promise<IndexConstituent[]> {
  return loadBenchmarkConstituents('KMI30')
}

async function loadPortfolioSettings(userId: string) {
  const { data } = await supabase
    .from('portfolio_settings')
    .select('primary_index, rules')
    .eq('user_id', userId)
    .maybeSingle()

  return parsePortfolioSettings(data)
}

export function usePortfolio(userId: string | undefined) {
  const [transactions, setTransactions] = useState<Transaction[]>([])
  const [prices, setPrices] = useState<StockPrice[]>([])
  const [syncs, setSyncs] = useState<IndexSync[]>([])
  const [constituents, setConstituents] = useState<IndexConstituent[]>([])
  const [kmi30Constituents, setKmi30Constituents] = useState<IndexConstituent[]>([])
  const [kse100Constituents, setKse100Constituents] = useState<IndexConstituent[]>([])
  const [portfolioSettings, setPortfolioSettings] = useState<PortfolioSettings>(
    DEFAULT_PORTFOLIO_SETTINGS,
  )
  const [settingsSaving, setSettingsSaving] = useState(false)
  const [benchmarkSymbols, setBenchmarkSymbols] = useState<Set<string>>(new Set())
  const [shariahSymbols, setShariahSymbols] = useState<Set<string>>(new Set())
  const [benchmark, setBenchmark] = useState<BenchmarkIndex>('KMI30')
  const [loading, setLoading] = useState(true)
  const [syncing, setSyncing] = useState<SyncMode | null>(null)
  const [snapshots, setSnapshots] = useState<PortfolioDailySnapshot[]>([])
  const [syncRuns, setSyncRuns] = useState<SyncRun[]>([])
  const [reportSettings, setReportSettings] = useState<UserReportSettings | null>(null)
  const [brokers, setBrokers] = useState<Broker[]>([])
  const [portfolioOwners, setPortfolioOwners] = useState<PortfolioOwner[]>([])
  const [holdingAllocations, setHoldingAllocations] = useState<HoldingAllocation[]>([])
  const [holdingSectors, setHoldingSectors] = useState<HoldingSector[]>([])
  const [watchlist, setWatchlist] = useState<WatchlistItem[]>([])
  const [dividends, setDividends] = useState<Dividend[]>([])
  const [error, setError] = useState<string | null>(null)

  const priceMap = useMemo(() => buildPriceMap(prices), [prices])
  const holdings = computeHoldings(transactions, priceMap, shariahSymbols)
  const summary: PortfolioSummary = summarizePortfolio(holdings)
  const compliance: ComplianceSummary = summarizeCompliance(holdings)
  const watchlistSymbols = useMemo(
    () => watchlist.map((row) => normalizeSymbol(row.symbol)),
    [watchlist],
  )
  const comparison: ComparisonRow[] = useMemo(
    () =>
      buildComparison(
        constituents,
        holdings,
        priceMap,
        shariahSymbols,
        portfolioSettings.rules[benchmark],
        watchlistSymbols,
      ),
    [
      constituents,
      holdings,
      priceMap,
      shariahSymbols,
      portfolioSettings.rules,
      benchmark,
      watchlistSymbols,
    ],
  )
  const kmi30Comparison = useMemo(
    () =>
      buildComparison(
        kmi30Constituents,
        holdings,
        priceMap,
        shariahSymbols,
        portfolioSettings.rules.KMI30,
        watchlistSymbols,
      ),
    [kmi30Constituents, holdings, priceMap, shariahSymbols, portfolioSettings.rules, watchlistSymbols],
  )
  const kse100Comparison = useMemo(
    () =>
      buildComparison(
        kse100Constituents,
        holdings,
        priceMap,
        shariahSymbols,
        portfolioSettings.rules.KSE100,
        watchlistSymbols,
      ),
    [kse100Constituents, holdings, priceMap, shariahSymbols, portfolioSettings.rules, watchlistSymbols],
  )
  const primaryComparison = useMemo(() => {
    return portfolioSettings.primaryIndex === 'KSE100' ? kse100Comparison : kmi30Comparison
  }, [portfolioSettings.primaryIndex, kse100Comparison, kmi30Comparison])

  const constituentsByIndex = useMemo(
    (): Record<BenchmarkIndex, IndexConstituent[]> => ({
      KMI30: kmi30Constituents,
      KSE100: kse100Constituents,
    }),
    [kmi30Constituents, kse100Constituents],
  )

  const uncoveredHoldings = useMemo(
    () => holdings.filter((h) => !benchmarkSymbols.has(h.symbol)),
    [holdings, benchmarkSymbols],
  )

  const loadBenchmark = useCallback(async (code: BenchmarkIndex) => {
    const { data: latestSync } = await supabase
      .from('index_syncs')
      .select('*')
      .eq('index_code', code)
      .order('synced_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (!latestSync) {
      setConstituents([])
      return
    }

    const { data: rows } = await supabase
      .from('index_constituents')
      .select('*')
      .eq('sync_id', latestSync.id)
      .order('weight_pct', { ascending: false })

    setConstituents((rows as IndexConstituent[]) ?? [])
  }, [])

  const refresh = useCallback(async () => {
    if (!userId) return
    setLoading(true)
    setError(null)

    const [
      txRes,
      priceRes,
      syncRes,
      kmi30Rows,
      kse100Rows,
      benchmarkSymbolSet,
      shariahSymbolSet,
      settings,
      snapshotRes,
      syncRunRes,
      reportRes,
      brokersRes,
      ownersRes,
      allocationsRes,
      sectorsRes,
      watchlistRes,
      dividendsRes,
    ] =
      await Promise.all([
      supabase
        .from('transactions')
        .select('*')
        .eq('user_id', userId)
        .order('trade_date', { ascending: false }),
      supabase.from('stock_prices').select('*'),
      supabase
        .from('index_syncs')
        .select('*')
        .order('synced_at', { ascending: false })
        .limit(20),
      loadKmi30Constituents(),
      loadBenchmarkConstituents('KSE100'),
      loadBenchmarkSymbols(),
      loadShariahSymbols(),
      loadPortfolioSettings(userId),
      supabase
        .from('portfolio_daily_snapshots')
        .select('*')
        .eq('user_id', userId)
        .order('snapshot_date', { ascending: false })
        .limit(30),
      supabase.from('sync_runs').select('*').order('started_at', { ascending: false }).limit(10),
      supabase.from('user_report_settings').select('*').eq('user_id', userId).maybeSingle(),
      supabase.from('brokers').select('*').eq('user_id', userId).order('name'),
      supabase.from('portfolio_owners').select('*').eq('user_id', userId).order('name'),
      supabase.from('holding_allocations').select('*').eq('user_id', userId).order('symbol'),
      supabase.from('holding_sectors').select('*').eq('user_id', userId).order('symbol'),
      supabase.from('watchlist_items').select('*').eq('user_id', userId).order('symbol'),
      supabase
        .from('dividends')
        .select('*')
        .eq('user_id', userId)
        .order('payment_date', { ascending: false }),
    ])

    if (txRes.error) setError(txRes.error.message)
    if (priceRes.error) setError(priceRes.error.message)

    setTransactions((txRes.data as Transaction[]) ?? [])
    setPrices(
      ((priceRes.data as StockPrice[]) ?? []).map((p) => ({
        ...p,
        shariah_compliant: p.shariah_compliant ?? false,
      })),
    )
    setSyncs((syncRes.data as IndexSync[]) ?? [])
    setKmi30Constituents(kmi30Rows)
    setKse100Constituents(kse100Rows)
    setBenchmarkSymbols(benchmarkSymbolSet)
    setShariahSymbols(shariahSymbolSet)
    setPortfolioSettings(settings)
    setSnapshots((snapshotRes.data as PortfolioDailySnapshot[]) ?? [])
    setSyncRuns((syncRunRes.data as SyncRun[]) ?? [])
    setReportSettings((reportRes.data as UserReportSettings) ?? null)
    setBrokers((brokersRes.data as Broker[]) ?? [])
    setPortfolioOwners((ownersRes.data as PortfolioOwner[]) ?? [])
    setHoldingAllocations((allocationsRes.data as HoldingAllocation[]) ?? [])
    setHoldingSectors((sectorsRes.data as HoldingSector[]) ?? [])
    setWatchlist((watchlistRes.data as WatchlistItem[]) ?? [])
    setDividends(
      ((dividendsRes.data as Dividend[]) ?? []).map((row) => ({
        ...row,
        event_id: row.event_id ?? null,
        security_name: row.security_name ?? null,
        financial_year: row.financial_year ?? null,
        gross_amount: row.gross_amount != null ? Number(row.gross_amount) : null,
        status: row.status ?? null,
        amount: Number(row.amount),
      })),
    )
    await loadBenchmark(benchmark)
    setLoading(false)
  }, [userId, benchmark, loadBenchmark])

  useEffect(() => {
    refresh()
  }, [refresh])

  const setBenchmarkIndex = async (code: BenchmarkIndex) => {
    setBenchmark(code)
    await loadBenchmark(code)
  }

  const addTransaction = async (tx: Omit<Transaction, 'id' | 'user_id' | 'created_at'>) => {
    if (!userId) return { error: 'Not signed in' }
    const { error: insertError } = await supabase.from('transactions').insert({
      ...tx,
      user_id: userId,
      symbol: normalizeSymbol(tx.symbol),
    })
    if (!insertError) await refresh()
    return { error: insertError?.message ?? null }
  }

  const importCsvTransactions = async (
    fileText: string,
    type: Transaction['type'],
    filename?: string,
    options?: {
      brokerId?: string | null
      portfolioOwnerId?: string | null
      tradeDate?: string | null
    },
  ) => {
    if (!userId) return { error: 'Not signed in', imported: 0, skipped: false }

    const tradeDate = options?.tradeDate?.trim() || null
    if (!tradeDate) {
      return { error: 'Select the trade date for this CSV import.', imported: 0, skipped: false }
    }

    const contentHash = await hashFileContent(`${type}\n${tradeDate}\n${fileText}`)
    const { data: existingBatch } = await supabase
      .from('transaction_import_batches')
      .select('id')
      .eq('user_id', userId)
      .eq('content_hash', contentHash)
      .maybeSingle()

    if (existingBatch) {
      return {
        error: null,
        imported: 0,
        skipped: true,
        message: 'This report was already imported for that trade date.',
      }
    }

    const parsed = parseBrokerCsv(fileText)
    if (parsed.errors.length > 0 && parsed.rows.length === 0) {
      return { error: parsed.errors.map((e) => `Row ${e.row}: ${e.message}`).join('; '), imported: 0, skipped: false }
    }

    const payloads: CsvImportPayload[] = parsed.rows.map((row) =>
      toImportPayload(type, row, tradeDate),
    )

    const { data: batch, error: batchError } = await supabase
      .from('transaction_import_batches')
      .insert({
        user_id: userId,
        content_hash: contentHash,
        transaction_type: type,
        filename: filename ?? null,
        row_count: payloads.length,
      })
      .select('id')
      .single()

    if (batchError || !batch) {
      if (batchError?.code === '23505') {
        return { error: null, imported: 0, skipped: true, message: 'This report was already imported.' }
      }
      return { error: batchError?.message ?? 'Failed to create import batch', imported: 0, skipped: false }
    }

    const rows = payloads.map((p) => ({
      ...p,
      user_id: userId,
      import_batch_id: batch.id,
      notes: null,
      broker_id: options?.brokerId ?? null,
      portfolio_owner_id: options?.portfolioOwnerId ?? null,
    }))

    const { error: insertError } = await supabase.from('transactions').insert(rows)

    if (insertError) {
      await supabase.from('transaction_import_batches').delete().eq('id', batch.id)
      if (insertError.code === '23505') {
        return { error: 'Some rows were already imported.', imported: 0, skipped: true }
      }
      return { error: insertError.message, imported: 0, skipped: false }
    }

    await refresh()
    return {
      error: parsed.errors.length > 0 ? parsed.errors.map((e) => `Row ${e.row}: ${e.message}`).join('; ') : null,
      imported: rows.length,
      skipped: false,
      message: `Imported ${rows.length} ${type} transaction(s) dated ${tradeDate}.`,
    }
  }

  const deleteImportBatch = async (batchId: string) => {
    const { error: deleteError } = await supabase
      .from('transactions')
      .delete()
      .eq('import_batch_id', batchId)
    if (!deleteError) {
      await supabase.from('transaction_import_batches').delete().eq('id', batchId)
      await refresh()
    }
    return { error: deleteError?.message ?? null }
  }

  const saveReportSettings = async (next: Partial<UserReportSettings>) => {
    if (!userId) return { error: 'Not signed in' }
    const payload = {
      user_id: userId,
      email_reports_enabled: next.email_reports_enabled ?? reportSettings?.email_reports_enabled ?? true,
      email_address: next.email_address ?? reportSettings?.email_address ?? null,
      updated_at: new Date().toISOString(),
    }
    const { error: upsertError } = await supabase
      .from('user_report_settings')
      .upsert(payload, { onConflict: 'user_id' })
    if (!upsertError) setReportSettings(payload as UserReportSettings)
    return { error: upsertError?.message ?? null }
  }

  const deleteTransaction = async (id: string) => {
    const { error: deleteError } = await supabase.from('transactions').delete().eq('id', id)
    if (!deleteError) await refresh()
    return { error: deleteError?.message ?? null }
  }

  const updateTransaction = async (
    id: string,
    patch: Partial<Omit<Transaction, 'id' | 'user_id' | 'created_at'>>,
  ) => {
    if (!userId) return { error: 'Not signed in' }
    const payload = {
      ...patch,
      ...(patch.symbol ? { symbol: normalizeSymbol(patch.symbol) } : {}),
    }
    const { error: updateError } = await supabase
      .from('transactions')
      .update(payload)
      .eq('id', id)
      .eq('user_id', userId)
    if (!updateError) await refresh()
    return { error: updateError?.message ?? null }
  }

  const upsertBroker = async (
    input: Partial<Broker> & { name: string },
  ) => {
    if (!userId) return { error: 'Not signed in' }
    const row = {
      user_id: userId,
      name: input.name.trim(),
      account_number: input.account_number ?? null,
      notes: input.notes ?? null,
      is_active: input.is_active ?? true,
      ...(input.id ? { id: input.id } : {}),
    }
    const { error: upsertError } = await supabase.from('brokers').upsert(row)
    if (!upsertError) await refresh()
    return { error: upsertError?.message ?? null }
  }

  const deleteBroker = async (id: string) => {
    const { error: deleteError } = await supabase.from('brokers').delete().eq('id', id)
    if (!deleteError) await refresh()
    return { error: deleteError?.message ?? null }
  }

  const upsertPortfolioOwner = async (
    input: Partial<PortfolioOwner> & { name: string },
  ) => {
    if (!userId) return { error: 'Not signed in' }
    const row = {
      user_id: userId,
      name: input.name.trim(),
      relationship: input.relationship ?? null,
      notes: input.notes ?? null,
      is_active: input.is_active ?? true,
      ...(input.id ? { id: input.id } : {}),
    }
    const { error: upsertError } = await supabase.from('portfolio_owners').upsert(row)
    if (!upsertError) await refresh()
    return { error: upsertError?.message ?? null }
  }

  const deletePortfolioOwner = async (id: string) => {
    const { error: deleteError } = await supabase.from('portfolio_owners').delete().eq('id', id)
    if (!deleteError) await refresh()
    return { error: deleteError?.message ?? null }
  }

  const saveHoldingAllocations = async (
    symbol: string,
    allocations: Array<{
      broker_id: string
      portfolio_owner_id: string
      quantity: number
    }>,
  ) => {
    if (!userId) return { error: 'Not signed in' }

    const { error: rpcError } = await supabase.rpc('replace_holding_allocations', {
      p_symbol: normalizeSymbol(symbol),
      p_allocations: allocations,
    })

    if (!rpcError) await refresh()
    return { error: rpcError?.message ?? null }
  }

  const setHoldingSector = async (symbol: string, sector: string | null) => {
    if (!userId) return { error: 'Not signed in' }
    const normalized = normalizeSymbol(symbol)

    if (!sector) {
      const { error: deleteError } = await supabase
        .from('holding_sectors')
        .delete()
        .eq('user_id', userId)
        .eq('symbol', normalized)
      if (!deleteError) await refresh()
      return { error: deleteError?.message ?? null }
    }

    const { error: upsertError } = await supabase.from('holding_sectors').upsert(
      {
        user_id: userId,
        symbol: normalized,
        sector,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,symbol' },
    )
    if (!upsertError) await refresh()
    return { error: upsertError?.message ?? null }
  }

  const upsertWatchlistItem = async (input: {
    symbol: string
    notes?: string | null
    target_price?: number | null
    priority?: WatchlistPriority
    include_in_planning?: boolean
  }) => {
    if (!userId) return { error: 'Not signed in' }
    const normalized = normalizeSymbol(input.symbol)
    const existing = watchlist.find((row) => row.symbol === normalized)

    const { error: upsertError } = await supabase.from('watchlist_items').upsert(
      {
        user_id: userId,
        symbol: normalized,
        notes: input.notes !== undefined ? input.notes : (existing?.notes ?? null),
        target_price:
          input.target_price !== undefined ? input.target_price : (existing?.target_price ?? null),
        priority: input.priority ?? existing?.priority ?? 'medium',
        include_in_planning:
          input.include_in_planning ?? existing?.include_in_planning ?? true,
        updated_at: new Date().toISOString(),
        ...(existing ? {} : { created_at: new Date().toISOString() }),
      },
      { onConflict: 'user_id,symbol' },
    )
    if (!upsertError) await refresh()
    return { error: upsertError?.message ?? null }
  }

  const deleteWatchlistItem = async (symbol: string) => {
    if (!userId) return { error: 'Not signed in' }
    const { error: deleteError } = await supabase
      .from('watchlist_items')
      .delete()
      .eq('user_id', userId)
      .eq('symbol', normalizeSymbol(symbol))
    if (!deleteError) await refresh()
    return { error: deleteError?.message ?? null }
  }

  const addDividend = async (
    input: Omit<Dividend, 'id' | 'user_id' | 'created_at'>,
  ) => {
    if (!userId) return { error: 'Not signed in' }
    const { error: insertError } = await supabase.from('dividends').insert({
      ...input,
      user_id: userId,
      symbol: normalizeSymbol(input.symbol),
      event_id: input.event_id?.trim() || null,
      security_name: input.security_name?.trim() || null,
      financial_year: input.financial_year?.trim() || null,
      gross_amount: input.gross_amount ?? null,
      status: input.status?.trim() || null,
    })
    if (!insertError) await refresh()
    return { error: insertError?.message ?? null }
  }

  const updateDividend = async (
    id: string,
    patch: Partial<Omit<Dividend, 'id' | 'user_id' | 'created_at'>>,
  ) => {
    if (!userId) return { error: 'Not signed in' }
    const payload = {
      ...patch,
      ...(patch.symbol ? { symbol: normalizeSymbol(patch.symbol) } : {}),
      ...(patch.event_id !== undefined ? { event_id: patch.event_id?.trim() || null } : {}),
    }
    const { error: updateError } = await supabase
      .from('dividends')
      .update(payload)
      .eq('id', id)
      .eq('user_id', userId)
    if (!updateError) await refresh()
    return { error: updateError?.message ?? null }
  }

  const deleteDividend = async (id: string) => {
    const { error: deleteError } = await supabase.from('dividends').delete().eq('id', id)
    if (!deleteError) await refresh()
    return { error: deleteError?.message ?? null }
  }

  const importDividendsCsv = async (fileText: string) => {
    if (!userId) return { error: 'Not signed in', imported: 0, skipped: 0, parseErrors: 0 }

    const parsed = parseDividendCsv(fileText)
    if (parsed.rows.length === 0 && parsed.errors.length > 0) {
      return {
        error: parsed.errors[0]?.message ?? 'Could not parse dividend CSV.',
        imported: 0,
        skipped: 0,
        parseErrors: parsed.errors.length,
      }
    }

    const existingKeys = new Set(dividends.map((row) => dividendDedupeKey(row)))
    const batchKeys = new Set<string>()
    const toInsert: Array<{
      user_id: string
      symbol: string
      payment_date: string
      amount: number
      gross_amount: number | null
      event_id: string | null
      security_name: string | null
      financial_year: string | null
      status: string | null
      dividend_per_share: null
      shares_eligible: null
      broker_id: null
      portfolio_owner_id: null
      notes: null
    }> = []

    let skipped = 0
    for (const row of parsed.rows) {
      const key = dividendDedupeKey(row)
      if (existingKeys.has(key) || batchKeys.has(key)) {
        skipped += 1
        continue
      }
      batchKeys.add(key)
      toInsert.push({
        user_id: userId,
        symbol: row.symbol,
        payment_date: row.paymentDate,
        amount: row.netAmount,
        gross_amount: row.grossAmount,
        event_id: row.eventId,
        security_name: row.securityName,
        financial_year: row.financialYear,
        status: row.status,
        dividend_per_share: null,
        shares_eligible: null,
        broker_id: null,
        portfolio_owner_id: null,
        notes: null,
      })
    }

    if (toInsert.length === 0) {
      return {
        error: null as string | null,
        imported: 0,
        skipped,
        parseErrors: parsed.errors.length,
      }
    }

    const { error: insertError } = await supabase.from('dividends').insert(toInsert)
    if (insertError) {
      return {
        error: insertError.message,
        imported: 0,
        skipped,
        parseErrors: parsed.errors.length,
      }
    }

    await refresh()
    return {
      error: null as string | null,
      imported: toInsert.length,
      skipped,
      parseErrors: parsed.errors.length,
    }
  }

  const refreshPrices = useCallback(async () => {
    const { data, error: priceError } = await supabase.from('stock_prices').select('*')
    if (priceError) {
      setError(priceError.message)
      return { error: priceError.message }
    }
    setPrices(
      ((data as StockPrice[]) ?? []).map((p) => ({
        ...p,
        shariah_compliant: p.shariah_compliant ?? false,
      })),
    )
    return { error: null as string | null }
  }, [])

  const watchlistRef = useRef(watchlist)
  watchlistRef.current = watchlist

  const refreshWatchlistPrices = useCallback(
    async (symbols?: string[]) => {
      const list =
        symbols && symbols.length > 0
          ? symbols
          : watchlistRef.current.map((row) => normalizeSymbol(row.symbol))
      if (list.length === 0) return { error: null as string | null, updated: 0 }

      try {
        const result = await invokeSyncWatchlistPrices(list)
        await refreshPrices()
        return { error: null as string | null, updated: result.updated }
      } catch (e) {
        const message = e instanceof Error ? e.message : 'Failed to refresh watchlist prices'
        return { error: message, updated: 0 }
      }
    },
    [refreshPrices],
  )

  const runSync = async (mode: SyncMode) => {
    setSyncing(mode)
    setError(null)
    try {
      const data = await invokeSyncIndexes(mode)
      await refresh()
      return { error: null, ...data }
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Sync failed'
      setError(message)
      return { error: message }
    } finally {
      setSyncing(null)
    }
  }

  const syncIndexes = () => runSync('benchmark')
  const syncListings = () => runSync('listings')
  const syncAll = () => runSync('full')

  const savePortfolioSettings = async (next: PortfolioSettings) => {
    if (!userId) return { error: 'Not signed in' }
    setSettingsSaving(true)
    const payload = { user_id: userId, ...serializePortfolioSettings(next) }
    const { error: upsertError } = await supabase
      .from('portfolio_settings')
      .upsert(payload, { onConflict: 'user_id' })

    setSettingsSaving(false)
    if (upsertError) return { error: upsertError.message }

    setPortfolioSettings(next)
    if (next.primaryIndex !== portfolioSettings.primaryIndex) {
      await loadBenchmark(next.primaryIndex)
      setBenchmark(next.primaryIndex)
    }
    return { error: null }
  }

  const suggestInvest = (
    amount: number,
    includeCustomHoldings = false,
    includeWatchlist = false,
  ) => {
    const constraints = getPlannerConstraints(portfolioSettings)
    const constituents = constituentsByIndex[portfolioSettings.primaryIndex]
    const indexTopN = computeTopNIndexMetrics(constituents, constraints.topNCount).indexWeightPct
    const watchSymbols = includeWatchlist
      ? watchlist
          .filter((row) => row.include_in_planning)
          .map((row) => normalizeSymbol(row.symbol))
      : []

    return suggestShareBuys(
      amount,
      primaryComparison,
      true,
      constraints,
      holdings,
      indexTopN,
      includeCustomHoldings,
      watchSymbols,
      priceMap,
    )
  }

  return {
    transactions,
    brokers,
    portfolioOwners,
    holdingAllocations,
    holdingSectors,
    watchlist,
    dividends,
    prices,
    syncs,
    syncRuns,
    snapshots,
    reportSettings,
    constituents,
    shariahSymbols,
    benchmark,
    holdings,
    summary,
    compliance,
    comparison,
    kmi30Comparison,
    kse100Comparison,
    primaryComparison,
    portfolioSettings,
    constituentsByIndex,
    settingsSaving,
    uncoveredHoldings,
    loading,
    syncing,
    error,
    setBenchmarkIndex,
    addTransaction,
    updateTransaction,
    deleteTransaction,
    importCsvTransactions,
    deleteImportBatch,
    upsertBroker,
    deleteBroker,
    upsertPortfolioOwner,
    deletePortfolioOwner,
    saveHoldingAllocations,
    setHoldingSector,
    upsertWatchlistItem,
    deleteWatchlistItem,
    addDividend,
    updateDividend,
    deleteDividend,
    importDividendsCsv,
    syncIndexes,
    syncListings,
    syncAll,
    suggestInvest,
    savePortfolioSettings,
    saveReportSettings,
    refresh,
    refreshPrices,
    refreshWatchlistPrices,
  }
}
