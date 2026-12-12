import { useMemo, useState } from 'react'
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Stack,
  Typography,
} from '@mui/material'
import { usePortfolioContext } from '../context/PortfolioContext'
import { reportNarrative } from '../lib/ai-api'
import {
  downloadBlob,
  exportAllHoldingsCsv,
  exportLivePortfolioCsv,
  exportSnapshotHoldingsCsv,
  exportSnapshotJson,
  exportSnapshotsSummaryCsv,
  snapshotFilename,
} from '../lib/report-export'
import { formatPkr } from '../lib/portfolio'
import type { PortfolioDailySnapshot } from '../types'

function SnapshotCard({ snap }: { snap: PortfolioDailySnapshot }) {
  const holdings = (snap.holdings ?? []) as {
    symbol: string
    weight_pct: number
    market_value: number
  }[]

  const downloadHoldingsCsv = () => {
    downloadBlob(
      snapshotFilename(snap, 'holdings.csv'),
      exportSnapshotHoldingsCsv(snap),
      'text/csv;charset=utf-8',
    )
  }

  const downloadJson = () => {
    downloadBlob(
      snapshotFilename(snap, 'json'),
      exportSnapshotJson(snap),
      'application/json',
    )
  }

  return (
    <Card variant="outlined">
      <CardContent>
        <Stack direction="row" flexWrap="wrap" justifyContent="space-between" alignItems="center" gap={1}>
          <Typography variant="body2" fontWeight={600}>
            {snap.snapshot_date} · <Typography component="span" variant="body2" sx={{ textTransform: 'capitalize' }}>{snap.session}</Typography>
          </Typography>
          <Stack direction="row" spacing={1}>
            <Button size="small" variant="outlined" onClick={downloadHoldingsCsv}>
              CSV
            </Button>
            <Button size="small" variant="outlined" onClick={downloadJson}>
              JSON
            </Button>
          </Stack>
        </Stack>
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
          {new Date(snap.created_at).toLocaleString()}
        </Typography>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mt: 2 }}>
          <Box sx={{ flex: 1 }}>
            <Typography variant="caption" color="text.secondary">
              Value
            </Typography>
            <Typography variant="h6" color="success.main">
              {formatPkr(Number(snap.total_value))}
            </Typography>
          </Box>
          <Box sx={{ flex: 1 }}>
            <Typography variant="caption" color="text.secondary">
              Unrealized P&L
            </Typography>
            <Typography variant="h6">{formatPkr(Number(snap.unrealized_pnl))}</Typography>
          </Box>
          <Box sx={{ flex: 1 }}>
            <Typography variant="caption" color="text.secondary">
              Holdings
            </Typography>
            <Typography variant="h6">{holdings.length}</Typography>
          </Box>
        </Stack>
        {holdings.length > 0 && (
          <Stack direction="row" flexWrap="wrap" gap={0.5} sx={{ mt: 2 }}>
            {holdings.slice(0, 8).map((h) => (
              <Chip
                key={h.symbol}
                size="small"
                label={`${h.symbol} ${h.weight_pct?.toFixed?.(1) ?? 0}%`}
                variant="outlined"
              />
            ))}
            {holdings.length > 8 && (
              <Typography variant="caption" color="text.secondary" sx={{ alignSelf: 'center' }}>
                +{holdings.length - 8} more
              </Typography>
            )}
          </Stack>
        )}
      </CardContent>
    </Card>
  )
}

export function ReportsPage() {
  const {
    loading,
    snapshots,
    syncRuns,
    summary,
    holdings,
    compliance,
    portfolioSettings,
  } = usePortfolioContext()

  const [narrative, setNarrative] = useState<string | null>(null)
  const [stanceSummary, setStanceSummary] = useState<
    Array<{ symbol: string; stance: string; validation: string | null; confidence: number | null }>
  >([])
  const [narrativeLoading, setNarrativeLoading] = useState(false)
  const [narrativeError, setNarrativeError] = useState<string | null>(null)
  const [narrativeMeta, setNarrativeMeta] = useState<string | null>(null)

  const byDate = useMemo(() => {
    const map = new Map<string, PortfolioDailySnapshot[]>()
    for (const s of snapshots) {
      const list = map.get(s.snapshot_date) ?? []
      list.push(s)
      map.set(s.snapshot_date, list)
    }
    return [...map.entries()].sort((a, b) => b[0].localeCompare(a[0]))
  }, [snapshots])

  const downloadSummary = () => {
    downloadBlob(
      `psx-reports-summary-${new Date().toISOString().slice(0, 10)}.csv`,
      exportSnapshotsSummaryCsv(snapshots),
      'text/csv;charset=utf-8',
    )
  }

  const downloadAllHoldings = () => {
    downloadBlob(
      `psx-reports-all-holdings-${new Date().toISOString().slice(0, 10)}.csv`,
      exportAllHoldingsCsv(snapshots),
      'text/csv;charset=utf-8',
    )
  }

  const downloadCurrentPortfolio = () => {
    const rule = portfolioSettings.rules[portfolioSettings.primaryIndex]
    downloadBlob(
      `psx-portfolio-current-${new Date().toISOString().slice(0, 10)}.csv`,
      exportLivePortfolioCsv({
        summary,
        holdings,
        primaryIndex: portfolioSettings.primaryIndex,
        topNCount: rule.topNCount,
        topNBudgetPct: rule.topNBudgetPct,
        compliantWeight: compliance.compliantWeight,
      }),
      'text/csv;charset=utf-8',
    )
  }

  if (loading) return <Typography color="text.secondary">Loading…</Typography>

  const lastClose = syncRuns.find((r) => r.session === 'close' && r.status === 'success')

  return (
    <Stack spacing={3}>
      <Box>
        <Typography variant="h5">Daily reports</Typography>
        <Typography variant="body2" color="text.secondary">
          Open/close snapshots from scheduled sync. Download CSV or JSON anytime.
        </Typography>
      </Box>

      <Card>
        <CardContent>
          <Typography variant="subtitle1" sx={{ mb: 2 }}>
            Download reports
          </Typography>
          <Stack direction="row" flexWrap="wrap" gap={1}>
            <Button
              variant="contained"
              disabled={holdings.length === 0}
              onClick={downloadCurrentPortfolio}
            >
              Current portfolio (CSV)
            </Button>
            <Button
              variant="outlined"
              disabled={snapshots.length === 0}
              onClick={downloadSummary}
            >
              All snapshots summary (CSV)
            </Button>
            <Button
              variant="outlined"
              disabled={snapshots.length === 0}
              onClick={downloadAllHoldings}
            >
              All snapshot holdings (CSV)
            </Button>
          </Stack>
          <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 2 }}>
            Current portfolio uses live holdings and prices. Snapshot exports use data captured at
            market open/close after PSX sync.
          </Typography>
        </CardContent>
      </Card>

      <Card>
        <CardContent>
          <Typography variant="subtitle1" sx={{ mb: 1 }}>
            AI weekly narrative
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            Allocation gaps, cross-check stances, and YouTube vs DPS filing notes. Cached daily.
            Not financial advice.
          </Typography>
          <Stack direction="row" flexWrap="wrap" gap={1} sx={{ mb: 1.5 }}>
            <Button
              variant="contained"
              disabled={narrativeLoading}
              onClick={() => {
                setNarrativeLoading(true)
                setNarrativeError(null)
                void reportNarrative(false)
                  .then((res) => {
                    setNarrative(res.narrative)
                    setStanceSummary(res.stanceSummary ?? [])
                    setNarrativeMeta(
                      `${res.cached ? 'Cached' : 'Fresh'}${res.generatedAt ? ` · ${new Date(res.generatedAt).toLocaleString()}` : ''}`,
                    )
                  })
                  .catch((e) =>
                    setNarrativeError(e instanceof Error ? e.message : 'Narrative failed'),
                  )
                  .finally(() => setNarrativeLoading(false))
              }}
            >
              {narrativeLoading ? 'Generating…' : 'Generate narrative'}
            </Button>
            <Button
              variant="outlined"
              disabled={narrativeLoading}
              onClick={() => {
                setNarrativeLoading(true)
                setNarrativeError(null)
                void reportNarrative(true)
                  .then((res) => {
                    setNarrative(res.narrative)
                    setStanceSummary(res.stanceSummary ?? [])
                    setNarrativeMeta(
                      `Refreshed${res.generatedAt ? ` · ${new Date(res.generatedAt).toLocaleString()}` : ''}`,
                    )
                  })
                  .catch((e) =>
                    setNarrativeError(e instanceof Error ? e.message : 'Narrative failed'),
                  )
                  .finally(() => setNarrativeLoading(false))
              }}
            >
              Force refresh
            </Button>
          </Stack>
          {narrativeMeta && (
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
              {narrativeMeta}
            </Typography>
          )}
          {narrativeError && <Alert severity="error">{narrativeError}</Alert>}
          {stanceSummary.length > 0 && (
            <Stack direction="row" flexWrap="wrap" gap={0.75} sx={{ mb: 1.5 }}>
              {stanceSummary.map((s) => (
                <Chip
                  key={s.symbol}
                  size="small"
                  label={`${s.symbol}: ${s.stance}${s.validation ? ` (${s.validation})` : ''}`}
                />
              ))}
            </Stack>
          )}
          {narrative && (
            <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', lineHeight: 1.6 }}>
              {narrative}
            </Typography>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent>
          <Typography variant="subtitle1" sx={{ mb: 1 }}>
            Scheduled sync status
          </Typography>
          {lastClose ? (
            <Typography variant="body2">
              Last close sync:{' '}
              {new Date(lastClose.finished_at ?? lastClose.started_at).toLocaleString()}
              {lastClose.counts && (
                <Typography component="span" variant="body2" color="text.secondary">
                  {' '}
                  · {Object.entries(lastClose.counts).map(([k, v]) => `${k}: ${v}`).join(', ')}
                </Typography>
              )}
            </Typography>
          ) : (
            <Typography variant="body2" color="text.secondary">
              No scheduled close sync recorded yet. Use Current portfolio to export now.
            </Typography>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent>
          <Typography variant="subtitle1" sx={{ mb: 2 }}>
            Snapshot history
          </Typography>
          {byDate.length === 0 ? (
            <Typography variant="body2" color="text.secondary">
              No snapshots yet. Download your current portfolio above, or wait for scheduled open/close sync.
            </Typography>
          ) : (
            <Stack spacing={2}>
              {byDate.map(([date, snaps]) => (
                <Box key={date}>
                  <Typography variant="body2" fontWeight={500} color="text.secondary" sx={{ mb: 1 }}>
                    {date}
                  </Typography>
                  <Stack spacing={1}>
                    {snaps
                      .sort((a, b) => a.session.localeCompare(b.session))
                      .map((snap) => (
                        <SnapshotCard key={snap.id} snap={snap} />
                      ))}
                  </Stack>
                </Box>
              ))}
            </Stack>
          )}
        </CardContent>
      </Card>
    </Stack>
  )
}
