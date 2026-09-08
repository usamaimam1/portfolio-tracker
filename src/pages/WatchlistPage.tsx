import { useEffect, useMemo, useState } from 'react'
import { Link as RouterLink } from 'react-router-dom'
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  FormControl,
  IconButton,
  InputLabel,
  Link,
  MenuItem,
  Select,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material'
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline'
import TrendingDownIcon from '@mui/icons-material/TrendingDown'
import TrendingFlatIcon from '@mui/icons-material/TrendingFlat'
import TrendingUpIcon from '@mui/icons-material/TrendingUp'
import { EntityLabel, HoldingIcon, SectorIcon } from '../components/EntityIcon'
import {
  INDEX_FILTERS,
  inIndex,
  SymbolPickerDialog,
  weightFor,
  type EnrichedSymbolOption,
  type ListingIndexFilter,
} from '../components/SymbolPickerDialog'
import { WatchlistDetailDrawer } from '../components/WatchlistDetailDrawer'
import { usePortfolioContext } from '../context/PortfolioContext'
import { useTableSort } from '../hooks/useTableSort'
import { indexLabel } from '../lib/index-labels'
import { formatPct, formatPrice, normalizeSymbol } from '../lib/portfolio'
import { loadPsxSymbolDirectory, type PsxSymbolMeta } from '../lib/psx-symbols'
import { INVESTMENT_SECTORS, UNASSIGNED_SECTOR } from '../lib/sectors'
import { supabase } from '../lib/supabase'
import type { IndexCode, IndexConstituent, WatchlistItem } from '../types'

type WatchSortKey = 'symbol' | 'price' | 'day' | 'weight' | 'sector' | 'plan'
type IndexKey = 'KMI30' | 'KSE100' | 'ALLSHR' | 'KMIALLSHR'

async function loadIndexConstituents(code: IndexCode): Promise<IndexConstituent[]> {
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

function dayPctFor(price: number | null, prevClose: number | null): number | null {
  if (price == null || prevClose == null || prevClose === 0) return null
  return ((price - prevClose) / prevClose) * 100
}

function buildSectorFilterOptions(sectors: Iterable<string>) {
  const present = new Set(sectors)
  const known = [
    ...INVESTMENT_SECTORS.filter((sector) => present.has(sector)),
    ...[...present]
      .filter(
        (sector) =>
          sector !== UNASSIGNED_SECTOR &&
          !(INVESTMENT_SECTORS as readonly string[]).includes(sector),
      )
      .sort((a, b) => a.localeCompare(b)),
  ]
  return [...known, ...(present.has(UNASSIGNED_SECTOR) ? [UNASSIGNED_SECTOR] : [])]
}

export function WatchlistPage() {
  const {
    watchlist,
    holdings,
    prices,
    holdingSectors,
    constituentsByIndex,
    portfolioSettings,
    loading,
    upsertWatchlistItem,
    deleteWatchlistItem,
    refreshWatchlistPrices,
  } = usePortfolioContext()

  const [pickerOpen, setPickerOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [selected, setSelected] = useState<WatchlistItem | null>(null)
  const [indexFilter, setIndexFilter] = useState<ListingIndexFilter>('all')
  const [sectorFilter, setSectorFilter] = useState('all')
  const [allShrConstituents, setAllShrConstituents] = useState<IndexConstituent[]>([])
  const [kmiAllShrConstituents, setKmiAllShrConstituents] = useState<IndexConstituent[]>([])
  const [psxDirectory, setPsxDirectory] = useState<Map<string, PsxSymbolMeta>>(new Map())
  const [pricesRefreshing, setPricesRefreshing] = useState(false)
  const { sortKey, sortDir, toggle, sort } = useTableSort<WatchSortKey>('weight', 'desc')

  useEffect(() => {
    let active = true
    Promise.all([
      loadIndexConstituents('ALLSHR'),
      loadIndexConstituents('KMIALLSHR'),
      loadPsxSymbolDirectory().catch(() => new Map<string, PsxSymbolMeta>()),
    ]).then(([allShr, kmiAll, directory]) => {
      if (!active) return
      setAllShrConstituents(allShr)
      setKmiAllShrConstituents(kmiAll)
      setPsxDirectory(directory)
    })
    return () => {
      active = false
    }
  }, [])

  // Pull live PSX quotes for watchlist symbols whenever this page is focused.
  const watchlistSymbolsKey = useMemo(
    () =>
      watchlist
        .map((row) => normalizeSymbol(row.symbol))
        .sort()
        .join(','),
    [watchlist],
  )

  useEffect(() => {
    if (loading) return

    let cancelled = false
    let lastFetchAt = 0
    const MIN_INTERVAL_MS = 60_000
    const symbols = watchlistSymbolsKey ? watchlistSymbolsKey.split(',') : []

    const run = async (reason: 'mount' | 'focus') => {
      if (cancelled || document.visibilityState === 'hidden') return
      if (symbols.length === 0) return
      const now = Date.now()
      if (reason === 'focus' && now - lastFetchAt < MIN_INTERVAL_MS) return
      lastFetchAt = now

      setPricesRefreshing(true)
      const result = await refreshWatchlistPrices(symbols)
      if (cancelled) return
      setPricesRefreshing(false)

      if (result.error) {
        // Mount/focus refresh should not block the page when Netlify functions aren't running.
        if (/netlify dev/i.test(result.error)) {
          console.warn(result.error)
        } else {
          setError(result.error)
        }
        return
      }
      if (result.updated > 0 && reason === 'focus') {
        setMessage(
          `Updated prices for ${result.updated} watchlist symbol${result.updated === 1 ? '' : 's'}.`,
        )
      }
    }

    void run('mount')

    const onFocus = () => {
      void run('focus')
    }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onFocus)

    return () => {
      cancelled = true
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onFocus)
    }
  }, [loading, refreshWatchlistPrices, watchlistSymbolsKey])

  const priceMap = useMemo(() => {
    const map = new Map(prices.map((p) => [normalizeSymbol(p.symbol), p]))
    return map
  }, [prices])

  const userSectorMap = useMemo(() => {
    const map = new Map<string, string>()
    for (const row of holdingSectors) {
      map.set(normalizeSymbol(row.symbol), row.sector)
    }
    return map
  }, [holdingSectors])

  const weightMaps = useMemo(() => {
    const build = (rows: IndexConstituent[]) => {
      const map = new Map<string, number>()
      for (const row of rows) {
        map.set(normalizeSymbol(row.symbol), Number(row.weight_pct))
      }
      return map
    }
    return {
      KMI30: build(constituentsByIndex.KMI30),
      KSE100: build(constituentsByIndex.KSE100),
      ALLSHR: build(allShrConstituents),
      KMIALLSHR: build(kmiAllShrConstituents),
    } satisfies Record<IndexKey, Map<string, number>>
  }, [allShrConstituents, constituentsByIndex, kmiAllShrConstituents])

  const constituentPriceMaps = useMemo(() => {
    const maps: Record<IndexKey, Map<string, { name: string; price: number }>> = {
      KMI30: new Map(),
      KSE100: new Map(),
      ALLSHR: new Map(),
      KMIALLSHR: new Map(),
    }
    const ingest = (code: IndexKey, rows: IndexConstituent[]) => {
      for (const row of rows) {
        const symbol = normalizeSymbol(row.symbol)
        maps[code].set(symbol, { name: row.name, price: Number(row.price) })
      }
    }
    ingest('KMI30', constituentsByIndex.KMI30)
    ingest('KSE100', constituentsByIndex.KSE100)
    ingest('ALLSHR', allShrConstituents)
    ingest('KMIALLSHR', kmiAllShrConstituents)
    return maps
  }, [allShrConstituents, constituentsByIndex, kmiAllShrConstituents])

  const symbolOptions = useMemo((): EnrichedSymbolOption[] => {
    const symbols = new Set<string>()
    for (const price of prices) symbols.add(normalizeSymbol(price.symbol))
    for (const code of Object.keys(weightMaps) as IndexKey[]) {
      for (const symbol of weightMaps[code].keys()) symbols.add(symbol)
      for (const symbol of constituentPriceMaps[code].keys()) symbols.add(symbol)
    }
    // Include all PSX equities so sector/index browsing isn't limited to owned holdings
    for (const symbol of psxDirectory.keys()) symbols.add(symbol)

    const rows: EnrichedSymbolOption[] = []
    for (const symbolKey of symbols) {
      const priceRow = priceMap.get(symbolKey)
      const psx = psxDirectory.get(symbolKey)
      const weights: EnrichedSymbolOption['weights'] = {}
      const indexes: IndexKey[] = []
      for (const code of ['KMI30', 'KSE100', 'ALLSHR', 'KMIALLSHR'] as const) {
        const weight = weightMaps[code].get(symbolKey)
        if (weight != null) {
          weights[code] = weight
          indexes.push(code)
        } else if (constituentPriceMaps[code].has(symbolKey)) {
          indexes.push(code)
        }
      }
      // Until ALLSHR constituents load, keep every listed equity visible under All Share.
      if (!indexes.includes('ALLSHR') && allShrConstituents.length === 0 && (priceRow || psx)) {
        indexes.push('ALLSHR')
      }
      if (
        !indexes.includes('KMIALLSHR') &&
        kmiAllShrConstituents.length === 0 &&
        priceRow?.shariah_compliant
      ) {
        indexes.push('KMIALLSHR')
      }

      const fallbackQuote =
        constituentPriceMaps.KMI30.get(symbolKey) ??
        constituentPriceMaps.KSE100.get(symbolKey) ??
        constituentPriceMaps.KMIALLSHR.get(symbolKey) ??
        constituentPriceMaps.ALLSHR.get(symbolKey)

      const price = priceRow
        ? Number(priceRow.price)
        : fallbackQuote
          ? fallbackQuote.price
          : 0
      if (!Number.isFinite(price) || price <= 0) continue

      rows.push({
        symbol: symbolKey,
        name: priceRow?.name ?? psx?.name ?? fallbackQuote?.name ?? symbolKey,
        price,
        shariahCompliant: Boolean(
          priceRow?.shariah_compliant || indexes.includes('KMIALLSHR') || indexes.includes('KMI30'),
        ),
        sector: userSectorMap.get(symbolKey) ?? psx?.sector ?? UNASSIGNED_SECTOR,
        weights,
        indexes,
      })
    }

    return rows.sort((a, b) => a.symbol.localeCompare(b.symbol))
  }, [
    allShrConstituents.length,
    constituentPriceMaps,
    kmiAllShrConstituents.length,
    priceMap,
    prices,
    psxDirectory,
    userSectorMap,
    weightMaps,
  ])

  const optionBySymbol = useMemo(() => {
    const map = new Map(symbolOptions.map((option) => [option.symbol, option]))
    return map
  }, [symbolOptions])

  const watchSymbols = useMemo(
    () => new Set(watchlist.map((row) => row.symbol)),
    [watchlist],
  )

  const ownedSymbols = useMemo(
    () =>
      new Set(
        holdings
          .filter((holding) => holding.quantity > 0)
          .map((holding) => normalizeSymbol(holding.symbol)),
      ),
    [holdings],
  )

  const pageSectorOptions = useMemo(
    () =>
      buildSectorFilterOptions(
        watchlist.map((row) => {
          const option = optionBySymbol.get(row.symbol)
          return (
            option?.sector ??
            userSectorMap.get(normalizeSymbol(row.symbol)) ??
            psxDirectory.get(normalizeSymbol(row.symbol))?.sector ??
            UNASSIGNED_SECTOR
          )
        }),
      ),
    [optionBySymbol, psxDirectory, userSectorMap, watchlist],
  )
  const filteredRows = useMemo(() => {
    const rows = watchlist
      .map((row) => {
        const option = optionBySymbol.get(row.symbol)
        const price = priceMap.get(row.symbol)
        const last = price ? Number(price.price) : null
        const prev = price?.prev_close != null ? Number(price.prev_close) : null
        const dayPct = dayPctFor(last, prev)
        const sector =
          option?.sector ??
          userSectorMap.get(row.symbol) ??
          psxDirectory.get(row.symbol)?.sector ??
          UNASSIGNED_SECTOR
        const enriched: EnrichedSymbolOption = option ?? {
          symbol: row.symbol,
          name: price?.name ?? row.symbol,
          price: last ?? 0,
          shariahCompliant: price?.shariah_compliant ?? false,
          sector,
          weights: {},
          indexes: [],
        }
        return {
          item: row,
          option: enriched,
          last,
          dayPct,
          sector,
          weight: weightFor(enriched, indexFilter),
        }
      })
      .filter((row) => {
        if (!inIndex(row.option, indexFilter)) return false
        if (sectorFilter !== 'all' && row.sector !== sectorFilter) return false
        return true
      })

    return sort(rows, {
      symbol: (row) => row.item.symbol,
      price: (row) => row.last,
      day: (row) => row.dayPct,
      weight: (row) => row.weight,
      sector: (row) => row.sector,
      plan: (row) => row.item.include_in_planning,
    })
  }, [
    indexFilter,
    optionBySymbol,
    priceMap,
    psxDirectory,
    sectorFilter,
    sort,
    userSectorMap,
    watchlist,
  ])

  const stats = useMemo(() => {
    let advancing = 0
    let declining = 0
    let unchanged = 0
    let planning = 0
    let daySum = 0
    let dayCount = 0
    let weightSum = 0

    for (const row of filteredRows) {
      if (row.item.include_in_planning) planning += 1
      if (row.dayPct == null) {
        // skip
      } else if (row.dayPct > 0.005) advancing += 1
      else if (row.dayPct < -0.005) declining += 1
      else unchanged += 1

      if (row.dayPct != null) {
        daySum += row.dayPct
        dayCount += 1
      }
      if (row.weight != null) weightSum += row.weight
    }

    return {
      count: filteredRows.length,
      advancing,
      declining,
      unchanged,
      planning,
      avgDayPct: dayCount > 0 ? daySum / dayCount : null,
      weightSum,
    }
  }, [filteredRows])

  const selectedLive = useMemo(
    () => (selected ? watchlist.find((row) => row.symbol === selected.symbol) ?? selected : null),
    [selected, watchlist],
  )

  const defaultPickerIndex =
    portfolioSettings.primaryIndex === 'KSE100' ? 'KSE100' : 'KMI30'

  const addFromPicker = async (itemSymbol: string) => {
    setError(null)
    const { error: saveError } = await upsertWatchlistItem({
      symbol: itemSymbol,
      include_in_planning: true,
    })
    if (saveError) {
      setError(saveError)
      return
    }
    setMessage(`${itemSymbol} added to watchlist.`)
  }

  const removeFromPicker = async (itemSymbol: string) => {
    setError(null)
    if (selected?.symbol === itemSymbol) setSelected(null)
    const { error: deleteError } = await deleteWatchlistItem(itemSymbol)
    if (deleteError) {
      setError(deleteError)
      return
    }
    setMessage(`${itemSymbol} removed from watchlist.`)
  }

  const saveNotes = async (itemSymbol: string, nextNotes: string | null) => {
    setError(null)
    const { error: saveError } = await upsertWatchlistItem({
      symbol: itemSymbol,
      notes: nextNotes,
    })
    if (saveError) setError(saveError)
  }

  const togglePlanning = async (itemSymbol: string, include: boolean) => {
    setError(null)
    const { error: saveError } = await upsertWatchlistItem({
      symbol: itemSymbol,
      include_in_planning: include,
    })
    if (saveError) setError(saveError)
  }

  const th = (label: string, key: WatchSortKey, align: 'left' | 'right' | 'center' = 'left') => (
    <TableCell
      align={align}
      onClick={() => toggle(key)}
      sx={{ cursor: 'pointer', whiteSpace: 'nowrap' }}
    >
      {label}
      {sortKey === key ? (sortDir === 'asc' ? ' ↑' : ' ↓') : ''}
    </TableCell>
  )

  if (loading) return <Typography color="text.secondary">Loading…</Typography>

  const filterLabel = [
    indexFilter === 'all' ? 'All indexes' : indexLabel(indexFilter),
    sectorFilter === 'all' ? 'All sectors' : sectorFilter,
  ].join(' · ')

  return (
    <Stack spacing={3}>
      <Box>
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          spacing={1.5}
          justifyContent="space-between"
          alignItems={{ xs: 'stretch', sm: 'flex-start' }}
        >
          <Box>
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
              <Typography variant="h5">Watchlist</Typography>
              {pricesRefreshing && (
                <Chip size="small" label="Refreshing prices…" color="info" variant="outlined" />
              )}
            </Stack>
            <Typography variant="body2" color="text.secondary">
              Track listings you are considering. Prices refresh when you open this page. Click a row
              for price history. Toggle Plan, then enable “Include watchlist” on the{' '}
              <Link component={RouterLink} to="/planner">
                Planner
              </Link>{' '}
              to share the custom remainder budget.
            </Typography>
          </Box>
          <Button variant="contained" onClick={() => setPickerOpen(true)} sx={{ flexShrink: 0 }}>
            Add to watchlist
          </Button>
        </Stack>
      </Box>

      {error && (
        <Alert severity="error" onClose={() => setError(null)}>
          {error}
        </Alert>
      )}
      {message && (
        <Alert severity="success" onClose={() => setMessage(null)}>
          {message}
        </Alert>
      )}

      <Card>
        <CardContent>
          <Typography variant="subtitle2" sx={{ mb: 1.5 }}>
            Filters
          </Typography>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
            <FormControl size="small" sx={{ minWidth: 180, flex: 1 }}>
              <InputLabel>Index</InputLabel>
              <Select
                label="Index"
                value={indexFilter}
                onChange={(e) => setIndexFilter(e.target.value as ListingIndexFilter)}
              >
                {INDEX_FILTERS.map((item) => (
                  <MenuItem key={item.value} value={item.value}>
                    {item.label}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
            <FormControl size="small" sx={{ minWidth: 220, flex: 1.3 }}>
              <InputLabel>Sector</InputLabel>
              <Select
                label="Sector"
                value={sectorFilter}
                onChange={(e) => setSectorFilter(e.target.value)}
              >
                <MenuItem value="all">All sectors</MenuItem>
                {pageSectorOptions.map((sector) => (
                  <MenuItem key={sector} value={sector}>
                    <Stack direction="row" spacing={1} alignItems="center">
                      <SectorIcon sector={sector} />
                      <span>{sector}</span>
                    </Stack>
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
          </Stack>
        </CardContent>
      </Card>

      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
        {[
          ['Symbols', String(stats.count), filterLabel],
          [
            'Day trend',
            `${stats.advancing}↑ · ${stats.declining}↓`,
            `${stats.unchanged} flat · avg ${stats.avgDayPct == null ? '—' : formatPct(stats.avgDayPct)}`,
          ],
          [
            'Index weight',
            indexFilter === 'all' ? '—' : `${stats.weightSum.toFixed(2)}%`,
            indexFilter === 'all' ? 'Select an index to sum weights' : indexLabel(indexFilter),
          ],
          ['In planner', String(stats.planning), 'Planning-enabled symbols'],
        ].map(([label, value, detail]) => (
          <Card key={label} sx={{ flex: 1 }}>
            <CardContent>
              <Typography variant="overline" color="text.secondary">
                {label}
              </Typography>
              <Typography variant="h5">{value}</Typography>
              <Typography variant="caption" color="text.secondary">
                {detail}
              </Typography>
            </CardContent>
          </Card>
        ))}
      </Stack>

      <Card>
        <CardContent sx={{ p: 0, '&:last-child': { pb: 0 } }}>
          {watchlist.length === 0 ? (
            <Typography variant="body2" color="text.secondary" sx={{ p: 3 }}>
              No watchlist symbols yet. Use “Add to watchlist” to pick listings.
            </Typography>
          ) : filteredRows.length === 0 ? (
            <Typography variant="body2" color="text.secondary" sx={{ p: 3 }}>
              No symbols match {filterLabel}.
            </Typography>
          ) : (
            <Table size="small">
              <TableHead>
                <TableRow>
                  {th('Symbol', 'symbol')}
                  {th('Sector', 'sector')}
                  {th('Weight', 'weight', 'right')}
                  {th('Price', 'price', 'right')}
                  {th('Day', 'day', 'right')}
                  <TableCell>Notes</TableCell>
                  {th('Plan', 'plan', 'center')}
                  <TableCell align="right"> </TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {filteredRows.map(({ item: row, last, dayPct, sector, weight }) => {
                  const price = priceMap.get(row.symbol)
                  const TrendIcon =
                    dayPct == null
                      ? TrendingFlatIcon
                      : dayPct >= 0
                        ? TrendingUpIcon
                        : TrendingDownIcon

                  return (
                    <TableRow
                      key={row.symbol}
                      hover
                      selected={selectedLive?.symbol === row.symbol}
                      onClick={() => setSelected(row)}
                      sx={{ cursor: 'pointer' }}
                    >
                      <TableCell>
                        <Stack direction="row" spacing={1} alignItems="center">
                          <EntityLabel
                            icon={<HoldingIcon symbol={row.symbol} />}
                            primary={row.symbol}
                            secondary={price?.name ?? undefined}
                          />
                          {ownedSymbols.has(row.symbol) && (
                            <Chip size="small" label="Held" color="primary" variant="outlined" />
                          )}
                        </Stack>
                      </TableCell>
                      <TableCell>
                        <Stack direction="row" spacing={1} alignItems="center">
                          <SectorIcon sector={sector} />
                          <Typography variant="body2" noWrap sx={{ maxWidth: 160 }}>
                            {sector}
                          </Typography>
                        </Stack>
                      </TableCell>
                      <TableCell align="right">
                        {weight != null ? `${weight.toFixed(2)}%` : '—'}
                      </TableCell>
                      <TableCell align="right">
                        {last != null ? formatPrice(last) : '—'}
                      </TableCell>
                      <TableCell align="right">
                        <Stack
                          direction="row"
                          spacing={0.5}
                          alignItems="center"
                          justifyContent="flex-end"
                          sx={{
                            color:
                              dayPct == null
                                ? 'text.secondary'
                                : dayPct >= 0
                                  ? 'success.main'
                                  : 'error.main',
                            fontWeight: 600,
                          }}
                        >
                          <TrendIcon sx={{ fontSize: 18 }} />
                          <span>{dayPct == null ? '—' : formatPct(dayPct)}</span>
                        </Stack>
                      </TableCell>
                      <TableCell sx={{ maxWidth: 220 }}>
                        <Typography variant="body2" noWrap color="text.secondary">
                          {row.notes || '—'}
                        </Typography>
                      </TableCell>
                      <TableCell align="center" onClick={(e) => e.stopPropagation()}>
                        <Switch
                          size="small"
                          checked={row.include_in_planning}
                          onChange={(e) => void togglePlanning(row.symbol, e.target.checked)}
                        />
                      </TableCell>
                      <TableCell align="right" onClick={(e) => e.stopPropagation()}>
                        <IconButton
                          color="error"
                          size="small"
                          onClick={() => {
                            if (confirm(`Remove ${row.symbol} from watchlist?`)) {
                              if (selectedLive?.symbol === row.symbol) setSelected(null)
                              void deleteWatchlistItem(row.symbol)
                            }
                          }}
                        >
                          <DeleteOutlineIcon fontSize="small" />
                        </IconButton>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <WatchlistDetailDrawer
        item={selectedLive}
        price={selectedLive ? priceMap.get(selectedLive.symbol) ?? null : null}
        open={Boolean(selectedLive)}
        onClose={() => setSelected(null)}
        onSaveNotes={saveNotes}
        onTogglePlanning={togglePlanning}
      />

      <SymbolPickerDialog
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        options={symbolOptions}
        watchedSymbols={watchSymbols}
        defaultIndex={defaultPickerIndex}
        onAdd={(itemSymbol) => addFromPicker(itemSymbol)}
        onRemove={(itemSymbol) => removeFromPicker(itemSymbol)}
      />
    </Stack>
  )
}
