import { useMemo, useState, type ReactNode } from 'react'
import { Link as RouterLink } from 'react-router-dom'
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Divider,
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
import { WeightModeToggle } from '../components/WeightModeToggle'
import { AllocationSpendPanel } from '../components/AllocationSpendPanel'
import { BrokerIcon, EntityLabel, HoldingIcon, SectorIcon } from '../components/EntityIcon'
import { usePortfolioContext } from '../context/PortfolioContext'
import { indexLabel } from '../lib/index-labels'
import { brokerName, ownerName } from '../lib/parties'
import { UNASSIGNED_SECTOR } from '../lib/sectors'
import { summarizeAllocationSpend } from '../lib/portfolio-settings'
import {
  formatPct,
  formatPkr,
  userTransactionFees,
  withWeightMode,
} from '../lib/portfolio'
import type { ComparisonRow, WeightMode } from '../types'

interface ChartDatum {
  label: string
  value: number
  color: string
  icon?: ReactNode
}

const CHART_COLORS = [
  '#0f766e',
  '#2563eb',
  '#7c3aed',
  '#d97706',
  '#db2777',
  '#0891b2',
  '#65a30d',
  '#475569',
]

function StatCard({
  label,
  value,
  detail,
  tone = 'default',
}: {
  label: string
  value: string
  detail: string
  tone?: 'default' | 'success' | 'error'
}) {
  return (
    <Card sx={{ flex: 1, minWidth: 190 }}>
      <CardContent>
        <Typography variant="overline" color="text.secondary">
          {label}
        </Typography>
        <Typography
          variant="h5"
          color={
            tone === 'success'
              ? 'success.main'
              : tone === 'error'
                ? 'error.main'
                : 'text.primary'
          }
        >
          {value}
        </Typography>
        <Typography variant="caption" color="text.secondary">
          {detail}
        </Typography>
      </CardContent>
    </Card>
  )
}

function DonutChart({
  data,
  centerValue,
  centerLabel,
}: {
  data: ChartDatum[]
  centerValue: string
  centerLabel: string
}) {
  const total = data.reduce((sum, item) => sum + Math.max(item.value, 0), 0)
  let cursor = 0
  const stops = data
    .filter((item) => item.value > 0)
    .map((item) => {
      const start = cursor
      cursor += total > 0 ? (item.value / total) * 100 : 0
      return `${item.color} ${start}% ${cursor}%`
    })
  const background = stops.length > 0 ? `conic-gradient(${stops.join(',')})` : '#e2e8f0'

  return (
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={3} alignItems="center">
      <Box
        sx={{
          width: 156,
          height: 156,
          borderRadius: '50%',
          background,
          position: 'relative',
          flexShrink: 0,
          '&::after': {
            content: '""',
            position: 'absolute',
            inset: 25,
            borderRadius: '50%',
            bgcolor: 'background.paper',
          },
        }}
      >
        <Box
          sx={{
            position: 'absolute',
            inset: 0,
            zIndex: 1,
            display: 'grid',
            placeContent: 'center',
            textAlign: 'center',
            pointerEvents: 'none',
          }}
        >
          <Typography variant="subtitle1" fontWeight={700}>
            {centerValue}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {centerLabel}
          </Typography>
        </Box>
      </Box>
      <Stack spacing={1} sx={{ width: '100%', minWidth: 0 }}>
        {data.map((item) => (
          <Stack
            key={item.label}
            direction="row"
            justifyContent="space-between"
            alignItems="center"
            spacing={1}
          >
            <Stack direction="row" spacing={1} alignItems="center" minWidth={0}>
              {item.icon ?? (
                <Box
                  sx={{
                    width: 10,
                    height: 10,
                    borderRadius: '50%',
                    bgcolor: item.color,
                    flexShrink: 0,
                  }}
                />
              )}
              <Typography variant="body2" noWrap>
                {item.label}
              </Typography>
            </Stack>
            <Typography variant="body2" fontWeight={600}>
              {total > 0 ? `${((item.value / total) * 100).toFixed(1)}%` : '0%'}
            </Typography>
          </Stack>
        ))}
      </Stack>
    </Stack>
  )
}

function DistributionBars({
  data,
  valueFormatter = formatPkr,
}: {
  data: ChartDatum[]
  valueFormatter?: (value: number) => string
}) {
  const max = Math.max(...data.map((item) => item.value), 0)

  if (data.length === 0) {
    return (
      <Typography variant="body2" color="text.secondary">
        No data available.
      </Typography>
    )
  }

  return (
    <Stack spacing={1.5}>
      {data.map((item) => (
        <Box key={item.label}>
          <Stack direction="row" justifyContent="space-between" spacing={2} sx={{ mb: 0.5 }}>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0, flex: 1 }}>
              {item.icon}
              <Typography variant="body2" fontWeight={600} noWrap>
                {item.label}
              </Typography>
            </Stack>
            <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>
              {valueFormatter(item.value)}
            </Typography>
          </Stack>
          <Box sx={{ height: 8, borderRadius: 10, bgcolor: '#e2e8f0', overflow: 'hidden' }}>
            <Box
              sx={{
                width: `${max > 0 ? Math.max((item.value / max) * 100, 2) : 0}%`,
                height: '100%',
                borderRadius: 10,
                bgcolor: item.color,
              }}
            />
          </Box>
        </Box>
      ))}
    </Stack>
  )
}

export function DashboardPage() {
  const {
    summary,
    compliance,
    holdings,
    transactions,
    holdingAllocations,
    holdingSectors,
    dividends,
    brokers,
    portfolioOwners,
    comparison,
    benchmark,
    loading,
    error,
    syncs,
    syncing,
    syncIndexes,
    portfolioSettings,
    constituentsByIndex,
  } = usePortfolioContext()
  const [weightMode, setWeightMode] = useState<WeightMode>('actual')

  const allocationSpend = useMemo(() => {
    const code = portfolioSettings.primaryIndex
    return summarizeAllocationSpend(
      holdings,
      constituentsByIndex[code],
      portfolioSettings.rules[code],
      code,
    )
  }, [constituentsByIndex, holdings, portfolioSettings])

  const weightedComparison = useMemo(
    () => withWeightMode(comparison, weightMode),
    [comparison, weightMode],
  )
  const topDrift = useMemo(
    () =>
      [...weightedComparison]
        .filter((row) => row.indexWeight > 0 && row.shariahCompliant)
        .sort((a, b) => a.drift - b.drift)
        .slice(0, 5),
    [weightedComparison],
  )
  const sortedHoldings = useMemo(
    () => [...holdings].sort((a, b) => b.marketValue - a.marketValue),
    [holdings],
  )

  const dayPnl = holdings.reduce((sum, holding) => {
    if (holding.dayChangePct == null || holding.dayChangePct === -100) return sum
    const previousValue = holding.marketValue / (1 + holding.dayChangePct / 100)
    return sum + holding.marketValue - previousValue
  }, 0)
  const previousPortfolioValue = summary.totalValue - dayPnl
  const dayChangePct =
    previousPortfolioValue > 0 ? (dayPnl / previousPortfolioValue) * 100 : 0
  const totalReturnPct =
    summary.totalCost > 0 ? (summary.unrealizedPnl / summary.totalCost) * 100 : 0

  const holdingMap = new Map(holdings.map((holding) => [holding.symbol, holding]))
  const allocatedValue = holdingAllocations.reduce((sum, allocation) => {
    const holding = holdingMap.get(allocation.symbol)
    return sum + Number(allocation.quantity) * (holding?.currentPrice ?? 0)
  }, 0)
  const allocationCoverage =
    summary.totalValue > 0
      ? Math.min((allocatedValue / summary.totalValue) * 100, 100)
      : 0
  const fullyAllocatedPositions = holdings.filter((holding) => {
    const allocated = holdingAllocations
      .filter((allocation) => allocation.symbol === holding.symbol)
      .reduce((sum, allocation) => sum + Number(allocation.quantity), 0)
    return Math.abs(allocated - holding.quantity) < 0.0001
  }).length

  const brokerData = useMemo(() => {
    const values = new Map<string, number>()
    for (const allocation of holdingAllocations) {
      const holding = holdingMap.get(allocation.symbol)
      const value = Number(allocation.quantity) * (holding?.currentPrice ?? 0)
      const label = brokerName(brokers, allocation.broker_id)
      values.set(label, (values.get(label) ?? 0) + value)
    }
    const result = [...values.entries()]
      .map(([label, value], index) => ({
        label,
        value,
        color: CHART_COLORS[index % CHART_COLORS.length],
        icon: <BrokerIcon name={label === 'Unallocated' ? null : label} />,
      }))
      .sort((a, b) => b.value - a.value)
    const unallocated = Math.max(summary.totalValue - result.reduce((sum, row) => sum + row.value, 0), 0)
    if (unallocated > 0.01) {
      result.push({
        label: 'Unallocated',
        value: unallocated,
        color: '#cbd5e1',
        icon: <BrokerIcon name={null} />,
      })
    }
    return result
  }, [brokers, holdingAllocations, holdingMap, summary.totalValue])

  const ownerData = useMemo(() => {
    const values = new Map<string, number>()
    for (const allocation of holdingAllocations) {
      const holding = holdingMap.get(allocation.symbol)
      const value = Number(allocation.quantity) * (holding?.currentPrice ?? 0)
      const label = ownerName(portfolioOwners, allocation.portfolio_owner_id)
      values.set(label, (values.get(label) ?? 0) + value)
    }
    return [...values.entries()]
      .map(([label, value], index) => ({
        label,
        value,
        color: CHART_COLORS[(index + 2) % CHART_COLORS.length],
      }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 6)
  }, [holdingAllocations, holdingMap, portfolioOwners])

  const holdingData = sortedHoldings.slice(0, 7).map((holding, index) => ({
    label: holding.symbol,
    value: holding.marketValue,
    color: CHART_COLORS[index % CHART_COLORS.length],
    icon: <HoldingIcon symbol={holding.symbol} />,
  }))

  const sectorMap = useMemo(() => {
    const map = new Map<string, string>()
    for (const row of holdingSectors) {
      map.set(row.symbol, row.sector)
    }
    return map
  }, [holdingSectors])

  const sectorData = useMemo(() => {
    const values = new Map<string, { value: number; pnl: number; count: number }>()
    for (const holding of holdings) {
      const sector = sectorMap.get(holding.symbol) ?? UNASSIGNED_SECTOR
      const current = values.get(sector) ?? { value: 0, pnl: 0, count: 0 }
      current.value += holding.marketValue
      current.pnl += holding.unrealizedPnl
      current.count += 1
      values.set(sector, current)
    }
    return [...values.entries()]
      .map(([label, stats], index) => ({
        label,
        value: stats.value,
        pnl: stats.pnl,
        count: stats.count,
        color: CHART_COLORS[index % CHART_COLORS.length],
        icon: <SectorIcon sector={label} />,
      }))
      .sort((a, b) => b.value - a.value)
  }, [holdings, sectorMap])

  const sectorChartData = sectorData.map(({ label, value, color }) => ({ label, value, color }))

  const totalDividendIncome = dividends.reduce((sum, row) => sum + Number(row.amount), 0)
  const ytdStart = `${new Date().getFullYear()}-01-01`
  const ytdDividends = dividends
    .filter((row) => row.payment_date >= ytdStart)
    .reduce((sum, row) => sum + Number(row.amount), 0)
  const trailingYearStart = new Date()
  trailingYearStart.setFullYear(trailingYearStart.getFullYear() - 1)
  const trailingYearKey = trailingYearStart.toISOString().slice(0, 10)
  const trailingYearDividends = dividends
    .filter((row) => row.payment_date >= trailingYearKey)
    .reduce((sum, row) => sum + Number(row.amount), 0)
  const dividendYieldPct =
    summary.totalValue > 0 ? (trailingYearDividends / summary.totalValue) * 100 : 0
  const topDividendPayers = useMemo(() => {
    const bySymbol = new Map<string, number>()
    for (const row of dividends) {
      bySymbol.set(row.symbol, (bySymbol.get(row.symbol) ?? 0) + Number(row.amount))
    }
    return [...bySymbol.entries()]
      .map(([symbol, amount]) => ({ symbol, amount }))
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 5)
  }, [dividends])

  const complianceData: ChartDatum[] = [
    { label: 'Shariah compliant', value: compliance.compliantValue, color: '#059669' },
    { label: 'Non-compliant', value: compliance.nonCompliantValue, color: '#f59e0b' },
  ].filter((item) => item.value > 0)

  const thirtyDaysAgo = new Date()
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30)
  const recentTransactions = transactions.filter(
    (transaction) => new Date(transaction.trade_date) >= thirtyDaysAgo,
  )
  const recentBuyValue = recentTransactions
    .filter((transaction) => transaction.type === 'buy')
    .reduce(
      (sum, transaction) =>
        sum +
        Number(transaction.quantity) * Number(transaction.price_per_share) +
        userTransactionFees(transaction),
      0,
    )
  const recentSellValue = recentTransactions
    .filter((transaction) => transaction.type === 'sell')
    .reduce(
      (sum, transaction) =>
        sum + Number(transaction.quantity) * Number(transaction.price_per_share),
      0,
    )
  const topFiveWeight = sortedHoldings
    .slice(0, 5)
    .reduce((sum, holding) => sum + holding.portfolioWeight, 0)
  const largestHolding = sortedHoldings[0]
  const lastSync = syncs.find((sync) => sync.index_code === benchmark)

  const insights = [
    {
      label: allocationCoverage >= 99.99 ? 'Custody complete' : 'Custody needs attention',
      detail:
        allocationCoverage >= 99.99
          ? `All ${fullyAllocatedPositions} positions are assigned by broker and owner.`
          : `${fullyAllocatedPositions}/${holdings.length} positions fully assigned; ${allocationCoverage.toFixed(1)}% by value covered.`,
      color: allocationCoverage >= 99.99 ? 'success' : 'warning',
    },
    {
      label: topFiveWeight > 70 ? 'High concentration' : 'Diversification',
      detail: `Top five positions represent ${topFiveWeight.toFixed(1)}% of portfolio value.`,
      color: topFiveWeight > 70 ? 'warning' : 'success',
    },
    {
      label: 'Largest position',
      detail: largestHolding
        ? `${largestHolding.symbol} is ${largestHolding.portfolioWeight.toFixed(1)}% (${formatPkr(largestHolding.marketValue)}).`
        : 'No holdings yet.',
      color: largestHolding && largestHolding.portfolioWeight > 25 ? 'warning' : 'default',
    },
    {
      label: sectorData[0] ? `Top sector: ${sectorData[0].label}` : 'Sectors unassigned',
      detail: sectorData[0]
        ? `${((sectorData[0].value / Math.max(summary.totalValue, 1)) * 100).toFixed(1)}% of value · P&L ${formatPkr(sectorData[0].pnl)}`
        : 'Assign sectors in holdings to unlock sector insights.',
      color: sectorData[0] && sectorData[0].label === UNASSIGNED_SECTOR ? 'warning' : 'default',
    },
  ] as const

  if (loading) return <Typography color="text.secondary">Loading…</Typography>

  return (
    <Stack spacing={3}>
      {error && <Alert severity="error">{error}</Alert>}

      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        justifyContent="space-between"
        gap={2}
      >
        <Box>
          <Typography variant="h5">Portfolio overview</Typography>
          <Typography variant="body2" color="text.secondary">
            {indexLabel(benchmark)} ·{' '}
            {lastSync
              ? `Market data updated ${new Date(lastSync.synced_at).toLocaleString()}`
              : 'Market data not synced'}
          </Typography>
        </Box>
        <Button variant="contained" disabled={syncing !== null} onClick={() => syncIndexes()}>
          {syncing === 'benchmark' ? 'Syncing…' : 'Sync market data'}
        </Button>
      </Stack>

      <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
        <StatCard
          label="Portfolio value"
          value={formatPkr(summary.totalValue)}
          detail={`Cost basis ${formatPkr(summary.totalCost)}`}
        />
        <StatCard
          label="Total return"
          value={formatPkr(summary.unrealizedPnl)}
          detail={`${formatPct(totalReturnPct)} on invested capital`}
          tone={summary.unrealizedPnl >= 0 ? 'success' : 'error'}
        />
        <StatCard
          label="Today's movement"
          value={formatPkr(dayPnl)}
          detail={`${formatPct(dayChangePct)} estimated from latest prices`}
          tone={dayPnl >= 0 ? 'success' : 'error'}
        />
        <StatCard
          label="Custody allocated"
          value={`${allocationCoverage.toFixed(1)}%`}
          detail={`${fullyAllocatedPositions}/${holdings.length} positions fully assigned`}
          tone={allocationCoverage >= 99.99 ? 'success' : 'default'}
        />
        <StatCard
          label="Dividend income (YTD)"
          value={formatPkr(ytdDividends)}
          detail={`Lifetime ${formatPkr(totalDividendIncome)} · TTM yield ${dividendYieldPct.toFixed(2)}%`}
          tone="success"
        />
      </Stack>

      <AllocationSpendPanel summary={allocationSpend} holdings={holdings} />

      <Stack direction={{ xs: 'column', lg: 'row' }} spacing={2}>
        <Card sx={{ flex: 1 }}>
          <CardContent>
            <Typography variant="subtitle1">Portfolio concentration</Typography>
            <Typography variant="caption" color="text.secondary">
              Market value of your seven largest positions
            </Typography>
            <Box sx={{ mt: 2 }}>
              <DistributionBars data={holdingData} />
            </Box>
          </CardContent>
        </Card>

        <Card sx={{ flex: 1 }}>
          <CardContent>
            <Typography variant="subtitle1">Broker custody</Typography>
            <Typography variant="caption" color="text.secondary">
              Current allocated market value by broker
            </Typography>
            <Box sx={{ mt: 2 }}>
              <DonutChart
                data={brokerData}
                centerValue={`${allocationCoverage.toFixed(0)}%`}
                centerLabel="allocated"
              />
            </Box>
          </CardContent>
        </Card>
      </Stack>

      <Stack direction={{ xs: 'column', lg: 'row' }} spacing={2}>
        <Card sx={{ flex: 1 }}>
          <CardContent>
            <Typography variant="subtitle1">Owner distribution</Typography>
            <Typography variant="caption" color="text.secondary">
              Current allocated market value by beneficial owner
            </Typography>
            <Box sx={{ mt: 2 }}>
              <DistributionBars data={ownerData} />
            </Box>
          </CardContent>
        </Card>

        <Card sx={{ flex: 1 }}>
          <CardContent>
            <Typography variant="subtitle1">Shariah exposure</Typography>
            <Typography variant="caption" color="text.secondary">
              Compliance mix by current market value
            </Typography>
            <Box sx={{ mt: 2 }}>
              <DonutChart
                data={complianceData}
                centerValue={`${compliance.compliantWeight.toFixed(0)}%`}
                centerLabel="compliant"
              />
            </Box>
          </CardContent>
        </Card>
      </Stack>

      <Stack direction={{ xs: 'column', lg: 'row' }} spacing={2}>
        <Card sx={{ flex: 1.2 }}>
          <CardContent>
            <Typography variant="subtitle1">Sector allocation</Typography>
            <Typography variant="caption" color="text.secondary">
              Portfolio weight by assigned investment sector
            </Typography>
            <Box sx={{ mt: 2 }}>
              {sectorChartData.length === 0 ? (
                <Typography variant="body2" color="text.secondary">
                  Assign sectors from the holdings drawer to see this breakdown.
                </Typography>
              ) : (
                <DonutChart
                  data={sectorChartData}
                  centerValue={`${sectorData.filter((s) => s.label !== UNASSIGNED_SECTOR).length}`}
                  centerLabel="sectors"
                />
              )}
            </Box>
          </CardContent>
        </Card>

        <Card sx={{ flex: 1.3 }}>
          <CardContent>
            <Typography variant="subtitle1">Sector performance</Typography>
            <Typography variant="caption" color="text.secondary">
              Unrealized P&amp;L and weight by sector
            </Typography>
            {sectorData.length === 0 ? (
              <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
                No holdings yet.
              </Typography>
            ) : (
              <Table size="small" sx={{ mt: 1.5, tableLayout: 'fixed', width: '100%' }}>
                <TableHead>
                  <TableRow>
                    <TableCell sx={{ width: '46%' }}>Sector</TableCell>
                    <TableCell align="right" sx={{ width: '14%' }}>
                      Weight
                    </TableCell>
                    <TableCell align="right" sx={{ width: '20%' }}>
                      Value
                    </TableCell>
                    <TableCell align="right" sx={{ width: '20%' }}>
                      P&amp;L
                    </TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {sectorData.map((row) => (
                    <TableRow key={row.label}>
                      <TableCell sx={{ whiteSpace: 'normal', wordBreak: 'break-word' }}>
                        <EntityLabel
                          icon={<SectorIcon sector={row.label} />}
                          primary={row.label}
                          secondary={`${row.count} holdings`}
                          primaryVariant="body2"
                          noWrap={false}
                        />
                      </TableCell>
                      <TableCell align="right">
                        {summary.totalValue > 0
                          ? `${((row.value / summary.totalValue) * 100).toFixed(1)}%`
                          : '0%'}
                      </TableCell>
                      <TableCell align="right">{formatPkr(row.value)}</TableCell>
                      <TableCell
                        align="right"
                        sx={{ color: row.pnl >= 0 ? 'success.main' : 'error.main', fontWeight: 600 }}
                      >
                        {formatPkr(row.pnl)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </Stack>

      <Stack direction={{ xs: 'column', lg: 'row' }} spacing={2}>
        <Card sx={{ flex: 1 }}>
          <CardContent>
            <Typography variant="subtitle1">Dividend summary</Typography>
            <Typography variant="caption" color="text.secondary">
              Cash dividends registered against your holdings
            </Typography>
            <Stack direction="row" spacing={2} sx={{ mt: 2 }} flexWrap="wrap" useFlexGap>
              <Box>
                <Typography variant="caption" color="text.secondary">
                  YTD
                </Typography>
                <Typography variant="h6" color="success.main">
                  {formatPkr(ytdDividends)}
                </Typography>
              </Box>
              <Box>
                <Typography variant="caption" color="text.secondary">
                  Trailing 12 months
                </Typography>
                <Typography variant="h6">{formatPkr(trailingYearDividends)}</Typography>
              </Box>
              <Box>
                <Typography variant="caption" color="text.secondary">
                  Lifetime
                </Typography>
                <Typography variant="h6">{formatPkr(totalDividendIncome)}</Typography>
              </Box>
              <Box>
                <Typography variant="caption" color="text.secondary">
                  TTM yield
                </Typography>
                <Typography variant="h6">{dividendYieldPct.toFixed(2)}%</Typography>
              </Box>
            </Stack>
          </CardContent>
        </Card>

        <Card sx={{ flex: 1 }}>
          <CardContent>
            <Typography variant="subtitle1">Top dividend payers</Typography>
            <Typography variant="caption" color="text.secondary">
              Lifetime cash received by symbol
            </Typography>
            {topDividendPayers.length === 0 ? (
              <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
                Add dividends on the Dividends tab or from a holding drawer.
              </Typography>
            ) : (
              <Table size="small" sx={{ mt: 1.5 }}>
                <TableHead>
                  <TableRow>
                    <TableCell>Symbol</TableCell>
                    <TableCell align="right">Received</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {topDividendPayers.map((row) => (
                    <TableRow key={row.symbol}>
                      <TableCell>
                        <Typography fontWeight={600}>{row.symbol}</Typography>
                      </TableCell>
                      <TableCell align="right">{formatPkr(row.amount)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </Stack>

      <Card>
        <CardContent>
          <Typography variant="subtitle1">Portfolio insights</Typography>
          <Stack
            direction={{ xs: 'column', md: 'row' }}
            spacing={0}
            divider={<Divider orientation="vertical" flexItem />}
            sx={{ mt: 1.5 }}
          >
            {insights.map((insight) => (
              <Box key={insight.label} sx={{ flex: 1, px: { xs: 0, md: 2 }, py: 1 }}>
                <Chip
                  size="small"
                  label={insight.label}
                  color={insight.color === 'default' ? 'default' : insight.color}
                  variant="outlined"
                  sx={{ mb: 1 }}
                />
                <Typography variant="body2" color="text.secondary">
                  {insight.detail}
                </Typography>
              </Box>
            ))}
          </Stack>
        </CardContent>
      </Card>

      <Stack direction={{ xs: 'column', lg: 'row' }} spacing={2}>
        <Card sx={{ flex: 1.35 }}>
          <CardContent>
            <Stack
              direction="row"
              justifyContent="space-between"
              alignItems="center"
              sx={{ mb: 1 }}
            >
              <Box>
                <Typography variant="subtitle1">Top underweight opportunities</Typography>
                <Typography variant="caption" color="text.secondary">
                  Shariah-compliant names with the largest negative drift
                </Typography>
              </Box>
              <WeightModeToggle value={weightMode} onChange={setWeightMode} />
            </Stack>
            {topDrift.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                Sync indexes to see portfolio drift.
              </Typography>
            ) : (
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Symbol</TableCell>
                    <TableCell align="right">Target</TableCell>
                    <TableCell align="right">Portfolio</TableCell>
                    <TableCell align="right">Drift</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {topDrift.map((row: ComparisonRow) => (
                    <TableRow key={row.symbol}>
                      <TableCell>
                        <Typography variant="body2" fontWeight={700}>
                          {row.symbol}
                        </Typography>
                      </TableCell>
                      <TableCell align="right">{row.indexWeight.toFixed(2)}%</TableCell>
                      <TableCell align="right">{row.portfolioWeight.toFixed(2)}%</TableCell>
                      <TableCell align="right" sx={{ color: 'warning.main', fontWeight: 600 }}>
                        {formatPct(row.drift)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            <Link
              component={RouterLink}
              to="/compare"
              variant="body2"
              sx={{ mt: 1.5, display: 'inline-block' }}
            >
              View full comparison →
            </Link>
          </CardContent>
        </Card>

        <Card sx={{ flex: 0.65 }}>
          <CardContent>
            <Typography variant="subtitle1">30-day trading activity</Typography>
            <Typography variant="caption" color="text.secondary">
              {recentTransactions.length} transactions
            </Typography>
            <Stack spacing={2} sx={{ mt: 2 }}>
              <Box>
                <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.5 }}>
                  <Typography variant="body2">Purchases</Typography>
                  <Typography variant="body2" fontWeight={700} color="success.main">
                    {formatPkr(recentBuyValue)}
                  </Typography>
                </Stack>
                <LinearProgress
                  variant="determinate"
                  color="success"
                  value={
                    recentBuyValue + recentSellValue > 0
                      ? (recentBuyValue / (recentBuyValue + recentSellValue)) * 100
                      : 0
                  }
                  sx={{ height: 8, borderRadius: 8 }}
                />
              </Box>
              <Box>
                <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.5 }}>
                  <Typography variant="body2">Sales</Typography>
                  <Typography variant="body2" fontWeight={700} color="error.main">
                    {formatPkr(recentSellValue)}
                  </Typography>
                </Stack>
                <LinearProgress
                  variant="determinate"
                  color="error"
                  value={
                    recentBuyValue + recentSellValue > 0
                      ? (recentSellValue / (recentBuyValue + recentSellValue)) * 100
                      : 0
                  }
                  sx={{ height: 8, borderRadius: 8 }}
                />
              </Box>
              <Divider />
              <Stack direction="row" justifyContent="space-between">
                <Typography variant="body2" color="text.secondary">
                  Net cash flow
                </Typography>
                <Typography
                  variant="body2"
                  fontWeight={700}
                  color={recentBuyValue - recentSellValue >= 0 ? 'success.main' : 'error.main'}
                >
                  {formatPkr(recentBuyValue - recentSellValue)}
                </Typography>
              </Stack>
            </Stack>
            <Link
              component={RouterLink}
              to="/transactions"
              variant="body2"
              sx={{ mt: 2, display: 'inline-block' }}
            >
              View transactions →
            </Link>
          </CardContent>
        </Card>
      </Stack>
    </Stack>
  )
}
