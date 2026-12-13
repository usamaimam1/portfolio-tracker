import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Box,
  Card,
  CardContent,
  Chip,
  FormControl,
  IconButton,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Tooltip,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material'
import OpenInNewOutlinedIcon from '@mui/icons-material/OpenInNewOutlined'
import { BrokerIcon, EntityLabel, HoldingIcon } from '../components/EntityIcon'
import { HoldingDetailDrawer } from '../components/HoldingDetailDrawer'
import { usePortfolioContext } from '../context/PortfolioContext'
import { fetchStances, stanceTone, type HoldingStance } from '../lib/research-api'
import { useTableSort } from '../hooks/useTableSort'
import {
  filterByCompliance,
  formatPct,
  formatPkr,
  formatQty,
  summarizeCompliance,
} from '../lib/portfolio'
import type { ComplianceFilter, Holding } from '../types'

type HoldingsSortKey =
  | 'symbol'
  | 'compliance'
  | 'quantity'
  | 'avgCost'
  | 'price'
  | 'value'
  | 'weight'
  | 'pnl'
  | 'day'

type HoldingRow = Holding & {
  totalQuantity: number
  brokerQuantity: number | null
}

const holdingsAccessors: Record<
  HoldingsSortKey,
  (h: HoldingRow) => string | number | boolean | null
> = {
  symbol: (h) => h.symbol,
  compliance: (h) => h.shariahCompliant,
  quantity: (h) => h.quantity,
  avgCost: (h) => h.avgCost,
  price: (h) => h.currentPrice,
  value: (h) => h.marketValue,
  weight: (h) => h.portfolioWeight,
  pnl: (h) => h.unrealizedPnl,
  day: (h) => h.dayChangePct,
}

export function PortfolioPage() {
  const { holdings, holdingAllocations, holdingSectors, brokers, loading } = usePortfolioContext()
  const [complianceFilter, setComplianceFilter] = useState<ComplianceFilter>('all')
  const [brokerFilter, setBrokerFilter] = useState('all')
  const [selected, setSelected] = useState<Holding | null>(null)
  const [stances, setStances] = useState<Record<string, HoldingStance>>({})

  useEffect(() => {
    let active = true
    fetchStances()
      .then((rows) => {
        if (active) setStances(rows)
      })
      .catch(() => {
        if (active) setStances({})
      })
    return () => {
      active = false
    }
  }, [])

  const navigate = useNavigate()
  const { sortKey, sortDir, toggle, sort } = useTableSort<HoldingsSortKey>('value', 'desc')

  const brokerScopedHoldings = useMemo((): HoldingRow[] => {
    if (brokerFilter === 'all') {
      return holdings.map((holding) => ({
        ...holding,
        totalQuantity: holding.quantity,
        brokerQuantity: null,
      }))
    }

    const rows: HoldingRow[] = []
    for (const holding of holdings) {
      const brokerQty = holdingAllocations
        .filter(
          (allocation) =>
            allocation.symbol === holding.symbol && allocation.broker_id === brokerFilter,
        )
        .reduce((sum, allocation) => sum + Number(allocation.quantity), 0)

      if (brokerQty <= 0) continue

      const share = holding.quantity > 0 ? brokerQty / holding.quantity : 0
      rows.push({
        ...holding,
        quantity: brokerQty,
        totalQuantity: holding.quantity,
        brokerQuantity: brokerQty,
        marketValue: holding.marketValue * share,
        costBasis: holding.costBasis * share,
        unrealizedPnl: holding.unrealizedPnl * share,
        portfolioWeight: 0,
      })
    }

    const totalValue = rows.reduce((sum, row) => sum + row.marketValue, 0)
    for (const row of rows) {
      row.portfolioWeight = totalValue > 0 ? (row.marketValue / totalValue) * 100 : 0
    }

    return rows.sort((a, b) => b.marketValue - a.marketValue)
  }, [brokerFilter, holdingAllocations, holdings])

  const filtered = useMemo(
    () => filterByCompliance(brokerScopedHoldings, complianceFilter),
    [brokerScopedHoldings, complianceFilter],
  )
  const sorted = useMemo(() => sort(filtered, holdingsAccessors), [filtered, sort])

  const filteredSummary = useMemo(() => {
    const totalValue = filtered.reduce((sum, row) => sum + row.marketValue, 0)
    const totalCost = filtered.reduce((sum, row) => sum + row.costBasis, 0)
    return {
      totalValue,
      totalCost,
      unrealizedPnl: totalValue - totalCost,
      count: filtered.length,
    }
  }, [filtered])

  const filteredCompliance = useMemo(() => summarizeCompliance(filtered), [filtered])

  const selectedBrokerName =
    brokerFilter === 'all'
      ? null
      : (brokers.find((broker) => broker.id === brokerFilter)?.name ?? 'Selected broker')

  const header = (label: string, key: HoldingsSortKey, align: 'left' | 'right' = 'left') => (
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
          <Typography variant="h5">Holdings</Typography>
          <Typography variant="body2" color="text.secondary">
            {filteredSummary.count} positions · {formatPkr(filteredSummary.totalValue)}
            {selectedBrokerName ? ` · ${selectedBrokerName}` : ''} · click a row for trade detail
          </Typography>
        </Box>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems="center">
          <FormControl size="small" sx={{ minWidth: 180 }}>
            <InputLabel>Broker</InputLabel>
            <Select
              label="Broker"
              value={brokerFilter}
              onChange={(event) => setBrokerFilter(event.target.value)}
            >
              <MenuItem value="all">All brokers</MenuItem>
              {brokers.map((broker) => (
                <MenuItem key={broker.id} value={broker.id}>
                  <Stack direction="row" spacing={1} alignItems="center">
                    <BrokerIcon name={broker.name} />
                    <span>
                      {broker.name}
                      {!broker.is_active ? ' (inactive)' : ''}
                    </span>
                  </Stack>
                </MenuItem>
              ))}
            </Select>
          </FormControl>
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

      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
        <Card sx={{ flex: 1 }}>
          <CardContent>
            <Typography variant="overline" color="text.secondary">
              {selectedBrokerName ? `${selectedBrokerName} value` : 'Portfolio value'}
            </Typography>
            <Typography variant="h4">{formatPkr(filteredSummary.totalValue)}</Typography>
            <Typography variant="body2" color="text.secondary">
              {filteredSummary.count} holdings · P&L {formatPkr(filteredSummary.unrealizedPnl)}
            </Typography>
          </CardContent>
        </Card>
        <Card sx={{ flex: 1 }}>
          <CardContent>
            <Typography variant="overline" color="text.secondary">
              Shariah compliant
            </Typography>
            <Typography variant="h4" color="success.main">
              {filteredCompliance.compliantWeight.toFixed(1)}%
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {formatPkr(filteredCompliance.compliantValue)} · {filteredCompliance.compliantCount}{' '}
              holdings
            </Typography>
          </CardContent>
        </Card>
        <Card sx={{ flex: 1 }}>
          <CardContent>
            <Typography variant="overline" color="text.secondary">
              Non-compliant
            </Typography>
            <Typography
              variant="h4"
              color={
                filteredCompliance.nonCompliantWeight > 0 ? 'error.main' : 'text.secondary'
              }
            >
              {filteredCompliance.nonCompliantWeight.toFixed(1)}%
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {formatPkr(filteredCompliance.nonCompliantValue)} ·{' '}
              {filteredCompliance.nonCompliantCount} holdings
            </Typography>
          </CardContent>
        </Card>
      </Stack>

      <Card>
        <CardContent sx={{ p: 0, '&:last-child': { pb: 0 } }}>
          {filtered.length === 0 ? (
            <Typography variant="body2" color="text.secondary" sx={{ p: 3 }}>
              No holdings match this filter
              {selectedBrokerName
                ? `. Assign quantity to ${selectedBrokerName} in a holding drawer first.`
                : '.'}
            </Typography>
          ) : (
            <Table size="small">
              <TableHead>
                <TableRow>
                  {header('Symbol', 'symbol')}
                  <TableCell>Allocation</TableCell>
                  {header('Compliance', 'compliance')}
                  <TableCell>Stance</TableCell>
                  {header(
                    selectedBrokerName ? 'Broker qty' : 'Qty',
                    'quantity',
                    'right',
                  )}
                  {header('Avg cost', 'avgCost', 'right')}
                  {header('Price', 'price', 'right')}
                  {header('Value', 'value', 'right')}
                  {header('Weight', 'weight', 'right')}
                  {header('P&L', 'pnl', 'right')}
                  {header('Day', 'day', 'right')}
                  <TableCell sx={{ width: 44 }} />
                </TableRow>
              </TableHead>
              <TableBody>
                {sorted.map((h) => {
                  const fullHolding = holdings.find((holding) => holding.symbol === h.symbol) ?? h
                  const allocations = holdingAllocations.filter(
                    (allocation) => allocation.symbol === h.symbol,
                  )
                  const byBroker = new Map<string, number>()
                  for (const allocation of allocations) {
                    byBroker.set(
                      allocation.broker_id,
                      (byBroker.get(allocation.broker_id) ?? 0) + Number(allocation.quantity),
                    )
                  }
                  const allocated = [...byBroker.values()].reduce(
                    (sum, quantity) => sum + quantity,
                    0,
                  )
                  const unallocated = Math.max(0, h.totalQuantity - allocated)
                  const balanced = Math.abs(allocated - h.totalQuantity) < 0.0001

                  return (
                    <TableRow
                      key={h.symbol}
                      hover
                      selected={selected?.symbol === h.symbol}
                      onClick={() => navigate(`/portfolio/${h.symbol}`)}
                      sx={{ cursor: 'pointer' }}
                    >
                      <TableCell>
                        <EntityLabel
                          icon={<HoldingIcon symbol={h.symbol} />}
                          primary={h.symbol}
                          secondary={
                            (() => {
                              const sector = holdingSectors.find(
                                (s) => s.symbol === h.symbol,
                              )?.sector
                              const brokerNote =
                                brokerFilter !== 'all'
                                  ? `of ${formatQty(h.totalQuantity)} total`
                                  : null
                              if (sector && brokerNote) return `${sector} · ${brokerNote}`
                              return sector ?? brokerNote ?? undefined
                            })()
                          }
                        />
                      </TableCell>
                      <TableCell>
                        <Chip
                          size="small"
                          label={
                            balanced
                              ? 'Assigned'
                              : `${formatQty(allocated)} / ${formatQty(h.totalQuantity)}`
                          }
                          color={balanced ? 'success' : 'warning'}
                          variant="outlined"
                        />
                      </TableCell>
                      <TableCell>
                        <Chip
                          size="small"
                          label={h.shariahCompliant ? 'Shariah' : 'Non'}
                          color={h.shariahCompliant ? 'success' : 'warning'}
                          variant="outlined"
                        />
                      </TableCell>
                      <TableCell>
                        {stances[h.symbol] ? (
                          <Tooltip title={stances[h.symbol].rationale}>
                            <Chip
                              size="small"
                              variant="outlined"
                              color={stanceTone(stances[h.symbol].stance)}
                              label={stances[h.symbol].stance}
                            />
                          </Tooltip>
                        ) : (
                          <Typography variant="caption" color="text.secondary">
                            —
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell align="right">
                        <Tooltip
                          arrow
                          placement="top"
                          title={
                            <Box sx={{ minWidth: 170, py: 0.5 }}>
                              <Typography variant="caption" fontWeight={700}>
                                Quantity by broker
                              </Typography>
                              {[...byBroker.entries()].map(([brokerId, quantity]) => (
                                <Stack
                                  key={brokerId}
                                  direction="row"
                                  justifyContent="space-between"
                                  spacing={2}
                                >
                                  <Typography variant="caption">
                                    {brokers.find((broker) => broker.id === brokerId)?.name ??
                                      'Unknown'}
                                  </Typography>
                                  <Typography variant="caption" fontWeight={700}>
                                    {formatQty(quantity)}
                                  </Typography>
                                </Stack>
                              ))}
                              {unallocated > 0 && (
                                <Stack
                                  direction="row"
                                  justifyContent="space-between"
                                  spacing={2}
                                >
                                  <Typography variant="caption">Unallocated</Typography>
                                  <Typography variant="caption" fontWeight={700}>
                                    {formatQty(unallocated)}
                                  </Typography>
                                </Stack>
                              )}
                              {allocations.length === 0 && (
                                <Typography variant="caption">
                                  No broker allocation yet
                                </Typography>
                              )}
                            </Box>
                          }
                        >
                          <Box
                            component="span"
                            sx={{
                              cursor: 'help',
                              borderBottom: '1px dotted',
                              borderColor: 'text.secondary',
                            }}
                          >
                            {formatQty(h.quantity)}
                          </Box>
                        </Tooltip>
                      </TableCell>
                      <TableCell align="right">{formatPkr(h.avgCost)}</TableCell>
                      <TableCell align="right">
                        {h.currentPrice !== null ? formatPkr(h.currentPrice) : '—'}
                      </TableCell>
                      <TableCell align="right">{formatPkr(h.marketValue)}</TableCell>
                      <TableCell align="right">{h.portfolioWeight.toFixed(2)}%</TableCell>
                      <TableCell
                        align="right"
                        sx={{ color: h.unrealizedPnl >= 0 ? 'success.main' : 'error.main' }}
                      >
                        {formatPkr(h.unrealizedPnl)}
                      </TableCell>
                      <TableCell
                        align="right"
                        sx={{
                          color:
                            h.dayChangePct != null && h.dayChangePct >= 0
                              ? 'success.main'
                              : 'error.main',
                        }}
                      >
                        {h.dayChangePct != null ? formatPct(h.dayChangePct) : '—'}
                      </TableCell>
                      <TableCell align="right" sx={{ p: 0.5 }}>
                        <Tooltip title="Quick view">
                          <IconButton
                            size="small"
                            onClick={(event) => {
                              event.stopPropagation()
                              setSelected(fullHolding)
                            }}
                          >
                            <OpenInNewOutlinedIcon fontSize="inherit" />
                          </IconButton>
                        </Tooltip>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <HoldingDetailDrawer
        holding={selected}
        open={!!selected}
        onClose={() => setSelected(null)}
      />
    </Stack>
  )
}
