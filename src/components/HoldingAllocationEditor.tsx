import { useEffect, useMemo, useState } from 'react'
import AddIcon from '@mui/icons-material/Add'
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline'
import {
  Alert,
  Box,
  Button,
  Chip,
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
import { formatQty, normalizeSymbol } from '../lib/portfolio'
import type { Holding } from '../types'

interface AllocationDraft {
  key: string
  broker_id: string
  portfolio_owner_id: string
  quantity: number | ''
}

function newKey() {
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function rowQty(row: AllocationDraft): number {
  return typeof row.quantity === 'number' && Number.isFinite(row.quantity) ? row.quantity : 0
}

export function HoldingAllocationEditor({ holding }: { holding: Holding }) {
  const {
    brokers,
    portfolioOwners,
    holdingAllocations,
    saveHoldingAllocations,
  } = usePortfolioContext()
  const [rows, setRows] = useState<AllocationDraft[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  const persisted = useMemo(
    () =>
      holdingAllocations.filter(
        (allocation) => normalizeSymbol(allocation.symbol) === normalizeSymbol(holding.symbol),
      ),
    [holding.symbol, holdingAllocations],
  )

  useEffect(() => {
    setRows(
      persisted.map((allocation) => ({
        key: allocation.id,
        broker_id: allocation.broker_id,
        portfolio_owner_id: allocation.portfolio_owner_id,
        quantity: Number(allocation.quantity),
      })),
    )
    setError(null)
    setSaved(false)
  }, [holding.symbol, persisted])

  const allocatedQty = rows.reduce((sum, row) => sum + rowQty(row), 0)
  const remainingQty = holding.quantity - allocatedQty
  const isBalanced = Math.abs(remainingQty) < 0.0001
  const isOver = remainingQty < -0.0001

  const addRow = () => {
    setSaved(false)
    setError(null)
    setRows((current) => {
      const allocated = current.reduce((sum, row) => sum + rowQty(row), 0)
      const remaining = holding.quantity - allocated
      return [
        ...current,
        {
          key: newKey(),
          broker_id: brokers.find((broker) => broker.is_active)?.id ?? '',
          portfolio_owner_id: portfolioOwners.find((owner) => owner.is_active)?.id ?? '',
          quantity: remaining > 0 ? remaining : '',
        },
      ]
    })
  }

  const updateRow = (key: string, patch: Partial<AllocationDraft>) => {
    setSaved(false)
    setError(null)
    setRows((current) =>
      current.map((row) => (row.key === key ? { ...row, ...patch } : row)),
    )
  }

  const removeRow = (key: string) => {
    setSaved(false)
    setError(null)
    setRows((current) => current.filter((row) => row.key !== key))
  }

  const save = async () => {
    setError(null)
    setSaved(false)

    if (
      rows.some(
        (row) =>
          !row.broker_id ||
          !row.portfolio_owner_id ||
          typeof row.quantity !== 'number' ||
          !Number.isFinite(row.quantity) ||
          row.quantity <= 0,
      )
    ) {
      setError('Every row needs a broker, owner, and quantity greater than zero.')
      return
    }

    const combinations = new Set(
      rows.map((row) => `${row.broker_id}:${row.portfolio_owner_id}`),
    )
    if (combinations.size !== rows.length) {
      setError('The same broker and owner combination can only appear once. Use separate rows for different brokers.')
      return
    }

    if (isOver) {
      setError(
        `Allocation exceeds the holding by ${formatQty(Math.abs(remainingQty))}. Reduce quantities so the total is at most ${formatQty(holding.quantity)}.`,
      )
      return
    }

    setSaving(true)
    const { error: saveError } = await saveHoldingAllocations(
      holding.symbol,
      rows.map((row) => ({
        broker_id: row.broker_id,
        portfolio_owner_id: row.portfolio_owner_id,
        quantity: Number(row.quantity),
      })),
    )
    setSaving(false)
    if (saveError) {
      setError(saveError)
      return
    }
    setSaved(true)
  }

  return (
    <Box>
      <Stack
        direction="row"
        justifyContent="space-between"
        alignItems="center"
        gap={1}
        sx={{ mb: 1 }}
      >
        <Box>
          <Typography variant="subtitle2">Current holding allocation</Typography>
          <Typography variant="caption" color="text.secondary">
            Split this holding across brokers — e.g. 100 with AKD and 28 with JS. Click Add for each
            broker/owner pair.
          </Typography>
        </Box>
        <Button size="small" startIcon={<AddIcon />} onClick={addRow}>
          Add row
        </Button>
      </Stack>

      {error && (
        <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setError(null)}>
          {error}
        </Alert>
      )}
      {saved && (
        <Alert severity="success" sx={{ mb: 1.5 }} onClose={() => setSaved(false)}>
          Holding allocation saved
          {!isBalanced && remainingQty > 0
            ? ` (${formatQty(remainingQty)} still unallocated — add another row anytime).`
            : '.'}
        </Alert>
      )}

      <Stack direction="row" spacing={1} sx={{ mb: 1.5 }} flexWrap="wrap" useFlexGap>
        <Chip size="small" label={`Holding ${formatQty(holding.quantity)}`} />
        <Chip size="small" label={`Allocated ${formatQty(allocatedQty)}`} />
        <Chip
          size="small"
          color={isBalanced ? 'success' : isOver ? 'error' : 'warning'}
          label={
            isBalanced
              ? 'Fully allocated'
              : isOver
                ? `${formatQty(Math.abs(remainingQty))} over`
                : `${formatQty(remainingQty)} unallocated`
          }
        />
      </Stack>

      {rows.length === 0 ? (
        <Alert severity="info">
          No allocation yet. Add a row for each broker (and owner) that holds part of this position.
        </Alert>
      ) : (
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Broker</TableCell>
              <TableCell>Owner</TableCell>
              <TableCell align="right">Quantity</TableCell>
              <TableCell width={44} />
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.key}>
                <TableCell sx={{ pl: 0, pr: 0.5 }}>
                  <FormControl size="small" fullWidth>
                    <InputLabel>Broker</InputLabel>
                    <Select
                      label="Broker"
                      value={row.broker_id}
                      onChange={(event) =>
                        updateRow(row.key, { broker_id: event.target.value })
                      }
                    >
                      {brokers.map((broker) => (
                        <MenuItem key={broker.id} value={broker.id}>
                          {broker.name}
                          {!broker.is_active ? ' (inactive)' : ''}
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                </TableCell>
                <TableCell sx={{ px: 0.5 }}>
                  <FormControl size="small" fullWidth>
                    <InputLabel>Owner</InputLabel>
                    <Select
                      label="Owner"
                      value={row.portfolio_owner_id}
                      onChange={(event) =>
                        updateRow(row.key, {
                          portfolio_owner_id: event.target.value,
                        })
                      }
                    >
                      {portfolioOwners.map((owner) => (
                        <MenuItem key={owner.id} value={owner.id}>
                          {owner.name}
                          {!owner.is_active ? ' (inactive)' : ''}
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                </TableCell>
                <TableCell sx={{ px: 0.5 }}>
                  <TextField
                    size="small"
                    type="number"
                    value={row.quantity}
                    inputProps={{ min: 0.0001, step: 1 }}
                    onChange={(event) =>
                      updateRow(row.key, {
                        quantity:
                          event.target.value === '' ? '' : Number(event.target.value),
                      })
                    }
                  />
                </TableCell>
                <TableCell sx={{ pr: 0 }}>
                  <IconButton size="small" color="error" onClick={() => removeRow(row.key)}>
                    <DeleteOutlineIcon fontSize="small" />
                  </IconButton>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <Stack direction="row" spacing={1} sx={{ mt: 1.5 }} alignItems="center">
        <Button
          variant="contained"
          size="small"
          disabled={saving || brokers.length === 0 || portfolioOwners.length === 0 || isOver}
          onClick={save}
        >
          {saving ? 'Saving…' : 'Save allocation'}
        </Button>
        {!isBalanced && remainingQty > 0 && rows.length > 0 && (
          <Button size="small" onClick={addRow}>
            Add remaining {formatQty(remainingQty)}
          </Button>
        )}
      </Stack>
      {(brokers.length === 0 || portfolioOwners.length === 0) && (
        <Typography variant="caption" color="error" display="block" sx={{ mt: 1 }}>
          Create at least one broker and portfolio owner before assigning quantities.
        </Typography>
      )}
    </Box>
  )
}
