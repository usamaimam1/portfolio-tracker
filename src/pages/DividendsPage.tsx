import { Fragment, useMemo, useRef, useState } from 'react'
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline'
import ExpandLessIcon from '@mui/icons-material/ExpandLess'
import ExpandMoreIcon from '@mui/icons-material/ExpandMore'
import UploadFileOutlinedIcon from '@mui/icons-material/UploadFileOutlined'
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Collapse,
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
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material'
import { EntityLabel, HoldingIcon } from '../components/EntityIcon'
import { usePortfolioContext } from '../context/PortfolioContext'
import { useTableSort } from '../hooks/useTableSort'
import { parseDividendCsv } from '../lib/dividend-csv'
import { formatPkr, normalizeSymbol } from '../lib/portfolio'
import type { Dividend } from '../types'

type DivSortKey =
  | 'payment_date'
  | 'symbol'
  | 'security_name'
  | 'financial_year'
  | 'gross'
  | 'net'
  | 'status'
  | 'event_id'

type ViewMode = 'flat' | 'grouped'

type SymbolGroup = {
  symbol: string
  name: string
  count: number
  net: number
  gross: number
  hasGross: boolean
  latestPayment: string
  rows: Dividend[]
}

export function DividendsPage() {
  const {
    loading,
    dividends,
    prices,
    addDividend,
    deleteDividend,
    importDividendsCsv,
  } = usePortfolioContext()

  const fileRef = useRef<HTMLInputElement>(null)
  const [symbolFilter, setSymbolFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [yearFilter, setYearFilter] = useState('all')
  const [viewMode, setViewMode] = useState<ViewMode>('grouped')
  const [expandedSymbols, setExpandedSymbols] = useState<Set<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)
  const [preview, setPreview] = useState<ReturnType<typeof parseDividendCsv> | null>(null)
  const [pendingText, setPendingText] = useState<string | null>(null)

  const [manualSymbol, setManualSymbol] = useState('')
  const [manualName, setManualName] = useState('')
  const [manualEventId, setManualEventId] = useState('')
  const [manualFy, setManualFy] = useState('')
  const [manualGross, setManualGross] = useState('')
  const [manualNet, setManualNet] = useState('')
  const [manualStatus, setManualStatus] = useState('Paid')
  const [manualDate, setManualDate] = useState(new Date().toISOString().slice(0, 10))
  const [saving, setSaving] = useState(false)

  const { sortKey, sortDir, toggle, sort } = useTableSort<DivSortKey>('payment_date', 'desc')

  const priceNameBySymbol = useMemo(() => {
    const map = new Map<string, string>()
    for (const price of prices) {
      if (price.name) map.set(normalizeSymbol(price.symbol), price.name)
    }
    return map
  }, [prices])

  const symbolOptions = useMemo(
    () => [...new Set(dividends.map((row) => normalizeSymbol(row.symbol)))].sort(),
    [dividends],
  )
  const statusOptions = useMemo(
    () =>
      [...new Set(dividends.map((row) => row.status).filter(Boolean) as string[])].sort((a, b) =>
        a.localeCompare(b),
      ),
    [dividends],
  )
  const yearOptions = useMemo(
    () =>
      [
        ...new Set(
          dividends
            .map((row) => row.financial_year || row.payment_date.slice(0, 4))
            .filter(Boolean),
        ),
      ].sort((a, b) => b.localeCompare(a)),
    [dividends],
  )

  const filtered = useMemo(() => {
    return dividends.filter((row) => {
      if (symbolFilter !== 'all' && normalizeSymbol(row.symbol) !== symbolFilter) return false
      if (statusFilter !== 'all' && (row.status ?? '') !== statusFilter) return false
      if (yearFilter !== 'all') {
        const year = row.financial_year || row.payment_date.slice(0, 4)
        if (year !== yearFilter) return false
      }
      return true
    })
  }, [dividends, statusFilter, symbolFilter, yearFilter])

  const sorted = useMemo(
    () =>
      sort(filtered, {
        payment_date: (row) => row.payment_date,
        symbol: (row) => row.symbol,
        security_name: (row) =>
          row.security_name ?? priceNameBySymbol.get(normalizeSymbol(row.symbol)) ?? '',
        financial_year: (row) => row.financial_year ?? row.payment_date.slice(0, 4),
        gross: (row) => (row.gross_amount != null ? Number(row.gross_amount) : null),
        net: (row) => Number(row.amount),
        status: (row) => row.status,
        event_id: (row) => row.event_id,
      }),
    [filtered, priceNameBySymbol, sort, sortKey, sortDir],
  )

  const companyName = (row: Dividend) =>
    row.security_name ?? priceNameBySymbol.get(normalizeSymbol(row.symbol)) ?? '—'

  const groupedBySymbol = useMemo((): SymbolGroup[] => {
    const map = new Map<string, SymbolGroup>()
    for (const row of filtered) {
      const symbol = normalizeSymbol(row.symbol)
      const existing = map.get(symbol)
      if (!existing) {
        map.set(symbol, {
          symbol,
          name: companyName(row),
          count: 1,
          net: Number(row.amount),
          gross: row.gross_amount != null ? Number(row.gross_amount) : 0,
          hasGross: row.gross_amount != null,
          latestPayment: row.payment_date,
          rows: [row],
        })
        continue
      }
      existing.count += 1
      existing.net += Number(row.amount)
      if (row.gross_amount != null) {
        existing.gross += Number(row.gross_amount)
        existing.hasGross = true
      }
      if (row.payment_date > existing.latestPayment) existing.latestPayment = row.payment_date
      if (existing.name === '—' && companyName(row) !== '—') existing.name = companyName(row)
      existing.rows.push(row)
    }

    const groups = [...map.values()]
    for (const group of groups) {
      group.rows.sort((a, b) => b.payment_date.localeCompare(a.payment_date))
    }
    groups.sort((a, b) => b.net - a.net)
    return groups
  }, [filtered, priceNameBySymbol])

  const totals = useMemo(() => {
    let net = 0
    let gross = 0
    let grossCount = 0
    for (const row of filtered) {
      net += Number(row.amount)
      if (row.gross_amount != null) {
        gross += Number(row.gross_amount)
        grossCount += 1
      }
    }
    return {
      net,
      gross,
      grossCount,
      count: filtered.length,
      symbols: groupedBySymbol.length,
    }
  }, [filtered, groupedBySymbol.length])

  const header = (label: string, key: DivSortKey, align: 'left' | 'right' = 'left') => (
    <TableCell
      align={align}
      onClick={() => toggle(key)}
      sx={{ cursor: 'pointer', userSelect: 'none' }}
    >
      {label}
      {sortKey === key ? (sortDir === 'asc' ? ' ↑' : ' ↓') : ''}
    </TableCell>
  )

  const toggleSymbol = (symbol: string) => {
    setExpandedSymbols((prev) => {
      const next = new Set(prev)
      if (next.has(symbol)) next.delete(symbol)
      else next.add(symbol)
      return next
    })
  }

  const expandAll = () => setExpandedSymbols(new Set(groupedBySymbol.map((g) => g.symbol)))
  const collapseAll = () => setExpandedSymbols(new Set())

  const handleFileSelect = async (file: File | null) => {
    if (!file) return
    setError(null)
    setMessage(null)
    const text = await file.text()
    const parsed = parseDividendCsv(text)
    setPreview(parsed)
    setPendingText(text)
    if (fileRef.current) fileRef.current.value = ''
  }

  const handleImport = async () => {
    if (!pendingText) return
    setImporting(true)
    setError(null)
    setMessage(null)
    const result = await importDividendsCsv(pendingText)
    setImporting(false)
    if (result.error) {
      setError(result.error)
      return
    }
    setMessage(
      `Imported ${result.imported} dividend${result.imported === 1 ? '' : 's'}` +
        (result.skipped ? ` · skipped ${result.skipped} duplicate${result.skipped === 1 ? '' : 's'}` : '') +
        (result.parseErrors ? ` · ${result.parseErrors} row error${result.parseErrors === 1 ? '' : 's'}` : '') +
        '.',
    )
    setPreview(null)
    setPendingText(null)
  }

  const handleManualSave = async () => {
    const symbol = normalizeSymbol(manualSymbol)
    const net = Number(manualNet)
    const gross = manualGross ? Number(manualGross) : null
    if (!symbol) {
      setError('Enter a security symbol.')
      return
    }
    if (!Number.isFinite(net) || net <= 0) {
      setError('Enter a valid net dividend amount.')
      return
    }
    if (gross != null && (!Number.isFinite(gross) || gross < 0)) {
      setError('Enter a valid gross dividend amount.')
      return
    }

    setSaving(true)
    setError(null)
    setMessage(null)
    const { error: saveError } = await addDividend({
      symbol,
      payment_date: manualDate,
      amount: net,
      gross_amount: gross,
      event_id: manualEventId.trim() || null,
      security_name: manualName.trim() || null,
      financial_year: manualFy.trim() || null,
      status: manualStatus.trim() || null,
      dividend_per_share: null,
      shares_eligible: null,
      broker_id: null,
      portfolio_owner_id: null,
      notes: null,
    })
    setSaving(false)
    if (saveError) {
      setError(saveError)
      return
    }
    setMessage(`Dividend for ${symbol} recorded.`)
    setManualSymbol('')
    setManualName('')
    setManualEventId('')
    setManualFy('')
    setManualGross('')
    setManualNet('')
  }

  if (loading) return <Typography color="text.secondary">Loading…</Typography>

  return (
    <Stack spacing={3}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" gap={2}>
        <Box>
          <Typography variant="h5">Dividends</Typography>
          <Typography variant="body2" color="text.secondary">
            Company dividend credits — gross, net, payment date, and statement Event ID. CSV import
            skips duplicates by Event ID (or symbol + date + net).
          </Typography>
        </Box>
        <Button
          variant="contained"
          startIcon={<UploadFileOutlinedIcon />}
          onClick={() => fileRef.current?.click()}
          sx={{ flexShrink: 0 }}
        >
          Upload CSV
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept=".csv,text/csv"
          hidden
          onChange={(e) => void handleFileSelect(e.target.files?.[0] ?? null)}
        />
      </Stack>

      {error && (
        <Alert severity="error" onClose={() => setError(null)}>
          {error}
        </Alert>
      )}
      {message && (
        <Alert severity="success" onClose={() => setMessage(null)}>
          {message}
        </Alert>
      )}

      {preview && (
        <Card>
          <CardContent>
            <Typography variant="subtitle1" sx={{ mb: 1 }}>
              CSV preview
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
              {preview.rows.length} valid row{preview.rows.length === 1 ? '' : 's'}
              {preview.errors.length > 0
                ? ` · ${preview.errors.length} row error${preview.errors.length === 1 ? '' : 's'}`
                : ''}
              . Duplicates (same Event ID + payment date + net, or symbol + date + net) are
              skipped.
            </Typography>
            {preview.errors.slice(0, 5).map((err) => (
              <Typography key={`${err.row}-${err.message}`} variant="caption" color="error" display="block">
                Row {err.row}: {err.message}
              </Typography>
            ))}
            <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
              <Button variant="contained" disabled={importing || preview.rows.length === 0} onClick={() => void handleImport()}>
                {importing ? 'Importing…' : `Import ${preview.rows.length} row${preview.rows.length === 1 ? '' : 's'}`}
              </Button>
              <Button
                onClick={() => {
                  setPreview(null)
                  setPendingText(null)
                }}
              >
                Cancel
              </Button>
            </Stack>
          </CardContent>
        </Card>
      )}

      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
        {[
          ['Symbols', String(totals.symbols)],
          ['Credits', String(totals.count)],
          ['Net total', formatPkr(totals.net)],
          [
            'Gross total',
            totals.grossCount > 0 ? formatPkr(totals.gross) : '—',
          ],
        ].map(([label, value]) => (
          <Card key={label} sx={{ flex: 1 }}>
            <CardContent>
              <Typography variant="overline" color="text.secondary">
                {label}
              </Typography>
              <Typography variant="h6">{value}</Typography>
            </CardContent>
          </Card>
        ))}
      </Stack>

      <Card>
        <CardContent>
          <Typography variant="subtitle1" sx={{ mb: 1.5 }}>
            Add dividend
          </Typography>
          <Stack spacing={1.5}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
              <TextField
                size="small"
                label="Security symbol"
                value={manualSymbol}
                onChange={(e) => setManualSymbol(e.target.value.toUpperCase())}
                sx={{ minWidth: 120 }}
              />
              <TextField
                size="small"
                label="Security name"
                fullWidth
                value={manualName}
                onChange={(e) => setManualName(e.target.value)}
              />
              <TextField
                size="small"
                label="Event ID"
                value={manualEventId}
                onChange={(e) => setManualEventId(e.target.value)}
                sx={{ minWidth: 140 }}
              />
            </Stack>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
              <TextField
                size="small"
                label="Financial year"
                placeholder="e.g. 2025"
                value={manualFy}
                onChange={(e) => setManualFy(e.target.value)}
              />
              <TextField
                size="small"
                label="Gross (PKR)"
                type="number"
                value={manualGross}
                onChange={(e) => setManualGross(e.target.value)}
              />
              <TextField
                size="small"
                label="Net (PKR)"
                type="number"
                required
                value={manualNet}
                onChange={(e) => setManualNet(e.target.value)}
              />
              <TextField
                size="small"
                label="Status"
                value={manualStatus}
                onChange={(e) => setManualStatus(e.target.value)}
              />
              <TextField
                size="small"
                label="Payment date"
                type="date"
                InputLabelProps={{ shrink: true }}
                value={manualDate}
                onChange={(e) => setManualDate(e.target.value)}
              />
              <Button variant="contained" disabled={saving} onClick={() => void handleManualSave()}>
                {saving ? 'Saving…' : 'Add'}
              </Button>
            </Stack>
          </Stack>
        </CardContent>
      </Card>

      <Card>
        <CardContent sx={{ p: 0, '&:last-child': { pb: 0 } }}>
          <Stack
            direction={{ xs: 'column', md: 'row' }}
            spacing={1.5}
            sx={{ px: 2, pt: 2, pb: 1 }}
            alignItems={{ md: 'center' }}
          >
            <Typography variant="subtitle1" sx={{ flex: 1 }}>
              Dividend credits
            </Typography>
            <ToggleButtonGroup
              exclusive
              size="small"
              value={viewMode}
              onChange={(_, v) => v && setViewMode(v)}
            >
              <ToggleButton value="grouped">By symbol</ToggleButton>
              <ToggleButton value="flat">All rows</ToggleButton>
            </ToggleButtonGroup>
            {viewMode === 'grouped' && groupedBySymbol.length > 0 && (
              <Stack direction="row" spacing={0.5}>
                <Button size="small" onClick={expandAll}>
                  Expand all
                </Button>
                <Button size="small" onClick={collapseAll}>
                  Collapse
                </Button>
              </Stack>
            )}
            <FormControl size="small" sx={{ minWidth: 140 }}>
              <InputLabel>Symbol</InputLabel>
              <Select
                label="Symbol"
                value={symbolFilter}
                onChange={(e) => setSymbolFilter(e.target.value)}
              >
                <MenuItem value="all">All symbols</MenuItem>
                {symbolOptions.map((symbol) => (
                  <MenuItem key={symbol} value={symbol}>
                    {symbol}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
            <FormControl size="small" sx={{ minWidth: 140 }}>
              <InputLabel>Year</InputLabel>
              <Select label="Year" value={yearFilter} onChange={(e) => setYearFilter(e.target.value)}>
                <MenuItem value="all">All years</MenuItem>
                {yearOptions.map((year) => (
                  <MenuItem key={year} value={year}>
                    {year}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
            <FormControl size="small" sx={{ minWidth: 140 }}>
              <InputLabel>Status</InputLabel>
              <Select
                label="Status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <MenuItem value="all">All statuses</MenuItem>
                {statusOptions.map((status) => (
                  <MenuItem key={status} value={status}>
                    {status}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
          </Stack>

          {filtered.length === 0 ? (
            <Typography variant="body2" color="text.secondary" sx={{ p: 3 }}>
              No dividends yet. Upload a statement CSV or add one manually.
            </Typography>
          ) : viewMode === 'grouped' ? (
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell width={40} />
                  <TableCell>Symbol</TableCell>
                  <TableCell>Company</TableCell>
                  <TableCell align="right">Credits</TableCell>
                  <TableCell align="right">Gross total</TableCell>
                  <TableCell align="right">Net total</TableCell>
                  <TableCell align="right">Latest payment</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {groupedBySymbol.map((group) => {
                  const open = expandedSymbols.has(group.symbol)
                  return (
                    <Fragment key={group.symbol}>
                      <TableRow
                        hover
                        onClick={() => toggleSymbol(group.symbol)}
                        sx={{ cursor: 'pointer', bgcolor: open ? 'action.hover' : undefined }}
                      >
                        <TableCell>
                          <IconButton size="small" aria-label={open ? 'Collapse' : 'Expand'}>
                            {open ? <ExpandLessIcon fontSize="small" /> : <ExpandMoreIcon fontSize="small" />}
                          </IconButton>
                        </TableCell>
                        <TableCell>
                          <EntityLabel
                            icon={<HoldingIcon symbol={group.symbol} />}
                            primary={group.symbol}
                            primaryVariant="body2"
                          />
                        </TableCell>
                        <TableCell sx={{ maxWidth: 220 }}>
                          <Typography variant="body2" noWrap>
                            {group.name}
                          </Typography>
                        </TableCell>
                        <TableCell align="right">{group.count}</TableCell>
                        <TableCell align="right">
                          {group.hasGross ? formatPkr(group.gross) : '—'}
                        </TableCell>
                        <TableCell align="right">
                          <Typography fontWeight={600}>{formatPkr(group.net)}</Typography>
                        </TableCell>
                        <TableCell align="right">{group.latestPayment}</TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell colSpan={7} sx={{ py: 0, borderBottom: open ? undefined : 'none' }}>
                          <Collapse in={open} timeout="auto" unmountOnExit>
                            <Box sx={{ py: 1.5, px: { xs: 0, sm: 1 } }}>
                              <Table size="small">
                                <TableHead>
                                  <TableRow>
                                    <TableCell>Event ID</TableCell>
                                    <TableCell>FY</TableCell>
                                    <TableCell align="right">Gross</TableCell>
                                    <TableCell align="right">Net</TableCell>
                                    <TableCell>Status</TableCell>
                                    <TableCell>Payment date</TableCell>
                                    <TableCell width={40} />
                                  </TableRow>
                                </TableHead>
                                <TableBody>
                                  {group.rows.map((row) => (
                                    <TableRow key={row.id} hover>
                                      <TableCell sx={{ color: 'text.secondary' }}>
                                        {row.event_id ?? '—'}
                                      </TableCell>
                                      <TableCell>
                                        {row.financial_year ?? row.payment_date.slice(0, 4)}
                                      </TableCell>
                                      <TableCell align="right">
                                        {row.gross_amount != null
                                          ? formatPkr(Number(row.gross_amount))
                                          : '—'}
                                      </TableCell>
                                      <TableCell align="right">
                                        {formatPkr(Number(row.amount))}
                                      </TableCell>
                                      <TableCell>
                                        {row.status ? (
                                          <Chip size="small" label={row.status} variant="outlined" />
                                        ) : (
                                          '—'
                                        )}
                                      </TableCell>
                                      <TableCell>{row.payment_date}</TableCell>
                                      <TableCell>
                                        <IconButton
                                          size="small"
                                          color="error"
                                          onClick={(e) => {
                                            e.stopPropagation()
                                            if (
                                              confirm(
                                                `Delete dividend for ${row.symbol} on ${row.payment_date}?`,
                                              )
                                            ) {
                                              void deleteDividend(row.id)
                                            }
                                          }}
                                        >
                                          <DeleteOutlineIcon fontSize="small" />
                                        </IconButton>
                                      </TableCell>
                                    </TableRow>
                                  ))}
                                </TableBody>
                              </Table>
                            </Box>
                          </Collapse>
                        </TableCell>
                      </TableRow>
                    </Fragment>
                  )
                })}
              </TableBody>
            </Table>
          ) : (
            <Table size="small">
              <TableHead>
                <TableRow>
                  {header('Event ID', 'event_id')}
                  {header('Symbol', 'symbol')}
                  {header('Company', 'security_name')}
                  {header('FY', 'financial_year')}
                  {header('Gross', 'gross', 'right')}
                  {header('Net', 'net', 'right')}
                  {header('Status', 'status')}
                  {header('Payment date', 'payment_date')}
                  <TableCell width={48} />
                </TableRow>
              </TableHead>
              <TableBody>
                {sorted.map((row) => (
                  <TableRow key={row.id} hover>
                    <TableCell sx={{ color: 'text.secondary' }}>
                      {row.event_id ?? '—'}
                    </TableCell>
                    <TableCell>
                      <EntityLabel
                        icon={<HoldingIcon symbol={row.symbol} />}
                        primary={row.symbol}
                        primaryVariant="body2"
                      />
                    </TableCell>
                    <TableCell sx={{ maxWidth: 200 }}>
                      <Typography variant="body2" noWrap>
                        {companyName(row)}
                      </Typography>
                    </TableCell>
                    <TableCell>{row.financial_year ?? row.payment_date.slice(0, 4)}</TableCell>
                    <TableCell align="right">
                      {row.gross_amount != null ? formatPkr(Number(row.gross_amount)) : '—'}
                    </TableCell>
                    <TableCell align="right">{formatPkr(Number(row.amount))}</TableCell>
                    <TableCell>
                      {row.status ? (
                        <Chip size="small" label={row.status} variant="outlined" />
                      ) : (
                        '—'
                      )}
                    </TableCell>
                    <TableCell>{row.payment_date}</TableCell>
                    <TableCell>
                      <IconButton
                        size="small"
                        color="error"
                        onClick={() => {
                          if (confirm(`Delete dividend for ${row.symbol} on ${row.payment_date}?`)) {
                            void deleteDividend(row.id)
                          }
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
        </CardContent>
      </Card>
    </Stack>
  )
}
