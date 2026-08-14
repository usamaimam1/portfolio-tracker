import { useMemo } from 'react'
import { Box, Stack, Typography } from '@mui/material'
import { formatPkr, userTransactionFees } from '../lib/portfolio'
import type { Transaction } from '../types'

interface Point {
  date: string
  costBasis: number
  quantity: number
  marketValue: number
}

function buildTrajectory(transactions: Transaction[], currentPrice: number | null): Point[] {
  const sorted = [...transactions].sort((a, b) => {
    const byDate = a.trade_date.localeCompare(b.trade_date)
    if (byDate !== 0) return byDate
    return a.created_at.localeCompare(b.created_at)
  })

  let quantity = 0
  let costBasis = 0
  const points: Point[] = []

  for (const tx of sorted) {
    if (tx.type === 'buy') {
      costBasis += Number(tx.quantity) * Number(tx.price_per_share) + userTransactionFees(tx)
      quantity += Number(tx.quantity)
    } else if (quantity > 0) {
      const sellQty = Math.min(Number(tx.quantity), quantity)
      const avg = costBasis / quantity
      costBasis = Math.max(costBasis - avg * sellQty, 0)
      quantity -= sellQty
    }
    points.push({
      date: tx.trade_date,
      costBasis,
      quantity,
      marketValue: quantity * (currentPrice ?? 0),
    })
  }

  return points
}

function formatShortDate(iso: string) {
  const [, month, day] = iso.split('-')
  return `${day}/${month}`
}

export function PurchaseTrajectoryChart({
  transactions,
  currentPrice,
}: {
  transactions: Transaction[]
  currentPrice: number | null
}) {
  const points = useMemo(
    () => buildTrajectory(transactions, currentPrice),
    [transactions, currentPrice],
  )

  if (points.length === 0) {
    return (
      <Typography variant="body2" color="text.secondary">
        Add buys and sells to see how invested capital and position size evolved.
      </Typography>
    )
  }

  const width = 560
  const height = 200
  const pad = { top: 16, right: 16, bottom: 28, left: 52 }
  const innerW = width - pad.left - pad.right
  const innerH = height - pad.top - pad.bottom

  const maxY = Math.max(
    ...points.flatMap((p) => [p.costBasis, p.marketValue]),
    1,
  )
  const xAt = (index: number) =>
    points.length === 1 ? pad.left + innerW / 2 : pad.left + (index / (points.length - 1)) * innerW
  const yAt = (value: number) => pad.top + innerH - (value / maxY) * innerH

  const costPath = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i)} ${yAt(p.costBasis)}`)
    .join(' ')
  const valuePath = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i)} ${yAt(p.marketValue)}`)
    .join(' ')

  const first = points[0]
  const last = points[points.length - 1]
  const labelIndexes =
    points.length <= 4
      ? points.map((_, i) => i)
      : [0, Math.floor((points.length - 1) / 2), points.length - 1]

  return (
    <Box>
      <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
        Purchase trajectory
      </Typography>
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
        Cost basis vs mark-to-market as trades settled · {formatShortDate(first.date)} →{' '}
        {formatShortDate(last.date)}
      </Typography>

      <Box
        component="svg"
        viewBox={`0 0 ${width} ${height}`}
        sx={{ width: '100%', height: 'auto', display: 'block' }}
        role="img"
        aria-label="Holding purchase trajectory chart"
      >
        {[0, 0.5, 1].map((fraction) => {
          const y = yAt(maxY * fraction)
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
              <text x={pad.left - 8} y={y + 4} textAnchor="end" fontSize={10} fill="#64748b">
                {formatPkr(maxY * fraction).replace('PKR ', '')}
              </text>
            </g>
          )
        })}

        <path d={costPath} fill="none" stroke="#0f766e" strokeWidth={2.5} strokeLinejoin="round" />
        {currentPrice != null && currentPrice > 0 && (
          <path
            d={valuePath}
            fill="none"
            stroke="#2563eb"
            strokeWidth={2}
            strokeDasharray="5 4"
            strokeLinejoin="round"
          />
        )}

        {points.map((p, i) => (
          <circle key={`${p.date}-${i}`} cx={xAt(i)} cy={yAt(p.costBasis)} r={3.5} fill="#0f766e" />
        ))}

        {labelIndexes.map((i) => (
          <text
            key={`label-${i}`}
            x={xAt(i)}
            y={height - 8}
            textAnchor="middle"
            fontSize={10}
            fill="#64748b"
          >
            {formatShortDate(points[i].date)}
          </text>
        ))}
      </Box>

      <Stack direction="row" spacing={2} sx={{ mt: 1 }} flexWrap="wrap" useFlexGap>
        <Stack direction="row" spacing={0.75} alignItems="center">
          <Box sx={{ width: 14, height: 3, bgcolor: '#0f766e', borderRadius: 1 }} />
          <Typography variant="caption" color="text.secondary">
            Cost basis ({formatPkr(last.costBasis)})
          </Typography>
        </Stack>
        {currentPrice != null && currentPrice > 0 && (
          <Stack direction="row" spacing={0.75} alignItems="center">
            <Box
              sx={{
                width: 14,
                height: 0,
                borderTop: '2px dashed #2563eb',
              }}
            />
            <Typography variant="caption" color="text.secondary">
              Mark-to-market ({formatPkr(last.marketValue)})
            </Typography>
          </Stack>
        )}
        <Typography variant="caption" color="text.secondary">
          Qty now {last.quantity.toLocaleString()}
        </Typography>
      </Stack>
    </Box>
  )
}
