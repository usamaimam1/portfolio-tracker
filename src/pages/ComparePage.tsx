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
import { filterByCompliance, formatPct, formatPkr, formatQty, withWeightMode } from '../lib/portfolio'
import type { ComparisonRow, ComplianceFilter, WeightMode } from '../types'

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

export function ComparePage() {
  const { comparison, benchmark, setBenchmarkIndex, loading, constituents, portfolioSettings } =
    usePortfolioContext()
  const [complianceFilter, setComplianceFilter] = useState<ComplianceFilter>('all')
  const [weightMode, setWeightMode] = useState<WeightMode>('actual')
  const { sortKey, sortDir, toggle, sort } = useTableSort<CompareSortKey>('drift', 'asc')

  const rule = portfolioSettings.rules[benchmark]
  const weightedComparison = useMemo(
    () => withWeightMode(comparison, weightMode),
    [comparison, weightMode],
  )

  const filtered = useMemo(
    () => filterByCompliance(weightedComparison, complianceFilter),
    [weightedComparison, complianceFilter],
  )
  const sorted = useMemo(() => sort(filtered, compareAccessors), [filtered, sort, sortKey, sortDir])

  const shariahCount = weightedComparison.filter((r) => r.shariahCompliant).length
  const nonShariahCount = weightedComparison.length - shariahCount
  const refWeightLabel = weightMode === 'actual' ? 'Index wt' : 'Target wt'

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

  if (loading) return <Typography color="text.secondary">Loading…</Typography>

  return (
    <Stack spacing={3}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" gap={2}>
        <Box>
          <Typography variant="h5">Compare to index</Typography>
          <Typography variant="body2" color="text.secondary">
            KMI-30 stocks are Shariah compliant. KSE-100-only stocks are marked non-compliant.
          </Typography>
        </Box>
        <Stack direction="row" flexWrap="wrap" gap={1} alignItems="center">
          <WeightModeToggle value={weightMode} onChange={setWeightMode} />
          <ToggleButtonGroup
            exclusive
            size="small"
            value={benchmark}
            onChange={(_, v) => v && setBenchmarkIndex(v)}
          >
            <ToggleButton value="KMI30">KMI-30</ToggleButton>
            <ToggleButton value="KSE100">KSE-100</ToggleButton>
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
        {shariahCount} Shariah compliant · {nonShariahCount} non-compliant
        {weightMode === 'preferred' && (
          <>
            {' '}
            · Preferred: top {rule.topNCount} get {rule.topNBudgetPct}% target (
            {indexLabel(benchmark)})
          </>
        )}
      </Typography>

      <Card>
        <CardContent sx={{ p: 0, '&:last-child': { pb: 0 } }}>
          <Typography variant="subtitle1" sx={{ px: 2, pt: 2, pb: 1 }}>
            {benchmark === 'KMI30' ? 'KMI-30' : 'KSE-100'} comparison ·{' '}
            {weightMode === 'actual' ? 'actual index weights' : 'preferred targets'}
          </Typography>
          {constituents.length === 0 ? (
            <Typography variant="body2" color="text.secondary" sx={{ p: 3 }}>
              No index data yet. Go to Index Data and sync from PSX.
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
                  {header('Index price', 'indexPrice', 'right')}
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
                        ? { boxShadow: (theme) => `inset 0 0 0 1px ${theme.palette.success.main}` }
                        : {}),
                    }}
                  >
                    <TableCell>
                      <Typography fontWeight={600}>{row.symbol}</Typography>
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
