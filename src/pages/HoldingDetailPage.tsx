import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Stack,
  Typography,
} from '@mui/material'
import ArrowBackOutlinedIcon from '@mui/icons-material/ArrowBackOutlined'
import EditOutlinedIcon from '@mui/icons-material/EditOutlined'
import { HoldingIcon } from '../components/EntityIcon'
import { HoldingClosingPriceChart } from '../components/HoldingClosingPriceChart'
import { HoldingDetailDrawer } from '../components/HoldingDetailDrawer'
import { HoldingDividendsPanel } from '../components/HoldingDividendsPanel'
import { HoldingResearchPanel } from '../components/HoldingResearchPanel'
import { ShariahBadge } from '../components/ShariahBadge'
import { TradeFlowChart } from '../components/TradeFlowChart'
import { usePortfolioContext } from '../context/PortfolioContext'
import { formatPct, formatPkr, formatPrice, formatQty, normalizeSymbol } from '../lib/portfolio'
import { fetchHoldingResearch, type HoldingResearch } from '../lib/research-api'
import { supabase } from '../lib/supabase'

function Stat({
  label,
  value,
  tone = 'default',
}: {
  label: string
  value: string
  tone?: 'default' | 'success' | 'error'
}) {
  return (
    <Box
      sx={{
        flex: 1,
        minWidth: 132,
        border: '1px solid',
        borderColor: 'divider',
        borderRadius: 2,
        px: 1.5,
        py: 1.25,
      }}
    >
      <Typography variant="caption" color="text.secondary" display="block">
        {label}
      </Typography>
      <Typography
        variant="subtitle1"
        fontWeight={700}
        color={
          tone === 'success' ? 'success.main' : tone === 'error' ? 'error.main' : 'text.primary'
        }
      >
        {value}
      </Typography>
    </Box>
  )
}

export function HoldingDetailPage() {
  const { symbol: routeSymbol } = useParams()
  const navigate = useNavigate()
  const { holdings, transactions, holdingSectors } = usePortfolioContext()

  const symbol = normalizeSymbol(routeSymbol ?? '')
  const holding = holdings.find((row) => row.symbol === symbol)
  const sector = holdingSectors.find((row) => row.symbol === symbol)?.sector ?? null

  const [companyName, setCompanyName] = useState<string | null>(null)
  const [research, setResearch] = useState<HoldingResearch | null>(null)
  const [editing, setEditing] = useState(false)

  useEffect(() => {
    if (!symbol) return
    let active = true
    supabase
      .from('stock_prices')
      .select('name')
      .eq('symbol', symbol)
      .maybeSingle()
      .then(({ data }) => {
        if (active) setCompanyName((data?.name as string | undefined) ?? null)
      })
    return () => {
      active = false
    }
  }, [symbol])

  useEffect(() => {
    if (!symbol) return
    let active = true
    fetchHoldingResearch(symbol, null)
      .then((data) => {
        if (active) setResearch(data)
      })
      .catch(() => {
        if (active) setResearch(null)
      })
    return () => {
      active = false
    }
  }, [symbol])

  const symbolTransactions = useMemo(
    () => transactions.filter((tx) => normalizeSymbol(tx.symbol) === symbol),
    [transactions, symbol],
  )

  if (!holding) {
    return (
      <Box>
        <Button
          startIcon={<ArrowBackOutlinedIcon />}
          onClick={() => navigate('/portfolio')}
          sx={{ mb: 2 }}
        >
          Holdings
        </Button>
        <Card variant="outlined">
          <CardContent>
            <Typography variant="h6" fontWeight={600} gutterBottom>
              {symbol || 'Unknown symbol'} is not in your holdings
            </Typography>
            <Typography variant="body2" color="text.secondary">
              It may have been fully sold, or the symbol is misspelled.
            </Typography>
          </CardContent>
        </Card>
      </Box>
    )
  }

  const costBasis = holding.costBasis
  const pnlPct = costBasis > 0 ? (holding.unrealizedPnl / costBasis) * 100 : 0

  return (
    <Box>
      <Button
        startIcon={<ArrowBackOutlinedIcon />}
        onClick={() => navigate('/portfolio')}
        sx={{ mb: 1.5 }}
        size="small"
      >
        Holdings
      </Button>

      <Stack
        direction={{ xs: 'column', md: 'row' }}
        justifyContent="space-between"
        alignItems={{ xs: 'flex-start', md: 'center' }}
        spacing={2}
        mb={2}
      >
        <Stack direction="row" spacing={1.5} alignItems="center">
          <HoldingIcon symbol={holding.symbol} size="medium" />
          <Box>
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
              <Typography variant="h5" fontWeight={700}>
                {holding.symbol}
              </Typography>
              {sector && <Chip size="small" label={sector} variant="outlined" />}
              <ShariahBadge compliant={holding.shariahCompliant} />
            </Stack>
            <Typography variant="body2" color="text.secondary">
              {companyName ?? 'Company name unavailable'}
            </Typography>
          </Box>
        </Stack>

        <Stack direction="row" spacing={2} alignItems="center">
          <Box textAlign="right">
            <Typography variant="h5" fontWeight={700}>
              {holding.currentPrice === null ? '—' : formatPrice(holding.currentPrice)}
            </Typography>
            <Typography
              variant="caption"
              color={
                holding.dayChangePct === null
                  ? 'text.secondary'
                  : holding.dayChangePct >= 0
                    ? 'success.main'
                    : 'error.main'
              }
            >
              {holding.dayChangePct === null ? 'no quote' : `${formatPct(holding.dayChangePct)} today`}
            </Typography>
          </Box>
          <Button variant="outlined" startIcon={<EditOutlinedIcon />} onClick={() => setEditing(true)}>
            Edit
          </Button>
        </Stack>
      </Stack>

      <Stack direction="row" spacing={1.5} flexWrap="wrap" useFlexGap mb={2.5}>
        <Stat label="Quantity" value={formatQty(holding.quantity)} />
        <Stat label="Avg cost" value={formatPrice(holding.avgCost)} />
        <Stat label="Invested" value={formatPkr(holding.costBasis)} />
        <Stat label="Market value" value={formatPkr(holding.marketValue)} />
        <Stat
          label="Unrealised P&L"
          value={`${formatPkr(holding.unrealizedPnl)} (${formatPct(pnlPct)})`}
          tone={holding.unrealizedPnl >= 0 ? 'success' : 'error'}
        />
        <Stat label="Portfolio weight" value={`${holding.portfolioWeight.toFixed(2)}%`} />
      </Stack>

      <Stack spacing={2}>
        <Card variant="outlined">
          <CardContent>
            <HoldingClosingPriceChart symbol={holding.symbol} transactions={symbolTransactions} />
          </CardContent>
        </Card>

        <Card variant="outlined">
          <CardContent>
            <TradeFlowChart symbol={holding.symbol} transactions={symbolTransactions} />
          </CardContent>
        </Card>

        {research && <HoldingResearchPanel research={{ ...research, price: holding.currentPrice }} />}

        <Card variant="outlined">
          <CardContent>
            <HoldingDividendsPanel holding={holding} />
          </CardContent>
        </Card>
      </Stack>

      <HoldingDetailDrawer
        holding={holding}
        open={editing}
        onClose={() => setEditing(false)}
      />
    </Box>
  )
}
