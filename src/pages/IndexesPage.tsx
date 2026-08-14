import { useMemo } from 'react'
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Link,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material'
import { usePortfolioContext } from '../context/PortfolioContext'
import { useTableSort } from '../hooks/useTableSort'
import { indexLabel } from '../lib/index-labels'
import { formatPrice } from '../lib/portfolio'
import type { IndexSync } from '../types'

type SyncSortKey = 'index' | 'syncedAt'

const syncAccessors: Record<SyncSortKey, (s: IndexSync) => string> = {
  index: (s) => indexLabel(s.index_code),
  syncedAt: (s) => s.synced_at,
}

export function IndexesPage() {
  const {
    syncs,
    syncing,
    syncIndexes,
    syncListings,
    syncAll,
    syncRuns,
    error,
    prices,
    loading,
    uncoveredHoldings,
  } = usePortfolioContext()

  const { sortKey, sortDir, toggle, sort } = useTableSort<SyncSortKey>('syncedAt', 'desc')
  const sortedSyncs = useMemo(() => sort(syncs, syncAccessors), [syncs, sort])

  const header = (label: string, key: SyncSortKey) => (
    <TableCell
      onClick={() => toggle(key)}
      sx={{ cursor: 'pointer', userSelect: 'none' }}
    >
      {label}
      {sortKey === key ? (sortDir === 'asc' ? ' ↑' : ' ↓') : ''}
    </TableCell>
  )

  if (loading) return <Typography color="text.secondary">Loading…</Typography>

  const kmiSync = syncs.find((s) => s.index_code === 'KMI30')
  const kseSync = syncs.find((s) => s.index_code === 'KSE100')
  const allShrSync = syncs.find((s) => s.index_code === 'ALLSHR')
  const kmiAllShrSync = syncs.find((s) => s.index_code === 'KMIALLSHR')

  return (
    <Stack spacing={3}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" gap={2}>
        <Box>
          <Typography variant="h5">Index data</Typography>
          <Typography variant="body2" color="text.secondary">
            Pulls live constituents and prices from{' '}
            <Link
              href="https://dps.psx.com.pk/indices/KMI30"
              target="_blank"
              rel="noreferrer"
            >
              PSX DPS
            </Link>
            .
          </Typography>
        </Box>
        <Stack direction="row" flexWrap="wrap" gap={1}>
          <Button variant="contained" disabled={syncing !== null} onClick={() => syncIndexes()}>
            {syncing === 'benchmark' ? 'Syncing benchmarks…' : 'Sync KMI-30 & KSE-100'}
          </Button>
          <Button variant="outlined" disabled={syncing !== null} onClick={() => syncListings()}>
            {syncing === 'listings' ? 'Syncing listings…' : 'Sync All Share listings'}
          </Button>
          <Button variant="outlined" color="success" disabled={syncing !== null} onClick={() => syncAll()}>
            {syncing === 'full' ? 'Syncing all…' : 'Sync all 4 indices'}
          </Button>
        </Stack>
      </Stack>

      {syncRuns[0] && (
        <Typography variant="caption" color="text.secondary">
          Last job: {syncRuns[0].triggered_by} · {syncRuns[0].status} ·{' '}
          {new Date(syncRuns[0].started_at).toLocaleString()}
        </Typography>
      )}

      {error && <Alert severity="error">{error}</Alert>}

      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
        <Card sx={{ flex: 1 }}>
          <CardContent>
            <Typography variant="subtitle1" sx={{ mb: 1 }}>
              KMI-30
            </Typography>
            {kmiSync ? (
              <Typography variant="body2">
                Last synced: {new Date(kmiSync.synced_at).toLocaleString()}
              </Typography>
            ) : (
              <Typography variant="body2" color="text.secondary">
                Not synced yet.
              </Typography>
            )}
          </CardContent>
        </Card>
        <Card sx={{ flex: 1 }}>
          <CardContent>
            <Typography variant="subtitle1" sx={{ mb: 1 }}>
              KSE-100
            </Typography>
            {kseSync ? (
              <Typography variant="body2">
                Last synced: {new Date(kseSync.synced_at).toLocaleString()}
              </Typography>
            ) : (
              <Typography variant="body2" color="text.secondary">
                Not synced yet.
              </Typography>
            )}
          </CardContent>
        </Card>
        <Card sx={{ flex: 1 }}>
          <CardContent>
            <Typography variant="subtitle1" sx={{ mb: 1 }}>
              Stock prices
            </Typography>
            <Typography variant="h4" color="success.main">
              {prices.length}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              symbols with latest prices
            </Typography>
          </CardContent>
        </Card>
      </Stack>

      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
        <Card sx={{ flex: 1 }}>
          <CardContent>
            <Typography variant="subtitle1" sx={{ mb: 1 }}>
              KSE All Share (ALLSHR)
            </Typography>
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
              Full PSX listing — covers holdings outside KMI-30 and KSE-100.
            </Typography>
            {allShrSync ? (
              <Typography variant="body2">
                Last synced: {new Date(allShrSync.synced_at).toLocaleString()}
              </Typography>
            ) : (
              <Typography variant="body2" color="text.secondary">
                Not synced yet. Use “Sync All Share listings”.
              </Typography>
            )}
          </CardContent>
        </Card>
        <Card sx={{ flex: 1 }}>
          <CardContent>
            <Typography variant="subtitle1" sx={{ mb: 1 }}>
              KMI All Share (KMIALLSHR)
            </Typography>
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
              All Shariah-compliant listings — used for compliance tags on full sync.
            </Typography>
            {kmiAllShrSync ? (
              <Typography variant="body2">
                Last synced: {new Date(kmiAllShrSync.synced_at).toLocaleString()}
              </Typography>
            ) : (
              <Typography variant="body2" color="text.secondary">
                Not synced yet. Use “Sync All Share listings”.
              </Typography>
            )}
          </CardContent>
        </Card>
      </Stack>

      {uncoveredHoldings.length > 0 && (
        <Card>
          <CardContent>
            <Typography variant="subtitle1" sx={{ mb: 1 }}>
              Holdings outside KMI-30 & KSE-100
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              These symbols are in your portfolio but not part of the benchmark indices. Sync All
              Share listings to pull their prices.
            </Typography>
            <Stack direction="row" flexWrap="wrap" gap={1}>
              {uncoveredHoldings.map((h) => (
                <Chip
                  key={h.symbol}
                  size="small"
                  variant="outlined"
                  label={
                    h.currentPrice != null
                      ? `${h.symbol} ${formatPrice(h.currentPrice)}`
                      : `${h.symbol} (no price)`
                  }
                  color={h.currentPrice == null ? 'warning' : 'default'}
                />
              ))}
            </Stack>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent sx={{ p: 0, '&:last-child': { pb: 0 } }}>
          <Typography variant="subtitle1" sx={{ px: 2, pt: 2, pb: 1 }}>
            Sync history
          </Typography>
          {syncs.length === 0 ? (
            <Typography variant="body2" color="text.secondary" sx={{ p: 3 }}>
              No syncs yet. Click a sync button above to fetch from PSX.
            </Typography>
          ) : (
            <Table size="small">
              <TableHead>
                <TableRow>
                  {header('Index', 'index')}
                  {header('Synced at', 'syncedAt')}
                </TableRow>
              </TableHead>
              <TableBody>
                {sortedSyncs.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell>{indexLabel(s.index_code)}</TableCell>
                    <TableCell sx={{ color: 'text.secondary' }}>
                      {new Date(s.synced_at).toLocaleString()}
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
