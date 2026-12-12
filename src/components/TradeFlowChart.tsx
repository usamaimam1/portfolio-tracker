import { useMemo } from 'react'
import { Box, Stack, Typography } from '@mui/material'
import { formatPkr, formatQty } from '../lib/portfolio'
import { buildTradeFlow, monthLabel } from '../lib/trade-flow'
import type { Transaction } from '../types'

const BUY = '#16a34a'
const SELL = '#dc2626'
const GRID = '#e2e8f0'
const MUTED = '#64748b'

export function TradeFlowChart({
  symbol,
  transactions,
  title = 'Buy / sell activity',
  subtitle = 'Shares traded each month, from your transactions.',
}: {
  symbol: string
  transactions: Transaction[]
  title?: string
  subtitle?: string
}) {
  const { points, summary } = useMemo(() => buildTradeFlow(transactions), [transactions])

  if (!points.length) {
    return (
      <Box>
        <Typography variant="subtitle1" fontWeight={700}>
          {title}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          No transactions for {symbol} yet.
        </Typography>
      </Box>
    )
  }

  const width = 720
  const height = 210
  const pad = { top: 16, right: 16, bottom: 30, left: 56 }
  const plotWidth = width - pad.left - pad.right
  const plotHeight = height - pad.top - pad.bottom
  const baseline = pad.top + plotHeight / 2
  const maxQty = Math.max(...points.map((point) => Math.max(point.bought, point.sold)), 1)
  const slot = plotWidth / points.length
  const barWidth = Math.max(6, Math.min(22, slot * 0.55))
  const labelEvery = Math.max(1, Math.ceil(points.length / 8))

  const yFor = (quantity: number) => (quantity / maxQty) * (plotHeight / 2 - 6)

  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="baseline" flexWrap="wrap">
        <Box>
          <Typography variant="subtitle1" fontWeight={700}>
            {title}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {subtitle}
          </Typography>
        </Box>
        <Stack direction="row" spacing={2} sx={{ mt: 0.5 }}>
          <Typography variant="caption" color="text.secondary">
            Bought <strong>{formatQty(summary.boughtQty)}</strong>
          </Typography>
          <Typography variant="caption" color="text.secondary">
            Sold <strong>{formatQty(summary.soldQty)}</strong>
          </Typography>
          <Typography variant="caption" color="text.secondary">
            Net <strong>{formatQty(summary.netQty)}</strong>
          </Typography>
        </Stack>
      </Stack>

      <Box
        component="svg"
        viewBox={`0 0 ${width} ${height}`}
        sx={{ width: '100%', height: 'auto', display: 'block', mt: 1 }}
        role="img"
        aria-label={`${symbol} monthly bought and sold quantities`}
      >
        <line x1={pad.left} x2={width - pad.right} y1={baseline} y2={baseline} stroke={GRID} />

        {[maxQty, maxQty / 2].map((value, index) => (
          <g key={`top-${index}`}>
            <line
              x1={pad.left}
              x2={width - pad.right}
              y1={baseline - yFor(value)}
              y2={baseline - yFor(value)}
              stroke={GRID}
              strokeDasharray="3 3"
            />
            <text x={pad.left - 8} y={baseline - yFor(value) + 4} textAnchor="end" fontSize={10} fill={MUTED}>
              {formatQty(value)}
            </text>
          </g>
        ))}
        <text x={pad.left - 8} y={baseline + 4} textAnchor="end" fontSize={10} fill={MUTED}>
          0
        </text>

        {points.map((point, index) => {
          const centre = pad.left + slot * index + slot / 2
          const boughtHeight = yFor(point.bought)
          const soldHeight = yFor(point.sold)
          return (
            <g key={point.month}>
              {point.bought > 0 && (
                <rect
                  x={centre - barWidth / 2}
                  y={baseline - boughtHeight}
                  width={barWidth}
                  height={boughtHeight}
                  fill={BUY}
                  rx={2}
                >
                  <title>
                    {monthLabel(point.month)}: bought {formatQty(point.bought)} shares
                  </title>
                </rect>
              )}
              {point.sold > 0 && (
                <rect
                  x={centre - barWidth / 2}
                  y={baseline}
                  width={barWidth}
                  height={soldHeight}
                  fill={SELL}
                  rx={2}
                >
                  <title>
                    {monthLabel(point.month)}: sold {formatQty(point.sold)} shares
                  </title>
                </rect>
              )}
              {index % labelEvery === 0 && (
                <text
                  x={centre}
                  y={height - 10}
                  textAnchor="middle"
                  fontSize={10}
                  fill={MUTED}
                >
                  {monthLabel(point.month)}
                </text>
              )}
            </g>
          )
        })}
      </Box>

      <Stack direction="row" spacing={3} flexWrap="wrap" useFlexGap>
        <Typography variant="caption" color="text.secondary">
          Invested {formatPkr(summary.invested)}
        </Typography>
        <Typography variant="caption" color="text.secondary">
          Proceeds {formatPkr(summary.proceeds)}
        </Typography>
        {summary.avgBuyPrice !== null && (
          <Typography variant="caption" color="text.secondary">
            Average buy {formatPkr(summary.avgBuyPrice)}
          </Typography>
        )}
        <Typography variant="caption" color="text.secondary">
          {summary.months} month{summary.months === 1 ? '' : 's'} of trading
        </Typography>
      </Stack>
    </Box>
  )
}
