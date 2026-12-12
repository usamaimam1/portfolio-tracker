import { useEffect, useMemo, useState } from 'react'
import {
  Alert,
  Box,
  CircularProgress,
  FormControl,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import { supabase } from '../lib/supabase'
import { formatPkr, normalizeSymbol } from '../lib/portfolio'
import type { Transaction } from '../types'

interface PricePoint {
  price_date: string
  close_price: number
}

type RangePreset = '7' | '30' | '90' | '180' | '365' | 'custom'

function isoDate(date: Date) {
  return date.toISOString().slice(0, 10)
}

function daysAgo(days: number) {
  const date = new Date()
  date.setDate(date.getDate() - (days - 1))
  return isoDate(date)
}

function formatShortDate(value: string) {
  return new Intl.DateTimeFormat('en-PK', {
    day: '2-digit',
    month: 'short',
  }).format(new Date(`${value}T00:00:00`))
}

export function HoldingClosingPriceChart({
  symbol,
  transactions = [],
  title = 'Closing price & purchase points',
  subtitle = 'Compare your buy prices against daily PSX closing prices.',
}: {
  symbol: string
  transactions?: Transaction[]
  title?: string
  subtitle?: string
}) {
  const today = isoDate(new Date())
  const [preset, setPreset] = useState<RangePreset>('30')
  const [fromDate, setFromDate] = useState(daysAgo(30))
  const [toDate, setToDate] = useState(today)
  const [prices, setPrices] = useState<PricePoint[]>([])
  const [fellBack, setFellBack] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    /* eslint-disable react-hooks/set-state-in-effect -- reset while re-fetching on range change */
    setLoading(true)
    setError(null)
    /* eslint-enable react-hooks/set-state-in-effect */

    const toPoints = (rows: { price_date: string; close_price: number | string }[]) =>
      rows.map((row) => ({
        price_date: row.price_date,
        close_price: Number(row.close_price),
      }))

    supabase
      .from('stock_price_history')
      .select('price_date, close_price')
      .eq('symbol', normalizeSymbol(symbol))
      .gte('price_date', fromDate)
      .lte('price_date', toDate)
      .order('price_date')
      .then(async ({ data, error: queryError }) => {
        if (!active) return
        if (queryError) {
          setError(queryError.message)
          setPrices([])
          setLoading(false)
          return
        }

        let rows = data ?? []
        let usedFallback = false
        // History is recorded during market syncs, so a short range can be empty
        // even when the symbol has months of closes. Show them rather than a
        // "not enough data" message.
        if (rows.length < 2 && preset !== 'custom') {
          const wide = await supabase
            .from('stock_price_history')
            .select('price_date, close_price')
            .eq('symbol', normalizeSymbol(symbol))
            .order('price_date')
          if (!active) return
          if (!wide.error && (wide.data?.length ?? 0) >= 2) {
            rows = wide.data ?? []
            usedFallback = true
          }
        }

        setFellBack(usedFallback)
        setPrices(toPoints(rows))
        setLoading(false)
      })

    return () => {
      active = false
    }
  }, [symbol, fromDate, toDate, preset])

  // When the selected range had no closes we plot everything recorded, so the
  // axis has to follow the data or the points collapse against one edge.
  const plotFrom = fellBack && prices.length ? prices[0].price_date : fromDate
  const plotTo = fellBack && prices.length ? prices[prices.length - 1].price_date : toDate

  const buys = useMemo(() => {
    const grouped = new Map<string, { quantity: number; value: number }>()
    for (const tx of transactions) {
      if (tx.type !== 'buy' || tx.trade_date < plotFrom || tx.trade_date > plotTo) continue
      const current = grouped.get(tx.trade_date) ?? { quantity: 0, value: 0 }
      current.quantity += Number(tx.quantity)
      current.value += Number(tx.quantity) * Number(tx.price_per_share)
      grouped.set(tx.trade_date, current)
    }
    return [...grouped.entries()]
      .map(([date, row]) => ({
        date,
        quantity: row.quantity,
        price: row.value / row.quantity,
      }))
      .sort((a, b) => a.date.localeCompare(b.date))
  }, [transactions, plotFrom, plotTo])

  const applyPreset = (value: RangePreset) => {
    setPreset(value)
    if (value !== 'custom') {
      setFromDate(daysAgo(Number(value)))
      setToDate(today)
    }
  }

  const width = 560
  const height = 250
  const pad = { top: 28, right: 18, bottom: 32, left: 58 }
  const innerW = width - pad.left - pad.right
  const innerH = height - pad.top - pad.bottom
  const fromTime = new Date(`${plotFrom}T00:00:00`).getTime()
  const toTime = new Date(`${plotTo}T00:00:00`).getTime()
  const span = Math.max(toTime - fromTime, 1)
  const values = [...prices.map((row) => row.close_price), ...buys.map((row) => row.price)]
  const rawMin = values.length ? Math.min(...values) : 0
  const rawMax = values.length ? Math.max(...values) : 1
  const margin = Math.max((rawMax - rawMin) * 0.12, rawMax * 0.02, 1)
  const minY = Math.max(rawMin - margin, 0)
  const maxY = rawMax + margin
  const ySpan = Math.max(maxY - minY, 1)
  const xAt = (date: string) =>
    pad.left + ((new Date(`${date}T00:00:00`).getTime() - fromTime) / span) * innerW
  const yAt = (price: number) => pad.top + innerH - ((price - minY) / ySpan) * innerH
  const pricePath = prices
    .map(
      (row, index) =>
        `${index === 0 ? 'M' : 'L'} ${xAt(row.price_date)} ${yAt(row.close_price)}`,
    )
    .join(' ')
  const averageBuy =
    buys.reduce((sum, buy) => sum + buy.price * buy.quantity, 0) /
    Math.max(buys.reduce((sum, buy) => sum + buy.quantity, 0), 1)

  const labelDates =
    prices.length <= 4
      ? prices.map((row) => row.price_date)
      : [
          prices[0]?.price_date,
          prices[Math.floor((prices.length - 1) / 2)]?.price_date,
          prices[prices.length - 1]?.price_date,
        ].filter((date): date is string => Boolean(date))

  return (
    <Box>
      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        justifyContent="space-between"
        alignItems={{ xs: 'stretch', sm: 'center' }}
        spacing={1}
        sx={{ mb: 1.5 }}
      >
        <Box>
          <Typography variant="subtitle2">{title}</Typography>
          <Typography variant="caption" color="text.secondary">
            {subtitle}
          </Typography>
        </Box>
        <FormControl size="small" sx={{ minWidth: 130 }}>
          <InputLabel>Date range</InputLabel>
          <Select
            label="Date range"
            value={preset}
            onChange={(event) => applyPreset(event.target.value as RangePreset)}
          >
            <MenuItem value="7">Last 7 days</MenuItem>
            <MenuItem value="30">Last 30 days</MenuItem>
            <MenuItem value="90">Last 90 days</MenuItem>
            <MenuItem value="180">Last 6 months</MenuItem>
            <MenuItem value="365">Last year</MenuItem>
            <MenuItem value="custom">Custom</MenuItem>
          </Select>
        </FormControl>
      </Stack>

      {preset === 'custom' && (
        <Stack direction="row" spacing={1} sx={{ mb: 1.5 }}>
          <TextField
            size="small"
            type="date"
            label="From"
            value={fromDate}
            inputProps={{ max: toDate }}
            InputLabelProps={{ shrink: true }}
            onChange={(event) => setFromDate(event.target.value)}
            fullWidth
          />
          <TextField
            size="small"
            type="date"
            label="To"
            value={toDate}
            inputProps={{ min: fromDate, max: today }}
            InputLabelProps={{ shrink: true }}
            onChange={(event) => setToDate(event.target.value)}
            fullWidth
          />
        </Stack>
      )}

      {loading ? (
        <Stack alignItems="center" sx={{ py: 6 }}>
          <CircularProgress size={24} />
        </Stack>
      ) : error ? (
        <Alert severity="warning">
          Price history is unavailable. Apply migration 013 and run a market sync.
        </Alert>
      ) : prices.length < 2 ? (
        <Alert severity="info">
          No closing prices have been recorded for this symbol yet. Daily points are captured during
          market syncs.
        </Alert>
      ) : (
        <>
          {fellBack && (
            <Alert severity="info" sx={{ mb: 1 }}>
              No closes in the selected range — showing all recorded history ({prices[0].price_date}{' '}
              to {prices[prices.length - 1].price_date}).
            </Alert>
          )}
          <Box
            component="svg"
            viewBox={`0 0 ${width} ${height}`}
            sx={{ width: '100%', height: 'auto', display: 'block' }}
            role="img"
            aria-label={`${symbol} closing prices with purchase points`}
          >
            {[0, 0.5, 1].map((fraction) => {
              const value = minY + ySpan * fraction
              const y = yAt(value)
              return (
                <g key={fraction}>
                  <line
                    x1={pad.left}
                    x2={width - pad.right}
                    y1={y}
                    y2={y}
                    stroke="#e2e8f0"
                    strokeWidth={1}
                  />
                  <text
                    x={pad.left - 8}
                    y={y + 4}
                    textAnchor="end"
                    fontSize={10}
                    fill="#64748b"
                  >
                    {value.toFixed(2)}
                  </text>
                </g>
              )
            })}

            <path
              d={pricePath}
              fill="none"
              stroke="#2563eb"
              strokeWidth={2.5}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            {prices.map((row) => (
              <circle
                key={row.price_date}
                cx={xAt(row.price_date)}
                cy={yAt(row.close_price)}
                r={2.5}
                fill="#2563eb"
              >
                <title>
                  {row.price_date}: close {formatPkr(row.close_price)}
                </title>
              </circle>
            ))}

            {buys.map((buy) => {
              const x = xAt(buy.date)
              const y = yAt(buy.price)
              return (
                <g key={buy.date}>
                  <line x1={x} x2={x} y1={y + 7} y2={height - pad.bottom} stroke="#d97706" strokeDasharray="3 3" />
                  <path d={`M ${x} ${y - 8} L ${x - 7} ${y + 6} L ${x + 7} ${y + 6} Z`} fill="#d97706">
                    <title>
                      Bought {buy.quantity.toLocaleString()} shares on {buy.date} at{' '}
                      {formatPkr(buy.price)}
                    </title>
                  </path>
                  <text x={x} y={Math.max(y - 13, 11)} textAnchor="middle" fontSize={9} fontWeight={700} fill="#92400e">
                    Buy {buy.quantity.toLocaleString()}
                  </text>
                </g>
              )
            })}

            {labelDates.map((date) => (
              <text
                key={date}
                x={xAt(date)}
                y={height - 8}
                textAnchor="middle"
                fontSize={10}
                fill="#64748b"
              >
                {formatShortDate(date)}
              </text>
            ))}
          </Box>

          <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
            <Typography variant="caption" color="text.secondary">
              <Box component="span" sx={{ color: '#2563eb', fontWeight: 700 }}>━━</Box> Closing price
            </Typography>
            <Typography variant="caption" color="text.secondary">
              <Box component="span" sx={{ color: '#d97706', fontWeight: 700 }}>▲</Box> Purchase
            </Typography>
            {buys.length > 0 && (
              <Typography variant="caption" color="text.secondary">
                Avg buy in range: {formatPkr(averageBuy)}
              </Typography>
            )}
            <Typography variant="caption" color="text.secondary">
              Range: {formatPkr(rawMin)} – {formatPkr(rawMax)}
            </Typography>
          </Stack>
        </>
      )}
    </Box>
  )
}
