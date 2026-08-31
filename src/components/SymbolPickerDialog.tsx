import { useEffect, useMemo, useState } from 'react'
import {
  Box,
  Button,
  Chip,
  Dialog,
  DialogContent,
  DialogTitle,
  FormControl,
  IconButton,
  InputAdornment,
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
import CloseIcon from '@mui/icons-material/Close'
import SearchIcon from '@mui/icons-material/Search'
import { EntityLabel, HoldingIcon, SectorIcon } from './EntityIcon'
import type { SymbolOption } from './SymbolCombobox'
import { indexLabel } from '../lib/index-labels'
import { formatPrice } from '../lib/portfolio'
import { INVESTMENT_SECTORS, UNASSIGNED_SECTOR } from '../lib/sectors'
import { useTableSort } from '../hooks/useTableSort'

export type ListingIndexFilter = 'all' | 'KMI30' | 'KSE100' | 'ALLSHR' | 'KMIALLSHR'

export type EnrichedSymbolOption = SymbolOption & {
  sector: string
  weights: Partial<Record<'KMI30' | 'KSE100' | 'ALLSHR' | 'KMIALLSHR', number>>
  indexes?: Array<'KMI30' | 'KSE100' | 'ALLSHR' | 'KMIALLSHR'>
}

type PickerSortKey = 'weight' | 'symbol' | 'name' | 'price' | 'sector'

const INDEX_FILTERS: { value: ListingIndexFilter; label: string }[] = [
  { value: 'all', label: 'All indexes' },
  { value: 'KMI30', label: indexLabel('KMI30') },
  { value: 'KSE100', label: indexLabel('KSE100') },
  { value: 'ALLSHR', label: indexLabel('ALLSHR') },
  { value: 'KMIALLSHR', label: indexLabel('KMIALLSHR') },
]

function weightFor(option: EnrichedSymbolOption, index: ListingIndexFilter): number | null {
  if (index === 'all') {
    return (
      option.weights.KMI30 ??
      option.weights.KSE100 ??
      option.weights.KMIALLSHR ??
      option.weights.ALLSHR ??
      null
    )
  }
  return option.weights[index] ?? null
}

function inIndex(option: EnrichedSymbolOption, index: ListingIndexFilter): boolean {
  if (index === 'all') return true
  if (option.indexes?.includes(index)) return true
  if (option.weights[index] != null) return true
  return false
}

interface Props {
  open: boolean
  onClose: () => void
  options: EnrichedSymbolOption[]
  /** Symbols already on the watchlist — shown with Remove instead of Add. */
  watchedSymbols?: Set<string> | string[]
  onAdd: (symbol: string, option: EnrichedSymbolOption) => Promise<void> | void
  onRemove: (symbol: string) => Promise<void> | void
  title?: string
  defaultIndex?: ListingIndexFilter
}

export function SymbolPickerDialog({
  open,
  onClose,
  options,
  watchedSymbols,
  onAdd,
  onRemove,
  title = 'Add to watchlist',
  defaultIndex = 'KMI30',
}: Props) {
  const [query, setQuery] = useState('')
  const [indexFilter, setIndexFilter] = useState<ListingIndexFilter>(defaultIndex)
  const [sectorFilter, setSectorFilter] = useState('all')
  const [busySymbol, setBusySymbol] = useState<string | null>(null)
  const { sortKey, sortDir, toggle, sort } = useTableSort<PickerSortKey>('weight', 'desc')

  const watched = useMemo(() => {
    if (!watchedSymbols) return new Set<string>()
    return watchedSymbols instanceof Set ? watchedSymbols : new Set(watchedSymbols)
  }, [watchedSymbols])

  const sectorOptions = useMemo(() => {
    const present = new Set(options.map((option) => option.sector || UNASSIGNED_SECTOR))
    const known = [
      ...INVESTMENT_SECTORS.filter((sector) => present.has(sector)),
      ...[...present]
        .filter(
          (sector) =>
            sector !== UNASSIGNED_SECTOR &&
            !(INVESTMENT_SECTORS as readonly string[]).includes(sector),
        )
        .sort((a, b) => a.localeCompare(b)),
    ]
    return [...known, ...(present.has(UNASSIGNED_SECTOR) ? [UNASSIGNED_SECTOR] : [])]
  }, [options])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    const rows = options.filter((option) => {
      if (!inIndex(option, indexFilter)) return false
      if (sectorFilter !== 'all' && option.sector !== sectorFilter) return false
      if (!q) return true
      const symbol = option.symbol.toLowerCase()
      const name = option.name.toLowerCase()
      const sector = option.sector.toLowerCase()
      return (
        symbol.includes(q) ||
        name.includes(q) ||
        sector.includes(q) ||
        name.split(/\s+/).some((word) => word.startsWith(q))
      )
    })

    return sort(rows, {
      weight: (row) => weightFor(row, indexFilter),
      symbol: (row) => row.symbol,
      name: (row) => row.name,
      price: (row) => row.price,
      sector: (row) => row.sector,
    })
  }, [indexFilter, options, query, sectorFilter, sort])

  useEffect(() => {
    if (!open) {
      setQuery('')
      setSectorFilter('all')
      setIndexFilter(defaultIndex)
      setBusySymbol(null)
    }
  }, [defaultIndex, open])

  const handleAdd = async (option: EnrichedSymbolOption) => {
    setBusySymbol(option.symbol)
    try {
      await onAdd(option.symbol, option)
    } finally {
      setBusySymbol(null)
    }
  }

  const handleRemove = async (symbol: string) => {
    setBusySymbol(symbol)
    try {
      await onRemove(symbol)
    } finally {
      setBusySymbol(null)
    }
  }

  const th = (label: string, key: PickerSortKey, align: 'left' | 'right' = 'left') => (
    <TableCell
      align={align}
      onClick={() => toggle(key)}
      sx={{ cursor: 'pointer', whiteSpace: 'nowrap', py: 1 }}
    >
      {label}
      {sortKey === key ? (sortDir === 'asc' ? ' ↑' : ' ↓') : ''}
    </TableCell>
  )

  const watchedInView = filtered.filter((option) => watched.has(option.symbol)).length

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="md">
      <DialogTitle sx={{ pr: 6 }}>
        {title}
        <IconButton
          onClick={onClose}
          size="small"
          sx={{ position: 'absolute', right: 12, top: 12 }}
        >
          <CloseIcon />
        </IconButton>
      </DialogTitle>
      <DialogContent dividers sx={{ p: 0 }}>
        <Box
          sx={{
            p: 2,
            pb: 1.5,
            position: 'sticky',
            top: 0,
            bgcolor: 'background.paper',
            zIndex: 1,
            borderBottom: '1px solid',
            borderColor: 'divider',
          }}
        >
          <Stack spacing={1.5}>
            <TextField
              autoFocus
              fullWidth
              size="small"
              placeholder="Search by symbol, name, or sector…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              InputProps={{
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchIcon fontSize="small" color="action" />
                  </InputAdornment>
                ),
              }}
            />
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
              <FormControl size="small" sx={{ minWidth: 180, flex: 1 }}>
                <InputLabel>Index</InputLabel>
                <Select
                  label="Index"
                  value={indexFilter}
                  onChange={(e) => setIndexFilter(e.target.value as ListingIndexFilter)}
                >
                  {INDEX_FILTERS.map((item) => (
                    <MenuItem key={item.value} value={item.value}>
                      {item.label}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
              <FormControl size="small" sx={{ minWidth: 220, flex: 1.3 }}>
                <InputLabel>Sector</InputLabel>
                <Select
                  label="Sector"
                  value={sectorFilter}
                  onChange={(e) => setSectorFilter(e.target.value)}
                >
                  <MenuItem value="all">All sectors</MenuItem>
                  {sectorOptions.map((sector) => (
                    <MenuItem key={sector} value={sector}>
                      <Stack direction="row" spacing={1} alignItems="center">
                        <SectorIcon sector={sector} />
                        <span>{sector}</span>
                      </Stack>
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            </Stack>
            <Typography variant="caption" color="text.secondary">
              {filtered.length} listing{filtered.length === 1 ? '' : 's'} · {watchedInView} on
              watchlist · sorted by {sortKey}
              {sortDir === 'asc' ? ' ascending' : ' descending'}
            </Typography>
          </Stack>
        </Box>

        {filtered.length === 0 ? (
          <Box sx={{ px: 2.5, py: 3 }}>
            <Typography variant="body2" color="text.secondary">
              No matching symbols.
            </Typography>
          </Box>
        ) : (
          <Table size="small" stickyHeader>
            <TableHead>
              <TableRow>
                {th('Symbol', 'symbol')}
                {th('Sector', 'sector')}
                {th('Weight', 'weight', 'right')}
                {th('Price', 'price', 'right')}
                <TableCell align="right">Action</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {filtered.map((option) => {
                const weight = weightFor(option, indexFilter)
                const isWatched = watched.has(option.symbol)
                const busy = busySymbol === option.symbol
                return (
                  <TableRow key={option.symbol} hover selected={isWatched}>
                    <TableCell>
                      <EntityLabel
                        icon={<HoldingIcon symbol={option.symbol} />}
                        primary={option.symbol}
                        secondary={option.name}
                      />
                    </TableCell>
                    <TableCell>
                      <Stack direction="row" spacing={1} alignItems="center">
                        <SectorIcon sector={option.sector} />
                        <Typography variant="body2" noWrap sx={{ maxWidth: 180 }}>
                          {option.sector}
                        </Typography>
                      </Stack>
                    </TableCell>
                    <TableCell align="right">
                      {weight != null ? `${weight.toFixed(2)}%` : '—'}
                    </TableCell>
                    <TableCell align="right">
                      <Stack alignItems="flex-end" spacing={0.25}>
                        <Typography variant="body2" fontWeight={600}>
                          {formatPrice(option.price)}
                        </Typography>
                        {option.shariahCompliant && (
                          <Chip size="small" label="Shariah" color="success" variant="outlined" />
                        )}
                      </Stack>
                    </TableCell>
                    <TableCell align="right">
                      {isWatched ? (
                        <Button
                          size="small"
                          color="error"
                          variant="outlined"
                          disabled={busy}
                          onClick={() => void handleRemove(option.symbol)}
                        >
                          {busy ? 'Removing…' : 'Remove'}
                        </Button>
                      ) : (
                        <Button
                          size="small"
                          variant="contained"
                          disabled={busy}
                          onClick={() => void handleAdd(option)}
                        >
                          {busy ? 'Adding…' : 'Add'}
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        )}
      </DialogContent>
    </Dialog>
  )
}

/** Shared filters used by the watchlist page. */
export { INDEX_FILTERS, weightFor, inIndex }
