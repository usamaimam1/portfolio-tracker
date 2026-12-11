import { useEffect, useMemo, useState } from 'react'
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline'
import {
  Alert,
  Box,
  Button,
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
  TextField,
  Typography,
} from '@mui/material'
import { usePortfolioContext } from '../context/PortfolioContext'
import { formatPkr, formatQty, normalizeSymbol } from '../lib/portfolio'
import type { Holding } from '../types'

export function HoldingDividendsPanel({ holding }: { holding: Holding }) {
  const {
    dividends,
    brokers,
    portfolioOwners,
    addDividend,
    deleteDividend,
  } = usePortfolioContext()

  const [amount, setAmount] = useState('')
  const [paymentDate, setPaymentDate] = useState(new Date().toISOString().slice(0, 10))
  const [dps, setDps] = useState('')
  const [shares, setShares] = useState(String(holding.quantity))
  const [brokerId, setBrokerId] = useState('')
  const [ownerId, setOwnerId] = useState('')
  const [notes, setNotes] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)

  useEffect(() => {
    setShares(String(holding.quantity))
    setMsg(null)
    setError(null)
  }, [holding.quantity, holding.symbol])

  const symbolDividends = useMemo(
    () =>
      dividends.filter(
        (row) => normalizeSymbol(row.symbol) === normalizeSymbol(holding.symbol),
      ),
    [dividends, holding.symbol],
  )

  const totalDividends = symbolDividends.reduce((sum, row) => sum + Number(row.amount), 0)

  const saveDividend = async () => {
    const parsedAmount = Number(amount)
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setError('Enter a valid dividend amount.')
      return
    }
    setSaving(true)
    setError(null)
    setMsg(null)
    const { error: saveError } = await addDividend({
      symbol: holding.symbol,
      payment_date: paymentDate,
      amount: parsedAmount,
      dividend_per_share: dps ? Number(dps) : null,
      shares_eligible: shares ? Number(shares) : null,
      broker_id: brokerId || null,
      portfolio_owner_id: ownerId || null,
      notes: notes || null,
      event_id: null,
      security_name: null,
      financial_year: null,
      gross_amount: null,
      status: null,
    })
    setSaving(false)
    if (saveError) {
      setError(saveError)
      return
    }
    setMsg('Dividend recorded.')
    setAmount('')
    setDps('')
    setNotes('')
  }

  return (
    <Box>
      <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
        Dividends
      </Typography>
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1.5 }}>
        Lifetime cash dividends for {holding.symbol}: {formatPkr(totalDividends)}
      </Typography>

      {error && (
        <Alert severity="error" sx={{ mb: 1 }} onClose={() => setError(null)}>
          {error}
        </Alert>
      )}
      {msg && (
        <Alert severity="success" sx={{ mb: 1 }} onClose={() => setMsg(null)}>
          {msg}
        </Alert>
      )}

      <Stack spacing={1.25} sx={{ mb: 2 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
          <TextField
            size="small"
            label="Amount (PKR)"
            type="number"
            fullWidth
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <TextField
            size="small"
            label="Payment date"
            type="date"
            fullWidth
            InputLabelProps={{ shrink: true }}
            value={paymentDate}
            onChange={(e) => setPaymentDate(e.target.value)}
          />
        </Stack>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
          <TextField
            size="small"
            label="DPS (optional)"
            type="number"
            fullWidth
            value={dps}
            onChange={(e) => setDps(e.target.value)}
          />
          <TextField
            size="small"
            label="Shares eligible"
            type="number"
            fullWidth
            value={shares}
            onChange={(e) => setShares(e.target.value)}
          />
        </Stack>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
          <FormControl size="small" fullWidth>
            <InputLabel>Broker</InputLabel>
            <Select
              label="Broker"
              value={brokerId}
              onChange={(e) => setBrokerId(e.target.value)}
            >
              <MenuItem value="">Optional</MenuItem>
              {brokers.filter((b) => b.is_active).map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.name}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
          <FormControl size="small" fullWidth>
            <InputLabel>Owner</InputLabel>
            <Select
              label="Owner"
              value={ownerId}
              onChange={(e) => setOwnerId(e.target.value)}
            >
              <MenuItem value="">Optional</MenuItem>
              {portfolioOwners.filter((o) => o.is_active).map((o) => (
                <MenuItem key={o.id} value={o.id}>
                  {o.name}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
        </Stack>
        <TextField
          size="small"
          label="Notes"
          fullWidth
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
        <Box>
          <Button variant="contained" size="small" disabled={saving} onClick={saveDividend}>
            {saving ? 'Saving…' : 'Register dividend'}
          </Button>
        </Box>
      </Stack>

      {symbolDividends.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          No dividends recorded for this symbol yet.
        </Typography>
      ) : (
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Date</TableCell>
              <TableCell align="right">Net</TableCell>
              <TableCell align="right">Gross</TableCell>
              <TableCell align="right">Shares</TableCell>
              <TableCell width={40} />
            </TableRow>
          </TableHead>
          <TableBody>
            {symbolDividends.map((row) => (
              <TableRow key={row.id}>
                <TableCell>{row.payment_date}</TableCell>
                <TableCell align="right">{formatPkr(Number(row.amount))}</TableCell>
                <TableCell align="right">
                  {row.gross_amount != null ? formatPkr(Number(row.gross_amount)) : '—'}
                </TableCell>
                <TableCell align="right">
                  {row.shares_eligible != null ? formatQty(Number(row.shares_eligible)) : '—'}
                </TableCell>
                <TableCell>
                  <IconButton
                    size="small"
                    color="error"
                    onClick={() => {
                      if (confirm('Delete this dividend record?')) deleteDividend(row.id)
                    }}
                  >
                    <DeleteOutlineIcon fontSize="small" />
                  </IconButton>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Box>
  )
}
