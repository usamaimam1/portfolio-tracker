import { useMemo, useState } from 'react'
import { Link as RouterLink } from 'react-router-dom'
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Checkbox,
  FormControl,
  FormControlLabel,
  InputLabel,
  Link,
  MenuItem,
  Select,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material'
import { usePortfolioContext } from '../context/PortfolioContext'
import { useTableSort } from '../hooks/useTableSort'
import { plannerExplain } from '../lib/ai-api'
import { indexLabel } from '../lib/index-labels'
import { getPlannerConstraints } from '../lib/portfolio-settings'
import { formatPct, formatPrice, formatPkr, formatQty } from '../lib/portfolio'
import type { ShareBuySuggestion } from '../types'

type BuySortKey = 'symbol' | 'shares' | 'price' | 'cost' | 'driftAfter' | 'bucket'

export function PlannerPage() {
  const {
    loading,
    suggestInvest,
    portfolioSettings,
    primaryComparison,
    watchlist,
    brokers,
    portfolioOwners,
  } = usePortfolioContext()
  const [investAmount, setInvestAmount] = useState(50000)
  const [includeCustomHoldings, setIncludeCustomHoldings] = useState(false)
  const [includeWatchlist, setIncludeWatchlist] = useState(false)
  const [brokerId, setBrokerId] = useState('')
  const [ownerId, setOwnerId] = useState('')
  const [aiExplanation, setAiExplanation] = useState<string | null>(null)
  const [aiLoading, setAiLoading] = useState(false)
  const [aiError, setAiError] = useState<string | null>(null)
  const buyPlan = suggestInvest(investAmount, includeCustomHoldings, includeWatchlist)
  const buySort = useTableSort<BuySortKey>('cost', 'desc')
  const constraints = getPlannerConstraints(portfolioSettings)

  const customSymbolSet = useMemo(
    () => new Set(primaryComparison.filter((r) => r.inCustomBucket).map((r) => r.symbol)),
    [primaryComparison],
  )

  const watchPlanningSet = useMemo(
    () =>
      new Set(
        watchlist
          .filter((row) => row.include_in_planning)
          .map((row) => row.symbol),
      ),
    [watchlist],
  )

  const enrichedBuys = useMemo(
    () =>
      buyPlan.suggestions.map((s) => {
        let bucket = 'Top N'
        if (customSymbolSet.has(s.symbol)) bucket = 'Custom'
        else if (watchPlanningSet.has(s.symbol)) bucket = 'Watchlist'
        return { ...s, bucket }
      }),
    [buyPlan.suggestions, customSymbolSet, watchPlanningSet],
  )

  const accessors: Record<BuySortKey, (s: ShareBuySuggestion & { bucket: string }) => string | number> = {
    symbol: (s) => s.symbol,
    shares: (s) => s.shares,
    price: (s) => s.pricePerShare,
    cost: (s) => s.totalCost,
    driftAfter: (s) => s.driftAfter,
    bucket: (s) => s.bucket,
  }

  const sortedBuys = useMemo(
    () => buySort.sort(enrichedBuys, accessors),
    [enrichedBuys, buySort.sort],
  )

  const th = (label: string, key: BuySortKey, align: 'left' | 'right' = 'left') => (
    <TableCell
      align={align}
      onClick={() => buySort.toggle(key)}
      sx={{ cursor: 'pointer' }}
    >
      {label}
      {buySort.sortKey === key ? (buySort.sortDir === 'asc' ? ' ↑' : ' ↓') : ''}
    </TableCell>
  )

  if (loading) return <Typography color="text.secondary">Loading…</Typography>

  const selectedBroker = brokers.find((b) => b.id === brokerId)
  const selectedOwner = portfolioOwners.find((o) => o.id === ownerId)

  return (
    <Stack spacing={3}>
      <Box>
        <Typography variant="h5">Investment planner</Typography>
        <Typography variant="body2" color="text.secondary">
          Allocate toward underweight {indexLabel(portfolioSettings.primaryIndex)} stocks.{' '}
          <Link component={RouterLink} to="/settings">
            Adjust rules in Settings
          </Link>
          .
        </Typography>
      </Box>

      <Card>
        <CardContent>
          <Typography variant="subtitle2" sx={{ mb: 1.5 }}>
            Execution context
          </Typography>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <FormControl fullWidth size="small">
              <InputLabel>Broker</InputLabel>
              <Select
                label="Broker"
                value={brokerId}
                onChange={(e) => setBrokerId(e.target.value)}
              >
                <MenuItem value="">Select broker…</MenuItem>
                {brokers.filter((b) => b.is_active).map((b) => (
                  <MenuItem key={b.id} value={b.id}>
                    {b.name}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
            <FormControl fullWidth size="small">
              <InputLabel>Portfolio owner</InputLabel>
              <Select
                label="Portfolio owner"
                value={ownerId}
                onChange={(e) => setOwnerId(e.target.value)}
              >
                <MenuItem value="">Select owner…</MenuItem>
                {portfolioOwners.filter((o) => o.is_active).map((o) => (
                  <MenuItem key={o.id} value={o.id}>
                    {o.name}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
          </Stack>
          <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
            Plan for {selectedOwner?.name ?? 'unassigned owner'} via{' '}
            {selectedBroker?.name ?? 'unassigned broker'}. Use these when logging the resulting
            trades.
          </Typography>
        </CardContent>
      </Card>

      {buyPlan.topNMetrics && (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
          {[
            [
              'Top N rule',
              `Top ${buyPlan.topNMetrics.topNCount} · ${buyPlan.topNMetrics.topNBudgetPct}%`,
            ],
            ['Index concentration', `${buyPlan.topNMetrics.indexTopNWeightPct.toFixed(1)}%`],
            ['Your portfolio', `${buyPlan.topNMetrics.portfolioTopNWeightPct.toFixed(1)}%`],
            ['This plan (top N)', `${buyPlan.topNMetrics.plannedTopNSpendPct.toFixed(1)}%`],
          ].map(([title, value]) => (
            <Card key={title} sx={{ flex: 1 }}>
              <CardContent>
                <Typography variant="overline" color="text.secondary">
                  {title}
                </Typography>
                <Typography variant="h6">{value}</Typography>
              </CardContent>
            </Card>
          ))}
        </Stack>
      )}

      <Card>
        <CardContent>
          <Stack spacing={2}>
            <TextField
              label="Budget (PKR)"
              type="number"
              value={investAmount}
              onChange={(e) => setInvestAmount(Number(e.target.value))}
              sx={{ maxWidth: 280 }}
            />
            <FormControlLabel
              control={
                <Checkbox
                  checked={includeCustomHoldings}
                  onChange={(e) => setIncludeCustomHoldings(e.target.checked)}
                />
              }
              label={`Include custom portfolio holdings (${100 - constraints.topNBudgetPct}% remainder)`}
            />
            <FormControlLabel
              control={
                <Checkbox
                  checked={includeWatchlist}
                  onChange={(e) => setIncludeWatchlist(e.target.checked)}
                />
              }
              label={`Include watchlist (${watchlist.filter((w) => w.include_in_planning).length} planning-enabled · Settings preferred weights)`}
            />
          </Stack>

          {buyPlan.suggestions.length === 0 ? (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
              {buyPlan.message ?? 'Sync indexes and add holdings to get suggestions.'}
            </Typography>
          ) : (
            <Box sx={{ mt: 2 }}>
              <Stack direction="row" spacing={3} sx={{ mb: 2 }}>
                <Box>
                  <Typography variant="caption" color="text.secondary">
                    Spend
                  </Typography>
                  <Typography color="success.main" fontWeight={600}>
                    {formatPkr(buyPlan.totalSpend)}
                  </Typography>
                </Box>
                <Box>
                  <Typography variant="caption" color="text.secondary">
                    Leftover
                  </Typography>
                  <Typography fontWeight={600}>{formatPkr(buyPlan.leftover)}</Typography>
                </Box>
                <Box>
                  <Typography variant="caption" color="text.secondary">
                    Orders
                  </Typography>
                  <Typography fontWeight={600}>{buyPlan.suggestions.length}</Typography>
                </Box>
              </Stack>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    {th('Buy', 'symbol')}
                    {th('Bucket', 'bucket')}
                    {th('Shares', 'shares', 'right')}
                    {th('Price', 'price', 'right')}
                    {th('Cost', 'cost', 'right')}
                    {th('Drift after', 'driftAfter', 'right')}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {sortedBuys.map((s) => (
                    <TableRow key={s.symbol} hover>
                      <TableCell>
                        <Typography fontWeight={600} component="span">
                          {s.symbol}
                        </Typography>{' '}
                        <Typography component="span" color="text.secondary" variant="body2">
                          {s.name}
                        </Typography>
                      </TableCell>
                      <TableCell>{s.bucket}</TableCell>
                      <TableCell align="right">{formatQty(s.shares)}</TableCell>
                      <TableCell align="right">{formatPrice(s.pricePerShare)}</TableCell>
                      <TableCell align="right">{formatPkr(s.totalCost)}</TableCell>
                      <TableCell align="right">{formatPct(s.driftAfter)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>

              <Box sx={{ mt: 2 }}>
                <Button
                  variant="outlined"
                  disabled={aiLoading}
                  onClick={() => {
                    setAiLoading(true)
                    setAiError(null)
                    void plannerExplain(buyPlan)
                      .then((res) => setAiExplanation(res.explanation))
                      .catch((e) =>
                        setAiError(e instanceof Error ? e.message : 'AI explain failed'),
                      )
                      .finally(() => setAiLoading(false))
                  }}
                >
                  {aiLoading ? 'Explaining…' : 'Explain plan with AI'}
                </Button>
                {aiError && (
                  <Alert severity="error" sx={{ mt: 1 }}>
                    {aiError}
                  </Alert>
                )}
                {aiExplanation && (
                  <Typography
                    variant="body2"
                    sx={{ mt: 1.5, whiteSpace: 'pre-wrap', lineHeight: 1.6 }}
                  >
                    {aiExplanation}
                  </Typography>
                )}
              </Box>
            </Box>
          )}
        </CardContent>
      </Card>
    </Stack>
  )
}
