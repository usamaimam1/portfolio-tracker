import { useMemo, useRef, useState } from 'react'
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  FormControl,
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
import { SymbolCombobox } from '../components/SymbolCombobox'
import { usePortfolioContext } from '../context/PortfolioContext'
import { useTableSort } from '../hooks/useTableSort'
import { parseBrokerCsv } from '../lib/csv-import'
import { formatPkr, formatQty, userTransactionFees } from '../lib/portfolio'
import type { Transaction, TransactionType } from '../types'

type TxSortKey = 'date' | 'symbol' | 'type' | 'quantity' | 'price' | 'total'

const txAccessors: Record<TxSortKey, (tx: Transaction) => string | number> = {
  date: (tx) => tx.trade_date,
  symbol: (tx) => tx.symbol,
  type: (tx) => tx.type,
  quantity: (tx) => tx.quantity,
  price: (tx) => tx.price_per_share,
  total: (tx) => tx.quantity * tx.price_per_share + userTransactionFees(tx),
}

export function TransactionsPage() {
  const {
    transactions,
    prices,
    brokers,
    portfolioOwners,
    loading,
    error,
    addTransaction,
    updateTransaction,
    deleteTransaction,
    importCsvTransactions,
  } = usePortfolioContext()

  const { sortKey, sortDir, toggle, sort } = useTableSort<TxSortKey>('date', 'desc')
  const [formError, setFormError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [assigningId, setAssigningId] = useState<string | null>(null)
  const [importMessage, setImportMessage] = useState<string | null>(null)
  const [importPreview, setImportPreview] = useState<ReturnType<typeof parseBrokerCsv> | null>(null)
  const [importType, setImportType] = useState<TransactionType>('buy')
  const [importBrokerId, setImportBrokerId] = useState('')
  const [importOwnerId, setImportOwnerId] = useState('')
  const [importTradeDate, setImportTradeDate] = useState(new Date().toISOString().slice(0, 10))
  const [filterBrokerId, setFilterBrokerId] = useState('all')
  const [filterOwnerId, setFilterOwnerId] = useState('all')
  const [pendingFile, setPendingFile] = useState<{ text: string; name: string } | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const [symbol, setSymbol] = useState('')
  const [type, setType] = useState<TransactionType>('buy')
  const [quantity, setQuantity] = useState('')
  const [price, setPrice] = useState('')
  const [fees, setFees] = useState('0')
  const [tradeDate, setTradeDate] = useState(new Date().toISOString().slice(0, 10))
  const [notes, setNotes] = useState('')
  const [brokerId, setBrokerId] = useState('')
  const [ownerId, setOwnerId] = useState('')

  const symbolOptions = useMemo(
    () =>
      [...prices]
        .map((p) => ({
          symbol: p.symbol,
          name: p.name ?? p.symbol,
          price: typeof p.price === 'string' ? parseFloat(p.price) : p.price,
          shariahCompliant: p.shariah_compliant ?? false,
        }))
        .sort((a, b) => a.symbol.localeCompare(b.symbol)),
    [prices],
  )

  const filteredTransactions = useMemo(() => {
    return transactions.filter((tx) => {
      if (filterBrokerId !== 'all' && (tx.broker_id ?? '') !== filterBrokerId) return false
      if (filterOwnerId !== 'all' && (tx.portfolio_owner_id ?? '') !== filterOwnerId) return false
      return true
    })
  }, [transactions, filterBrokerId, filterOwnerId])

  const sortedTransactions = useMemo(
    () => sort(filteredTransactions, txAccessors),
    [filteredTransactions, sort],
  )

  const handleSymbolChange = (next: string, option: (typeof symbolOptions)[number] | null) => {
    setSymbol(next)
    if (option) setPrice(String(option.price))
  }

  const assignParty = async (
    tx: Transaction,
    patch: { broker_id?: string | null; portfolio_owner_id?: string | null },
  ) => {
    setAssigningId(tx.id)
    setFormError(null)
    const { error: updateError } = await updateTransaction(tx.id, patch)
    if (updateError) setFormError(updateError)
    setAssigningId(null)
  }

  const brokerOptionsFor = (currentId: string | null | undefined) => {
    const active = brokers.filter((b) => b.is_active || b.id === currentId)
    return active.length > 0 ? active : brokers
  }

  const ownerOptionsFor = (currentId: string | null | undefined) => {
    const active = portfolioOwners.filter((o) => o.is_active || o.id === currentId)
    return active.length > 0 ? active : portfolioOwners
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSubmitting(true)
    setFormError(null)

    const match = symbolOptions.find((o) => o.symbol === symbol)
    if (!match) {
      setFormError('Select a symbol from the list.')
      setSubmitting(false)
      return
    }
    if (!brokerId || !ownerId) {
      setFormError('Select a broker and portfolio owner.')
      setSubmitting(false)
      return
    }

    const { error: insertError } = await addTransaction({
      symbol: match.symbol,
      type,
      quantity: parseFloat(quantity),
      price_per_share: parseFloat(price),
      fees: parseFloat(fees) || 0,
      trade_date: tradeDate,
      notes: notes || null,
      broker_id: brokerId,
      portfolio_owner_id: ownerId,
    })

    if (insertError) setFormError(insertError)
    else {
      setSymbol('')
      setQuantity('')
      setPrice('')
      setFees('0')
      setNotes('')
    }
    setSubmitting(false)
  }

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const text = await file.text()
    setPendingFile({ text, name: file.name })
    setImportPreview(parseBrokerCsv(text))
    setImportMessage(null)
    e.target.value = ''
  }

  const confirmImport = async () => {
    if (!pendingFile) return
    if (!importBrokerId || !importOwnerId) {
      setFormError('Select broker and owner before importing CSV.')
      return
    }
    if (!importTradeDate) {
      setFormError('Select the trade date for this CSV import.')
      return
    }
    setSubmitting(true)
    setImportMessage(null)
    setFormError(null)
    const result = await importCsvTransactions(pendingFile.text, importType, pendingFile.name, {
      brokerId: importBrokerId,
      portfolioOwnerId: importOwnerId,
      tradeDate: importTradeDate,
    })
    setSubmitting(false)
    if (result.skipped) setImportMessage(result.message ?? 'Report already imported.')
    else if (result.error && result.imported === 0) setFormError(result.error)
    else {
      setImportMessage(result.message ?? `Imported ${result.imported} rows.`)
      if (result.error) setImportMessage((m) => `${m} Warnings: ${result.error}`)
      setImportPreview(null)
      setPendingFile(null)
    }
  }

  const th = (label: string, key: TxSortKey, align: 'left' | 'right' = 'left') => (
    <TableCell align={align} onClick={() => toggle(key)} sx={{ cursor: 'pointer' }}>
      {label}
      {sortKey === key ? (sortDir === 'asc' ? ' ↑' : ' ↓') : ''}
    </TableCell>
  )

  if (loading) return <Typography color="text.secondary">Loading…</Typography>

  return (
    <Stack spacing={3}>
      <Box>
        <Typography variant="h5">Transactions</Typography>
          <Typography variant="body2" color="text.secondary">
          Manual entry and CSV import — assign or change broker and owner on each trade below.
        </Typography>
      </Box>

      {(error || formError) && <Alert severity="error">{formError ?? error}</Alert>}
      {importMessage && <Alert severity="success">{importMessage}</Alert>}

      <Card>
        <CardContent>
          <Typography variant="subtitle1" sx={{ mb: 1 }}>
            Import broker CSV
          </Typography>
          <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 2 }}>
            Pick the trade date these fills belong to — it is applied to every row in the file.
          </Typography>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems="flex-start">
            <FormControl size="small" sx={{ minWidth: 140 }}>
              <InputLabel>Report type</InputLabel>
              <Select
                label="Report type"
                value={importType}
                onChange={(e) => setImportType(e.target.value as TransactionType)}
              >
                <MenuItem value="buy">Purchases</MenuItem>
                <MenuItem value="sell">Sales</MenuItem>
              </Select>
            </FormControl>
            <TextField
              size="small"
              required
              label="Trade date"
              type="date"
              value={importTradeDate}
              onChange={(e) => setImportTradeDate(e.target.value)}
              InputLabelProps={{ shrink: true }}
              sx={{ minWidth: 170 }}
            />
            <FormControl size="small" sx={{ minWidth: 180 }}>
              <InputLabel>Broker</InputLabel>
              <Select
                label="Broker"
                value={importBrokerId}
                onChange={(e) => setImportBrokerId(e.target.value)}
              >
                {brokers.filter((b) => b.is_active).map((b) => (
                  <MenuItem key={b.id} value={b.id}>
                    {b.name}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
            <FormControl size="small" sx={{ minWidth: 180 }}>
              <InputLabel>Owner</InputLabel>
              <Select
                label="Owner"
                value={importOwnerId}
                onChange={(e) => setImportOwnerId(e.target.value)}
              >
                {portfolioOwners.filter((o) => o.is_active).map((o) => (
                  <MenuItem key={o.id} value={o.id}>
                    {o.name}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
            <input ref={fileRef} type="file" accept=".csv,text/csv" hidden onChange={handleFileSelect} />
            <Button variant="outlined" onClick={() => fileRef.current?.click()}>
              Choose CSV
            </Button>
            {pendingFile && (
              <Button
                variant="contained"
                disabled={submitting || !importPreview?.rows.length || !importTradeDate}
                onClick={confirmImport}
              >
                Import {importPreview?.rows.length ?? 0}
              </Button>
            )}
          </Stack>
          {importPreview && (
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1.5 }}>
              {pendingFile?.name}: {importPreview.rows.length} valid · {importPreview.errors.length}{' '}
              skipped · trade date {importTradeDate}
            </Typography>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent>
          <Typography variant="subtitle1" sx={{ mb: 2 }}>
            Add transaction
          </Typography>
          {symbolOptions.length === 0 ? (
            <Typography variant="body2" color="text.secondary">
              Sync indexes first to load symbols.
            </Typography>
          ) : (
            <Box component="form" onSubmit={handleSubmit}>
              <Stack spacing={2}>
                <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems="flex-start">
                  <Box sx={{ flex: 1, width: '100%', minWidth: 0 }}>
                    <SymbolCombobox
                      options={symbolOptions}
                      value={symbol}
                      onChange={handleSymbolChange}
                      disabled={submitting}
                      required
                    />
                  </Box>
                  <FormControl fullWidth sx={{ flex: 1 }}>
                    <InputLabel>Type</InputLabel>
                    <Select
                      label="Type"
                      value={type}
                      onChange={(e) => setType(e.target.value as TransactionType)}
                    >
                      <MenuItem value="buy">Buy</MenuItem>
                      <MenuItem value="sell">Sell</MenuItem>
                    </Select>
                  </FormControl>
                  <TextField
                    required
                    label="Quantity"
                    type="number"
                    fullWidth
                    sx={{ flex: 1 }}
                    value={quantity}
                    onChange={(e) => setQuantity(e.target.value)}
                  />
                </Stack>
                <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
                  <TextField
                    required
                    label="Price"
                    type="number"
                    fullWidth
                    value={price}
                    onChange={(e) => setPrice(e.target.value)}
                  />
                  <TextField
                    label="Fees"
                    type="number"
                    fullWidth
                    value={fees}
                    onChange={(e) => setFees(e.target.value)}
                  />
                  <TextField
                    required
                    label="Trade date"
                    type="date"
                    fullWidth
                    InputLabelProps={{ shrink: true }}
                    value={tradeDate}
                    onChange={(e) => setTradeDate(e.target.value)}
                  />
                </Stack>
                <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
                  <FormControl fullWidth required>
                    <InputLabel>Broker</InputLabel>
                    <Select
                      label="Broker"
                      value={brokerId}
                      onChange={(e) => setBrokerId(e.target.value)}
                    >
                      {brokers.filter((b) => b.is_active).map((b) => (
                        <MenuItem key={b.id} value={b.id}>
                          {b.name}
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                  <FormControl fullWidth required>
                    <InputLabel>Portfolio owner</InputLabel>
                    <Select
                      label="Portfolio owner"
                      value={ownerId}
                      onChange={(e) => setOwnerId(e.target.value)}
                    >
                      {portfolioOwners.filter((o) => o.is_active).map((o) => (
                        <MenuItem key={o.id} value={o.id}>
                          {o.name}
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                  <TextField
                    label="Notes"
                    fullWidth
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                  />
                </Stack>
                <Box>
                  <Button type="submit" variant="contained" disabled={submitting || !symbol}>
                    {submitting ? 'Saving…' : 'Save transaction'}
                  </Button>
                </Box>
              </Stack>
            </Box>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mb: 2 }}>
            <FormControl size="small" sx={{ minWidth: 180 }}>
              <InputLabel>Filter broker</InputLabel>
              <Select
                label="Filter broker"
                value={filterBrokerId}
                onChange={(e) => setFilterBrokerId(e.target.value)}
              >
                <MenuItem value="all">All brokers</MenuItem>
                <MenuItem value="">Unassigned</MenuItem>
                {brokers.map((b) => (
                  <MenuItem key={b.id} value={b.id}>
                    {b.name}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
            <FormControl size="small" sx={{ minWidth: 180 }}>
              <InputLabel>Filter owner</InputLabel>
              <Select
                label="Filter owner"
                value={filterOwnerId}
                onChange={(e) => setFilterOwnerId(e.target.value)}
              >
                <MenuItem value="all">All owners</MenuItem>
                <MenuItem value="">Unassigned</MenuItem>
                {portfolioOwners.map((o) => (
                  <MenuItem key={o.id} value={o.id}>
                    {o.name}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
          </Stack>

          {brokers.length === 0 || portfolioOwners.length === 0 ? (
            <Alert severity="info" sx={{ mb: 2 }}>
              Create at least one broker and portfolio owner before assigning trades.
            </Alert>
          ) : null}

          {sortedTransactions.length === 0 ? (
            <Typography variant="body2" color="text.secondary">
              No transactions match these filters.
            </Typography>
          ) : (
            <Table size="small">
              <TableHead>
                <TableRow>
                  {th('Date', 'date')}
                  {th('Symbol', 'symbol')}
                  {th('Type', 'type')}
                  <TableCell sx={{ minWidth: 160 }}>Broker</TableCell>
                  <TableCell sx={{ minWidth: 160 }}>Owner</TableCell>
                  {th('Qty', 'quantity', 'right')}
                  {th('Price', 'price', 'right')}
                  {th('Total', 'total', 'right')}
                  <TableCell />
                </TableRow>
              </TableHead>
              <TableBody>
                {sortedTransactions.map((tx) => {
                  const total = tx.quantity * tx.price_per_share + userTransactionFees(tx)
                  const busy = assigningId === tx.id
                  return (
                    <TableRow key={tx.id} hover>
                      <TableCell>{tx.trade_date}</TableCell>
                      <TableCell>
                        <Typography fontWeight={600}>{tx.symbol}</Typography>
                      </TableCell>
                      <TableCell>
                        <Chip
                          size="small"
                          label={tx.type}
                          color={tx.type === 'buy' ? 'success' : 'error'}
                          variant="outlined"
                        />
                      </TableCell>
                      <TableCell>
                        <FormControl size="small" fullWidth>
                          <Select
                            displayEmpty
                            disabled={busy || brokers.length === 0}
                            value={tx.broker_id ?? ''}
                            onChange={(e) =>
                              assignParty(tx, {
                                broker_id: e.target.value || null,
                              })
                            }
                          >
                            <MenuItem value="">
                              <em>Unassigned</em>
                            </MenuItem>
                            {brokerOptionsFor(tx.broker_id).map((b) => (
                              <MenuItem key={b.id} value={b.id}>
                                {b.name}
                                {!b.is_active ? ' (inactive)' : ''}
                              </MenuItem>
                            ))}
                          </Select>
                        </FormControl>
                      </TableCell>
                      <TableCell>
                        <FormControl size="small" fullWidth>
                          <Select
                            displayEmpty
                            disabled={busy || portfolioOwners.length === 0}
                            value={tx.portfolio_owner_id ?? ''}
                            onChange={(e) =>
                              assignParty(tx, {
                                portfolio_owner_id: e.target.value || null,
                              })
                            }
                          >
                            <MenuItem value="">
                              <em>Unassigned</em>
                            </MenuItem>
                            {ownerOptionsFor(tx.portfolio_owner_id).map((o) => (
                              <MenuItem key={o.id} value={o.id}>
                                {o.name}
                                {!o.is_active ? ' (inactive)' : ''}
                              </MenuItem>
                            ))}
                          </Select>
                        </FormControl>
                      </TableCell>
                      <TableCell align="right">{formatQty(tx.quantity)}</TableCell>
                      <TableCell align="right">{formatPkr(tx.price_per_share)}</TableCell>
                      <TableCell align="right">{formatPkr(total)}</TableCell>
                      <TableCell align="right">
                        <Button
                          size="small"
                          color="error"
                          disabled={busy}
                          onClick={() => deleteTransaction(tx.id)}
                        >
                          Delete
                        </Button>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </Stack>
  )
}
