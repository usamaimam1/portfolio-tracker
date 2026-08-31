import { useMemo, useState } from 'react'
import {
  Box,
  Card,
  CardContent,
  Chip,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material'
import { WeightModeToggle } from '../components/WeightModeToggle'
import { usePortfolioContext } from '../context/PortfolioContext'
import { useTableSort } from '../hooks/useTableSort'
import { indexLabel } from '../lib/index-labels'
import {
  buildDualIndexPreferredWeights,
  getDualIndexTopNSymbols,
} from '../lib/portfolio-settings'
import {
  buildComparison,
  buildPriceMap,
  filterByCompliance,
  formatPct,
  formatPkr,
  formatQty,
  normalizeSymbol,
  withWeightMode,
} from '../lib/portfolio'
import type {
  BenchmarkIndex,
  ComparisonRow,
  ComplianceFilter,
  IndexConstituent,
  WeightMode,
} from '../types'

type CompareTarget = BenchmarkIndex | 'WATCHLIST'

type CompareSortKey =
  | 'symbol'
  | 'name'
  | 'compliance'
  | 'indexWeight'
  | 'portfolioWeight'
  | 'drift'
  | 'quantity'
  | 'value'
  | 'indexPrice'

const compareAccessors: Record<
  CompareSortKey,
  (r: ComparisonRow) => string | number | boolean | null
> = {
  symbol: (r) => r.symbol,
  name: (r) => r.name,
  compliance: (r) => r.shariahCompliant,
  indexWeight: (r) => r.indexWeight,
  portfolioWeight: (r) => r.portfolioWeight,
  drift: (r) => r.drift,
  quantity: (r) => r.quantity,
  value: (r) => r.marketValue,
  indexPrice: (r) => r.indexPrice,
}

function targetLabel(target: CompareTarget) {
  if (target === 'WATCHLIST') return 'Watchlist'
  return indexLabel(target)
}

export function ComparePage() {
  const {
    comparison,
    benchmark,
    setBenchmarkIndex,
    loading,
    constituents,
    portfolioSettings,
    constituentsByIndex,
    watchlist,
    holdings,
    prices,
    shariahSymbols,
  } = usePortfolioContext()
  const [compareTarget, setCompareTarget] = useState<CompareTarget>(benchmark)
  const [complianceFilter, setComplianceFilter] = useState<ComplianceFilter>('all')
  const [weightMode, setWeightMode] = useState<WeightMode>('actual')
  const { sortKey, sortDir, toggle, sort } = useTableSort<CompareSortKey>('drift', 'asc')

  const priceMap = useMemo(() => buildPriceMap(prices), [prices])
  const watchlistSymbols = useMemo(
    () => watchlist.map((item) => normalizeSymbol(item.symbol)),
    [watchlist],
  )

  const watchlistConstituents = useMemo((): IndexConstituent[] => {
    const equalWeight = watchlist.length > 0 ? 100 / watchlist.length : 0
    return [...watchlist]
      .map((item) => {
        const symbol = normalizeSymbol(item.symbol)
        const price = priceMap.get(symbol)
        return {
          id: symbol,
          sync_id: 'watchlist',
          symbol,
          name: price?.name ?? symbol,
          weight_pct: equalWeight,
          price: price ? Number(price.price) : 0,
          prev_close: price?.prev_close != null ? Number(price.prev_close) : null,
          volume: null,
          market_cap_m: null,
        }
      })
      .filter((row) => row.price > 0)
      .sort((a, b) => a.symbol.localeCompare(b.symbol))
  }, [priceMap, watchlist])

  const dualPreferredWeights = useMemo(
    () =>
      buildDualIndexPreferredWeights(
        constituentsByIndex,
        portfolioSettings,
        holdings,
        watchlistSymbols,
      ),
    [constituentsByIndex, portfolioSettings, holdings, watchlistSymbols],
  )

  const dualTopN = useMemo(
    () => getDualIndexTopNSymbols(constituentsByIndex, portfolioSettings),
    [constituentsByIndex, portfolioSettings],
  )

  const watchlistComparison = useMemo(
    () =>
      buildComparison(
        watchlistConstituents,
        holdings,
        priceMap,
        shariahSymbols,
        portfolioSettings.rules.KMI30,
        watchlistSymbols,
        {
          preferredWeights: dualPreferredWeights,
          topNSymbols: dualTopN,
        },
      ),
    [
      watchlistConstituents,
      holdings,
      priceMap,
      shariahSymbols,
      portfolioSettings.rules.KMI30,
      watchlistSymbols,
      dualPreferredWeights,
      dualTopN,
    ],
  )

  const activeComparison = compareTarget === 'WATCHLIST' ? watchlistComparison : comparison
  const activeConstituents =
    compareTarget === 'WATCHLIST' ? watchlistConstituents : constituents
  const rule =
    compareTarget === 'WATCHLIST'
      ? portfolioSettings.rules.KMI30
      : portfolioSettings.rules[compareTarget]

  const weightedComparison = useMemo(
    () => withWeightMode(activeComparison, weightMode),
    [activeComparison, weightMode],
  )

  const filtered = useMemo(
    () => filterByCompliance(weightedComparison, complianceFilter),
    [weightedComparison, complianceFilter],
  )
  const sorted = useMemo(() => sort(filtered, compareAccessors), [filtered, sort, sortKey, sortDir])

  const shariahCount = weightedComparison.filter((r) => r.shariahCompliant).length
  const nonShariahCount = weightedComparison.length - shariahCount
  const ownedInTarget = weightedComparison.filter((r) => r.owned && r.actualIndexWeight > 0).length
  const refWeightLabel =
    compareTarget === 'WATCHLIST'
      ? weightMode === 'actual'
        ? 'Watch wt'
        : 'Target wt'
      : weightMode === 'actual'
        ? 'Index wt'
        : 'Target wt'

  const header = (label: string, key: CompareSortKey, align: 'left' | 'right' = 'left') => (
    <TableCell
      align={align}
      onClick={() => toggle(key)}
      sx={{ cursor: 'pointer', userSelect: 'none' }}
    >
      {label}
      {sortKey === key ? (sortDir === 'asc' ? ' ↑' : ' ↓') : ''}
    </TableCell>
  )

  const selectTarget = (next: CompareTarget) => {
    setCompareTarget(next)
    if (next === 'KMI30' || next === 'KSE100') {
      void setBenchmarkIndex(next)
    }
  }

  if (loading) return <Typography color="text.secondary">Loading…</Typography>

  return (
    <Stack spacing={3}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" gap={2}>
        <Box>
          <Typography variant="h5">Compare</Typography>
          <Typography variant="body2" color="text.secondary">
            Measure portfolio drift vs KMI-30, KSE-100, or watchlist targets (KMI-30 then KSE-100).
          </Typography>
        </Box>
        <Stack direction="row" flexWrap="wrap" gap={1} alignItems="center">
          <WeightModeToggle value={weightMode} onChange={setWeightMode} />
          <ToggleButtonGroup
            exclusive
            size="small"
            value={compareTarget}
            onChange={(_, v) => v && selectTarget(v)}
          >
            <ToggleButton value="KMI30">KMI-30</ToggleButton>
            <ToggleButton value="KSE100">KSE-100</ToggleButton>
            <ToggleButton value="WATCHLIST">Watchlist</ToggleButton>
          </ToggleButtonGroup>
          <ToggleButtonGroup
            exclusive
            size="small"
            value={complianceFilter}
            onChange={(_, v) => v && setComplianceFilter(v)}
          >
            <ToggleButton value="all">All</ToggleButton>
            <ToggleButton value="shariah">Shariah</ToggleButton>
            <ToggleButton value="non-shariah">Non-compliant</ToggleButton>
          </ToggleButtonGroup>
        </Stack>
      </Stack>

      <Typography variant="body2" color="text.secondary">
        {compareTarget === 'WATCHLIST' ? (
          <>
            {watchlist.length} watchlist symbols · {ownedInTarget} held · {shariahCount} Shariah ·{' '}
            {nonShariahCount} non-compliant
            {weightMode === 'preferred' && rule && (
              <>
                {' '}
                · Preferred: KMI-30 top {rule.topNCount} ({rule.topNBudgetPct}%) first, then KSE-100
              </>
            )}
            {weightMode === 'actual' && <> · equal-weight watchlist</>}
          </>
        ) : (
          <>
            {shariahCount} Shariah compliant · {nonShariahCount} non-compliant
            {weightMode === 'preferred' && rule && (
              <>
                {' '}
                · Preferred: top {rule.topNCount} get {rule.topNBudgetPct}% target (
                {indexLabel(compareTarget)})
              </>
            )}
          </>
        )}
      </Typography>

      <Card>
        <CardContent sx={{ p: 0, '&:last-child': { pb: 0 } }}>
          <Typography variant="subtitle1" sx={{ px: 2, pt: 2, pb: 1 }}>
            {targetLabel(compareTarget)} comparison ·{' '}
            {compareTarget === 'WATCHLIST'
              ? weightMode === 'actual'
                ? 'equal watchlist weights'
                : 'preferred targets (KMI-30 → KSE-100)'
              : weightMode === 'actual'
                ? 'actual index weights'
                : 'preferred targets'}
          </Typography>
          {activeConstituents.length === 0 ? (
            <Typography variant="body2" color="text.secondary" sx={{ p: 3 }}>
              {compareTarget === 'WATCHLIST'
                ? 'No watchlist symbols yet. Add listings from the Watchlist page.'
                : 'No index data yet. Go to Index Data and sync from PSX.'}
            </Typography>
          ) : (
            <Table size="small">
              <TableHead>
                <TableRow>
                  {header('Symbol', 'symbol')}
                  {header('Name', 'name')}
                  {header('Compliance', 'compliance')}
                  {header(refWeightLabel, 'indexWeight', 'right')}
                  {header('Your wt', 'portfolioWeight', 'right')}
                  {header('Drift', 'drift', 'right')}
                  {header('Qty', 'quantity', 'right')}
                  {header('Value', 'value', 'right')}
                  {header(
                    compareTarget === 'WATCHLIST' ? 'Price' : 'Index price',
                    'indexPrice',
                    'right',
                  )}
                </TableRow>
              </TableHead>
              <TableBody>
                {sorted.map((row) => (
                  <TableRow
                    key={row.symbol}
                    sx={{
                      ...(!row.shariahCompliant && row.actualIndexWeight > 0
                        ? { bgcolor: 'error.50' }
                        : {}),
                      ...(!row.owned && row.indexWeight > 0 && row.shariahCompliant
                        ? { bgcolor: 'warning.50' }
                        : {}),
                      ...(weightMode === 'preferred' && row.inTopN
                        ? {
                            boxShadow: (theme) =>
                              `inset 0 0 0 1px ${theme.palette.success.main}`,
                          }
                        : {}),
                    }}
                  >
                    <TableCell>
                      <Stack direction="row" spacing={1} alignItems="center">
                        <Typography fontWeight={600}>{row.symbol}</Typography>
                        {compareTarget === 'WATCHLIST' && row.owned && (
                          <Chip size="small" label="Held" color="primary" variant="outlined" />
                        )}
                      </Stack>
                    </TableCell>
                    <TableCell sx={{ maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      <Typography variant="body2" color="text.secondary" noWrap>
                        {row.name}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      <Chip
                        size="small"
                        label={row.shariahCompliant ? 'Shariah' : 'Non'}
                        color={row.shariahCompliant ? 'success' : 'warning'}
                        variant="outlined"
                      />
                    </TableCell>
                    <TableCell align="right">{row.indexWeight.toFixed(2)}%</TableCell>
                    <TableCell align="right">{row.portfolioWeight.toFixed(2)}%</TableCell>
                    <TableCell
                      align="right"
                      sx={{
                        fontWeight: 500,
                        color:
                          row.drift < -0.5
                            ? 'warning.main'
                            : row.drift > 0.5
                              ? 'info.main'
                              : 'text.primary',
                      }}
                    >
                      {formatPct(row.drift)}
                    </TableCell>
                    <TableCell align="right" sx={{ color: 'text.secondary' }}>
                      {row.quantity > 0 ? formatQty(row.quantity) : '—'}
                    </TableCell>
                    <TableCell align="right">
                      {row.marketValue > 0 ? formatPkr(row.marketValue) : '—'}
                    </TableCell>
                    <TableCell align="right" sx={{ color: 'text.secondary' }}>
                      {formatPkr(row.indexPrice)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </Stack>
  )
}
