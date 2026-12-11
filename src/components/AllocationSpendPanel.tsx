import { useMemo, useState } from 'react'
import { Link as RouterLink } from 'react-router-dom'
import {
  Alert,
  Box,
  Card,
  CardContent,
  Chip,
  Divider,
  Drawer,
  IconButton,
  LinearProgress,
  Link,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material'
import CloseIcon from '@mui/icons-material/Close'
import { EntityLabel, HoldingIcon } from './EntityIcon'
import { indexLabel } from '../lib/index-labels'
import type { AllocationBucketSpend, AllocationSpendSummary } from '../lib/portfolio-settings'
import { formatPct, formatPkr } from '../lib/portfolio'
import type { Holding } from '../types'

function gapColor(gap: number | null): 'success' | 'warning' | 'error' | 'default' {
  if (gap == null) return 'default'
  const abs = Math.abs(gap)
  if (abs <= 2) return 'success'
  if (abs <= 5) return 'warning'
  return 'error'
}

function gapLabel(gap: number | null) {
  if (gap == null) return '—'
  const sign = gap > 0 ? '+' : ''
  return `${sign}${gap.toFixed(1)} pp`
}

type SelectedBucket =
  | { kind: 'bucket'; bucket: AllocationBucketSpend }
  | {
      kind: 'customCombined'
      label: string
      symbols: string[]
      marketValue: number
      costBasis: number
      marketPct: number
      costPct: number
      targetPct: number
      gapPct: number
    }

function BucketBreakdownDrawer({
  open,
  onClose,
  selected,
  holdings,
  indexCode,
}: {
  open: boolean
  onClose: () => void
  selected: SelectedBucket | null
  holdings: Holding[]
  indexCode: string
}) {
  const rows = useMemo(() => {
    if (!selected) return []
    const symbols =
      selected.kind === 'bucket' ? selected.bucket.symbols : selected.symbols
    const symbolSet = new Set(symbols)
    const groupCost =
      selected.kind === 'bucket' ? selected.bucket.costBasis : selected.costBasis
    const groupValue =
      selected.kind === 'bucket' ? selected.bucket.marketValue : selected.marketValue

    return holdings
      .filter((h) => symbolSet.has(h.symbol) && h.quantity > 0)
      .map((h) => ({
        symbol: h.symbol,
        costBasis: h.costBasis,
        marketValue: h.marketValue,
        costSharePct: groupCost > 0 ? (h.costBasis / groupCost) * 100 : 0,
        valueSharePct: groupValue > 0 ? (h.marketValue / groupValue) * 100 : 0,
        portfolioWeight: h.portfolioWeight,
      }))
      .sort((a, b) => b.costBasis - a.costBasis)
  }, [holdings, selected])

  const title =
    selected?.kind === 'bucket'
      ? selected.bucket.label
      : (selected?.label ?? 'Bucket')
  const subtitle =
    selected?.kind === 'bucket'
      ? `Priority ${selected.bucket.priority} · ${indexLabel(indexCode as 'KMI30' | 'KSE100')}`
      : `${indexLabel(indexCode as 'KMI30' | 'KSE100')} · custom remainder`
  const totalCost =
    selected?.kind === 'bucket' ? selected.bucket.costBasis : (selected?.costBasis ?? 0)
  const totalValue =
    selected?.kind === 'bucket' ? selected.bucket.marketValue : (selected?.marketValue ?? 0)

  return (
    <Drawer
      anchor="right"
      open={open}
      onClose={onClose}
      PaperProps={{ sx: { width: { xs: '100%', sm: 440 }, maxWidth: '100%' } }}
    >
      <Box sx={{ p: 2, display: 'flex', flexDirection: 'column', height: '100%' }}>
        <Stack direction="row" justifyContent="space-between" alignItems="flex-start" gap={1}>
          <Box>
            <Typography variant="overline" color="text.secondary">
              Allocation breakdown
            </Typography>
            <Typography variant="h6">{title}</Typography>
            <Typography variant="caption" color="text.secondary">
              {subtitle}
            </Typography>
          </Box>
          <IconButton aria-label="Close" onClick={onClose} edge="end">
            <CloseIcon />
          </IconButton>
        </Stack>

        <Stack direction="row" spacing={1.5} sx={{ mt: 2 }}>
          <Box
            sx={{
              flex: 1,
              border: 1,
              borderColor: 'divider',
              borderRadius: 1,
              px: 1.5,
              py: 1,
            }}
          >
            <Typography variant="caption" color="text.secondary">
              Spent (cost)
            </Typography>
            <Typography variant="subtitle1">{formatPkr(totalCost)}</Typography>
          </Box>
          <Box
            sx={{
              flex: 1,
              border: 1,
              borderColor: 'divider',
              borderRadius: 1,
              px: 1.5,
              py: 1,
            }}
          >
            <Typography variant="caption" color="text.secondary">
              Market value
            </Typography>
            <Typography variant="subtitle1">{formatPkr(totalValue)}</Typography>
          </Box>
        </Stack>

        <Divider sx={{ my: 2 }} />

        {rows.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            No holdings in this bucket.
          </Typography>
        ) : (
          <Box sx={{ flex: 1, overflow: 'auto' }}>
            <Table size="small" stickyHeader>
              <TableHead>
                <TableRow>
                  <TableCell>Holding</TableCell>
                  <TableCell align="right">Spent</TableCell>
                  <TableCell align="right">% of group</TableCell>
                  <TableCell align="right">Value</TableCell>
                  <TableCell align="right">Val %</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.symbol}>
                    <TableCell>
                      <EntityLabel
                        icon={<HoldingIcon symbol={row.symbol} />}
                        primary={row.symbol}
                      />
                    </TableCell>
                    <TableCell align="right">{formatPkr(row.costBasis)}</TableCell>
                    <TableCell align="right">{row.costSharePct.toFixed(1)}%</TableCell>
                    <TableCell align="right">{formatPkr(row.marketValue)}</TableCell>
                    <TableCell align="right">{row.valueSharePct.toFixed(1)}%</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1.5 }}>
              % of group is each holding’s share of this bucket’s cost (or value). Sorted by amount
              spent.
            </Typography>
          </Box>
        )}
      </Box>
    </Drawer>
  )
}

export function AllocationSpendPanel({
  summary,
  holdings,
}: {
  summary: AllocationSpendSummary
  holdings: Holding[]
}) {
  const [selected, setSelected] = useState<SelectedBucket | null>(null)
  const alertSeverity =
    summary.priorityHint === 'fund-top-n'
      ? 'warning'
      : summary.priorityHint === 'fund-custom'
        ? 'info'
        : 'success'

  const openBucket = (bucket: AllocationBucketSpend) => {
    setSelected({ kind: 'bucket', bucket })
  }

  const openCustomCombined = () => {
    const symbols = [
      ...summary.buckets.find((b) => b.id === 'indexCustom')?.symbols ?? [],
      ...summary.buckets.find((b) => b.id === 'offIndex')?.symbols ?? [],
    ]
    setSelected({
      kind: 'customCombined',
      label: 'Custom combined',
      symbols,
      marketValue: summary.customCombined.marketValue,
      costBasis: summary.customCombined.costBasis,
      marketPct: summary.customCombined.marketPct,
      costPct: summary.customCombined.costPct,
      targetPct: summary.customCombined.targetPct,
      gapPct: summary.customCombined.gapPct,
    })
  }

  return (
    <>
      <Card>
        <CardContent>
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            justifyContent="space-between"
            gap={1}
            sx={{ mb: 1.5 }}
          >
            <Box>
              <Typography variant="subtitle1">Allocation spend vs target</Typography>
              <Typography variant="caption" color="text.secondary">
                {indexLabel(summary.indexCode)} · target {formatPct(summary.topNBudgetPct, 0)} in
                top {summary.topNCount}, {formatPct(summary.restBudgetPct, 0)} custom · click a
                bucket for holdings ·{' '}
                <Link component={RouterLink} to="/settings">
                  Settings
                </Link>
              </Typography>
            </Box>
            <Chip
              size="small"
              color={
                summary.priorityHint === 'fund-top-n'
                  ? 'warning'
                  : summary.priorityHint === 'fund-custom'
                    ? 'info'
                    : 'success'
              }
              label={
                summary.priorityHint === 'fund-top-n'
                  ? 'Priority: Top N'
                  : summary.priorityHint === 'fund-custom'
                    ? 'Priority: custom remainder'
                    : 'On track'
              }
              variant="outlined"
            />
          </Stack>

          <Alert severity={alertSeverity} sx={{ mb: 2 }}>
            {summary.guidance}
          </Alert>

          {summary.totalMarketValue <= 0 ? (
            <Typography variant="body2" color="text.secondary">
              No holdings to compare yet.
            </Typography>
          ) : (
            <>
              <Stack spacing={1.5} sx={{ mb: 2 }}>
                {summary.buckets.map((bucket) => {
                  const barValue = Math.min(100, Math.max(0, bucket.marketPct))
                  const target = bucket.targetPct
                  return (
                    <Box
                      key={bucket.id}
                      onClick={() => openBucket(bucket)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          openBucket(bucket)
                        }
                      }}
                      sx={{
                        cursor: 'pointer',
                        borderRadius: 1,
                        px: 1,
                        py: 0.75,
                        mx: -1,
                        '&:hover': { bgcolor: 'action.hover' },
                      }}
                    >
                      <Stack
                        direction="row"
                        justifyContent="space-between"
                        alignItems="baseline"
                        gap={1}
                      >
                        <Typography variant="body2" fontWeight={600}>
                          {bucket.priority}. {bucket.label}
                          <Typography component="span" variant="caption" color="text.secondary">
                            {' '}
                            · {bucket.symbols.length} symbol
                            {bucket.symbols.length === 1 ? '' : 's'} · view
                          </Typography>
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          {bucket.marketPct.toFixed(1)}% value
                          {target != null ? ` / ${target.toFixed(0)}% target` : ''}
                        </Typography>
                      </Stack>
                      <Box sx={{ position: 'relative', mt: 0.5 }}>
                        <LinearProgress
                          variant="determinate"
                          value={barValue}
                          sx={{
                            height: 8,
                            borderRadius: 1,
                            bgcolor: 'grey.200',
                            '& .MuiLinearProgress-bar': {
                              bgcolor:
                                bucket.id === 'topN'
                                  ? 'success.main'
                                  : bucket.id === 'indexCustom'
                                    ? 'info.main'
                                    : 'warning.main',
                            },
                          }}
                        />
                        {target != null && target > 0 && target < 100 && (
                          <Box
                            sx={{
                              position: 'absolute',
                              left: `${target}%`,
                              top: -2,
                              bottom: -2,
                              width: 2,
                              bgcolor: 'text.primary',
                              opacity: 0.45,
                            }}
                            title={`Target ${target}%`}
                          />
                        )}
                      </Box>
                    </Box>
                  )
                })}
              </Stack>

              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Bucket</TableCell>
                    <TableCell align="right">Spent (cost)</TableCell>
                    <TableCell align="right">Cost %</TableCell>
                    <TableCell align="right">Market value</TableCell>
                    <TableCell align="right">Value %</TableCell>
                    <TableCell align="right">Target</TableCell>
                    <TableCell align="right">Gap</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {summary.buckets.map((bucket) => (
                    <TableRow
                      key={bucket.id}
                      hover
                      onClick={() => openBucket(bucket)}
                      sx={{ cursor: 'pointer' }}
                    >
                      <TableCell>
                        <Typography variant="body2" fontWeight={600}>
                          {bucket.label}
                        </Typography>
                      </TableCell>
                      <TableCell align="right">{formatPkr(bucket.costBasis)}</TableCell>
                      <TableCell align="right">{bucket.costPct.toFixed(1)}%</TableCell>
                      <TableCell align="right">{formatPkr(bucket.marketValue)}</TableCell>
                      <TableCell align="right">{bucket.marketPct.toFixed(1)}%</TableCell>
                      <TableCell align="right">
                        {bucket.targetPct != null ? `${bucket.targetPct.toFixed(0)}%` : '—'}
                      </TableCell>
                      <TableCell align="right">
                        <Typography
                          variant="body2"
                          color={
                            gapColor(bucket.gapPct) === 'default'
                              ? 'text.secondary'
                              : `${gapColor(bucket.gapPct)}.main`
                          }
                          fontWeight={500}
                        >
                          {gapLabel(bucket.gapPct)}
                        </Typography>
                      </TableCell>
                    </TableRow>
                  ))}
                  <TableRow hover onClick={openCustomCombined} sx={{ cursor: 'pointer' }}>
                    <TableCell>
                      <Typography variant="body2" fontWeight={700}>
                        Custom combined
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        In-index ex-Top N + off-index · {summary.customCombined.symbolCount}{' '}
                        symbols
                      </Typography>
                    </TableCell>
                    <TableCell align="right">
                      <Typography fontWeight={600}>
                        {formatPkr(summary.customCombined.costBasis)}
                      </Typography>
                    </TableCell>
                    <TableCell align="right">
                      {summary.customCombined.costPct.toFixed(1)}%
                    </TableCell>
                    <TableCell align="right">
                      <Typography fontWeight={600}>
                        {formatPkr(summary.customCombined.marketValue)}
                      </Typography>
                    </TableCell>
                    <TableCell align="right">
                      {summary.customCombined.marketPct.toFixed(1)}%
                    </TableCell>
                    <TableCell align="right">
                      {summary.customCombined.targetPct.toFixed(0)}%
                    </TableCell>
                    <TableCell align="right">
                      <Typography
                        variant="body2"
                        color={`${gapColor(summary.customCombined.gapPct)}.main`}
                        fontWeight={600}
                      >
                        {gapLabel(summary.customCombined.gapPct)}
                      </Typography>
                    </TableCell>
                  </TableRow>
                </TableBody>
              </Table>

              <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1.5 }}>
                Spend order: (1) Top {summary.topNCount} index names → (2) other index holdings → (3)
                off-index. Click a row or bar for the holding breakdown.
              </Typography>
            </>
          )}
        </CardContent>
      </Card>

      <BucketBreakdownDrawer
        open={selected != null}
        onClose={() => setSelected(null)}
        selected={selected}
        holdings={holdings}
        indexCode={summary.indexCode}
      />
    </>
  )
}
