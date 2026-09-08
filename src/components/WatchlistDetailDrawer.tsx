import { useEffect, useMemo, useState } from 'react'
import {
  Alert,
  Box,
  Divider,
  Drawer,
  IconButton,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material'
import CloseIcon from '@mui/icons-material/Close'
import TrendingDownIcon from '@mui/icons-material/TrendingDown'
import TrendingFlatIcon from '@mui/icons-material/TrendingFlat'
import TrendingUpIcon from '@mui/icons-material/TrendingUp'
import { EntityLabel, HoldingIcon } from './EntityIcon'
import { HoldingClosingPriceChart } from './HoldingClosingPriceChart'
import { supabase } from '../lib/supabase'
import { formatPct, formatPrice, normalizeSymbol } from '../lib/portfolio'
import type { StockPrice, WatchlistItem } from '../types'

interface Props {
  item: WatchlistItem | null
  price: StockPrice | null
  open: boolean
  onClose: () => void
  onSaveNotes: (symbol: string, notes: string | null) => Promise<void>
  onTogglePlanning: (symbol: string, include: boolean) => Promise<void>
}

interface HistoryRow {
  price_date: string
  close_price: number
}

function dayMove(price: StockPrice | null) {
  if (!price) return null
  const last = Number(price.price)
  const prev = price.prev_close != null ? Number(price.prev_close) : null
  if (!Number.isFinite(last) || prev == null || prev === 0) return null
  const abs = last - prev
  const pct = (abs / prev) * 100
  return { last, prev, abs, pct }
}

export function WatchlistDetailDrawer({
  item,
  price,
  open,
  onClose,
  onSaveNotes,
  onTogglePlanning,
}: Props) {
  const [notes, setNotes] = useState('')
  const [history, setHistory] = useState<HistoryRow[]>([])
  const [historyError, setHistoryError] = useState<string | null>(null)
  const move = useMemo(() => dayMove(price), [price])

  useEffect(() => {
    setNotes(item?.notes ?? '')
  }, [item?.symbol, item?.notes])

  useEffect(() => {
    if (!item || !open) return
    let active = true
    setHistoryError(null)
    supabase
      .from('stock_price_history')
      .select('price_date, close_price')
      .eq('symbol', normalizeSymbol(item.symbol))
      .order('price_date', { ascending: false })
      .limit(45)
      .then(({ data, error }) => {
        if (!active) return
        if (error) {
          setHistoryError(error.message)
          setHistory([])
          return
        }
        setHistory(
          (data ?? []).map((row) => ({
            price_date: row.price_date,
            close_price: Number(row.close_price),
          })),
        )
      })
    return () => {
      active = false
    }
  }, [item, open, price?.updated_at])

  const trendColor =
    move == null ? 'text.secondary' : move.pct >= 0 ? 'success.main' : 'error.main'
  const TrendIcon =
    move == null ? TrendingFlatIcon : move.pct >= 0 ? TrendingUpIcon : TrendingDownIcon

  return (
    <Drawer
      anchor="right"
      open={open}
      onClose={onClose}
      PaperProps={{ sx: { width: { xs: '100%', sm: 520, md: 640 } } }}
    >
      <Box sx={{ p: 2.5, display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between' }}>
        <EntityLabel
          icon={<HoldingIcon symbol={item?.symbol ?? '?'} size="medium" />}
          primary={item?.symbol ?? 'Watchlist'}
          primaryVariant="h6"
          secondary={price?.name ?? undefined}
        />
        <IconButton onClick={onClose} size="small">
          <CloseIcon />
        </IconButton>
      </Box>

      <Divider />

      <Stack spacing={2.5} sx={{ p: 2.5 }}>
        <Stack
          direction="row"
          spacing={2}
          alignItems="center"
          sx={{
            p: 1.5,
            borderRadius: 2,
            border: '1px solid',
            borderColor: 'divider',
          }}
        >
          <Box sx={{ flex: 1 }}>
            <Typography variant="caption" color="text.secondary">
              Current price
            </Typography>
            <Typography variant="h5" fontWeight={700}>
              {move ? formatPrice(move.last) : price ? formatPrice(Number(price.price)) : '—'}
            </Typography>
          </Box>
          <Stack alignItems="flex-end" spacing={0.25} sx={{ color: trendColor }}>
            <Stack direction="row" spacing={0.5} alignItems="center">
              <TrendIcon fontSize="small" />
              <Typography fontWeight={700}>
                {move ? formatPct(move.pct) : '—'}
              </Typography>
            </Stack>
            <Typography variant="caption">
              {move
                ? `${move.abs >= 0 ? '+' : ''}${formatPrice(move.abs)} vs prev close`
                : 'No previous close'}
            </Typography>
          </Stack>
        </Stack>

        {item && (
          <HoldingClosingPriceChart
            symbol={item.symbol}
            transactions={[]}
            title="Historical closing prices"
            subtitle="Daily PSX closes recorded from market syncs."
          />
        )}

        <Box>
          <Typography variant="subtitle2" sx={{ mb: 1 }}>
            Recent closes
          </Typography>
          {historyError ? (
            <Alert severity="warning">{historyError}</Alert>
          ) : history.length === 0 ? (
            <Typography variant="body2" color="text.secondary">
              No price history yet. Run a market sync to start recording daily closes.
            </Typography>
          ) : (
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Date</TableCell>
                  <TableCell align="right">Close</TableCell>
                  <TableCell align="right">Change</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {history.map((row, index) => {
                  const older = history[index + 1]
                  const change =
                    older && older.close_price !== 0
                      ? ((row.close_price - older.close_price) / older.close_price) * 100
                      : null
                  return (
                    <TableRow key={row.price_date}>
                      <TableCell>{row.price_date}</TableCell>
                      <TableCell align="right">{formatPrice(row.close_price)}</TableCell>
                      <TableCell
                        align="right"
                        sx={{
                          color:
                            change == null
                              ? 'text.secondary'
                              : change >= 0
                                ? 'success.main'
                                : 'error.main',
                          fontWeight: 600,
                        }}
                      >
                        {change == null ? '—' : formatPct(change)}
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          )}
        </Box>

        {item && (
          <>
            <TextField
              label="Notes"
              size="small"
              fullWidth
              multiline
              minRows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              onBlur={() => {
                const next = notes.trim() || null
                if (next === (item.notes ?? null)) return
                void onSaveNotes(item.symbol, next)
              }}
              placeholder="Thesis, catalyst, risk notes…"
            />
            <Stack direction="row" spacing={1} alignItems="center">
              <Switch
                checked={item.include_in_planning}
                onChange={(e) => void onTogglePlanning(item.symbol, e.target.checked)}
              />
              <Typography variant="body2">Include in planner when watchlist is enabled</Typography>
            </Stack>
          </>
        )}
      </Stack>
    </Drawer>
  )
}
