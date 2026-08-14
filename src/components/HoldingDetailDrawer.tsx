import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  Alert,
  Box,
  Button,
  Chip,
  Divider,
  Drawer,
  FormControl,
  IconButton,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  Tab,
  Tabs,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material'
import CloseIcon from '@mui/icons-material/Close'
import EditIcon from '@mui/icons-material/Edit'
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline'
import { usePortfolioContext } from '../context/PortfolioContext'
import { HoldingAllocationEditor } from './HoldingAllocationEditor'
import { HoldingClosingPriceChart } from './HoldingClosingPriceChart'
import { HoldingDividendsPanel } from './HoldingDividendsPanel'
import { HoldingSectorEditor } from './HoldingSectorEditor'
import { PurchaseTrajectoryChart } from './PurchaseTrajectoryChart'
import { brokerName, ownerName, summarizeByParty, transactionsForSymbol } from '../lib/parties'
import { formatPkr, formatQty, userTransactionFees } from '../lib/portfolio'
import type { Holding, Transaction, TransactionType } from '../types'

interface Props {
  holding: Holding | null
  open: boolean
  onClose: () => void
}

type DrawerTab = 'general' | 'allocations' | 'transactions' | 'dividends'

function TabPanel({
  value,
  active,
  children,
}: {
  value: DrawerTab
  active: DrawerTab
  children: ReactNode
}) {
  if (value !== active) return null
  return <Box sx={{ pt: 2 }}>{children}</Box>
}

function StatBlock({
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
        minWidth: 120,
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

export function HoldingDetailDrawer({ holding, open, onClose }: Props) {
  const {
    transactions,
    brokers,
    portfolioOwners,
    updateTransaction,
    deleteTransaction,
  } = usePortfolioContext()

  const [tab, setTab] = useState<DrawerTab>('general')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [draft, setDraft] = useState<Partial<Transaction>>({})

  useEffect(() => {
    if (open) {
      setTab('general')
      setEditingId(null)
      setError(null)
    }
  }, [open, holding?.symbol])

  const symbolTxs = useMemo(
    () => (holding ? transactionsForSymbol(transactions, holding.symbol) : []),
    [holding, transactions],
  )

  const brokerSummary = useMemo(
    () => summarizeByParty(symbolTxs, 'broker_id', (id) => brokerName(brokers, id)),
    [symbolTxs, brokers],
  )

  const ownerSummary = useMemo(
    () => summarizeByParty(symbolTxs, 'portfolio_owner_id', (id) => ownerName(portfolioOwners, id)),
    [symbolTxs, portfolioOwners],
  )

  const returnPct =
    holding && holding.costBasis > 0 ? (holding.unrealizedPnl / holding.costBasis) * 100 : 0

  const startEdit = (tx: Transaction) => {
    setEditingId(tx.id)
    setError(null)
    setDraft({
      type: tx.type,
      quantity: tx.quantity,
      price_per_share: tx.price_per_share,
      fees: tx.fees,
      trade_date: tx.trade_date,
      notes: tx.notes,
      broker_id: tx.broker_id ?? null,
      portfolio_owner_id: tx.portfolio_owner_id ?? null,
    })
  }

  const saveEdit = async () => {
    if (!editingId) return
    setSaving(true)
    setError(null)
    const { error: updateError } = await updateTransaction(editingId, {
      type: draft.type as TransactionType,
      quantity: Number(draft.quantity),
      price_per_share: Number(draft.price_per_share),
      fees: Number(draft.fees ?? 0),
      trade_date: draft.trade_date as string,
      notes: draft.notes ?? null,
      broker_id: draft.broker_id || null,
      portfolio_owner_id: draft.portfolio_owner_id || null,
    })
    setSaving(false)
    if (updateError) {
      setError(updateError)
      return
    }
    setEditingId(null)
  }

  const removeTx = async (id: string) => {
    if (!confirm('Delete this transaction? Holdings will recalculate.')) return
    setSaving(true)
    const { error: deleteError } = await deleteTransaction(id)
    setSaving(false)
    if (deleteError) setError(deleteError)
    if (editingId === id) setEditingId(null)
  }

  return (
    <Drawer
      anchor="right"
      open={open}
      onClose={onClose}
      PaperProps={{ sx: { width: { xs: '100%', sm: 520, md: 640 } } }}
    >
      <Box sx={{ p: 2.5, display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between' }}>
        <Box>
          <Typography variant="h6">{holding?.symbol ?? 'Holding'}</Typography>
          {holding && (
            <Typography variant="body2" color="text.secondary">
              {formatQty(holding.quantity)} shares · {formatPkr(holding.marketValue)} · P&L{' '}
              {formatPkr(holding.unrealizedPnl)}
            </Typography>
          )}
        </Box>
        <IconButton onClick={onClose} size="small">
          <CloseIcon />
        </IconButton>
      </Box>

      <Divider />

      <Tabs
        value={tab}
        onChange={(_, value: DrawerTab) => setTab(value)}
        variant="scrollable"
        scrollButtons="auto"
        sx={{ px: 1, borderBottom: 1, borderColor: 'divider', minHeight: 44 }}
      >
        <Tab label="General" value="general" sx={{ minHeight: 44, textTransform: 'none' }} />
        <Tab label="Allocations" value="allocations" sx={{ minHeight: 44, textTransform: 'none' }} />
        <Tab label="Transactions" value="transactions" sx={{ minHeight: 44, textTransform: 'none' }} />
        <Tab label="Dividends" value="dividends" sx={{ minHeight: 44, textTransform: 'none' }} />
      </Tabs>

      <Box sx={{ p: 2.5, pt: 0, overflow: 'auto', flex: 1 }}>
        {error && (
          <Alert severity="error" sx={{ mt: 2, mb: 0 }} onClose={() => setError(null)}>
            {error}
          </Alert>
        )}

        {holding && (
          <>
            <TabPanel value="general" active={tab}>
              <Stack spacing={2.5}>
                <HoldingSectorEditor holding={holding} />

                <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                  <StatBlock label="Invested (cost)" value={formatPkr(holding.costBasis)} />
                  <StatBlock label="Market value" value={formatPkr(holding.marketValue)} />
                  <StatBlock
                    label="Unrealized P&L"
                    value={`${formatPkr(holding.unrealizedPnl)} (${returnPct >= 0 ? '+' : ''}${returnPct.toFixed(1)}%)`}
                    tone={holding.unrealizedPnl >= 0 ? 'success' : 'error'}
                  />
                  <StatBlock label="Avg cost / share" value={formatPkr(holding.avgCost)} />
                  <StatBlock label="Quantity" value={formatQty(holding.quantity)} />
                  <StatBlock
                    label="Portfolio weight"
                    value={`${holding.portfolioWeight.toFixed(2)}%`}
                  />
                </Stack>

                <PurchaseTrajectoryChart
                  transactions={symbolTxs}
                  currentPrice={holding.currentPrice}
                />

                <HoldingClosingPriceChart
                  symbol={holding.symbol}
                  transactions={symbolTxs}
                />
              </Stack>
            </TabPanel>

            <TabPanel value="allocations" active={tab}>
              <HoldingAllocationEditor holding={holding} />
            </TabPanel>

            <TabPanel value="transactions" active={tab}>
              <Typography variant="subtitle2" sx={{ mb: 1 }}>
                Historical trades by broker
              </Typography>
              <Table size="small" sx={{ mb: 3 }}>
                <TableHead>
                  <TableRow>
                    <TableCell>Broker</TableCell>
                    <TableCell align="right">Net qty</TableCell>
                    <TableCell align="right">Trades</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {brokerSummary.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={3}>No trades</TableCell>
                    </TableRow>
                  ) : (
                    brokerSummary.map((row) => (
                      <TableRow key={row.id ?? 'none'}>
                        <TableCell>{row.name}</TableCell>
                        <TableCell align="right">{formatQty(row.netQty)}</TableCell>
                        <TableCell align="right">{row.tradeCount}</TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>

              <Typography variant="subtitle2" sx={{ mb: 1 }}>
                Historical trades by owner
              </Typography>
              <Table size="small" sx={{ mb: 3 }}>
                <TableHead>
                  <TableRow>
                    <TableCell>Owner</TableCell>
                    <TableCell align="right">Net qty</TableCell>
                    <TableCell align="right">Trades</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {ownerSummary.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={3}>No trades</TableCell>
                    </TableRow>
                  ) : (
                    ownerSummary.map((row) => (
                      <TableRow key={row.id ?? 'none'}>
                        <TableCell>{row.name}</TableCell>
                        <TableCell align="right">{formatQty(row.netQty)}</TableCell>
                        <TableCell align="right">{row.tradeCount}</TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>

              <Typography variant="subtitle2" sx={{ mb: 1 }}>
                Transaction log
              </Typography>
              <Stack spacing={1.5}>
                {symbolTxs.length === 0 && (
                  <Typography variant="body2" color="text.secondary">
                    No transactions for this symbol.
                  </Typography>
                )}
                {symbolTxs.map((tx) => {
                  const editing = editingId === tx.id
                  const total = tx.quantity * tx.price_per_share + userTransactionFees(tx)
                  return (
                    <Box
                      key={tx.id}
                      sx={{
                        border: '1px solid',
                        borderColor: 'divider',
                        borderRadius: 2,
                        p: 1.5,
                        bgcolor: 'background.paper',
                      }}
                    >
                      {editing ? (
                        <Stack spacing={1.5}>
                          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                            <FormControl size="small" fullWidth>
                              <InputLabel>Type</InputLabel>
                              <Select
                                label="Type"
                                value={draft.type ?? 'buy'}
                                onChange={(e) =>
                                  setDraft((d) => ({ ...d, type: e.target.value as TransactionType }))
                                }
                              >
                                <MenuItem value="buy">Buy</MenuItem>
                                <MenuItem value="sell">Sell</MenuItem>
                              </Select>
                            </FormControl>
                            <TextField
                              size="small"
                              label="Qty"
                              type="number"
                              fullWidth
                              value={draft.quantity ?? ''}
                              onChange={(e) =>
                                setDraft((d) => ({ ...d, quantity: Number(e.target.value) }))
                              }
                            />
                            <TextField
                              size="small"
                              label="Price"
                              type="number"
                              fullWidth
                              value={draft.price_per_share ?? ''}
                              onChange={(e) =>
                                setDraft((d) => ({
                                  ...d,
                                  price_per_share: Number(e.target.value),
                                }))
                              }
                            />
                          </Stack>
                          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                            <TextField
                              size="small"
                              label="Fees"
                              type="number"
                              fullWidth
                              value={draft.fees ?? 0}
                              onChange={(e) =>
                                setDraft((d) => ({ ...d, fees: Number(e.target.value) }))
                              }
                            />
                            <TextField
                              size="small"
                              label="Date"
                              type="date"
                              fullWidth
                              InputLabelProps={{ shrink: true }}
                              value={draft.trade_date ?? ''}
                              onChange={(e) =>
                                setDraft((d) => ({ ...d, trade_date: e.target.value }))
                              }
                            />
                          </Stack>
                          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                            <FormControl size="small" fullWidth>
                              <InputLabel>Broker</InputLabel>
                              <Select
                                label="Broker"
                                value={draft.broker_id ?? ''}
                                onChange={(e) =>
                                  setDraft((d) => ({ ...d, broker_id: e.target.value || null }))
                                }
                              >
                                <MenuItem value="">Unassigned</MenuItem>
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
                                value={draft.portfolio_owner_id ?? ''}
                                onChange={(e) =>
                                  setDraft((d) => ({
                                    ...d,
                                    portfolio_owner_id: e.target.value || null,
                                  }))
                                }
                              >
                                <MenuItem value="">Unassigned</MenuItem>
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
                            value={draft.notes ?? ''}
                            onChange={(e) => setDraft((d) => ({ ...d, notes: e.target.value }))}
                          />
                          <Stack direction="row" spacing={1}>
                            <Button
                              variant="contained"
                              size="small"
                              disabled={saving}
                              onClick={saveEdit}
                            >
                              Save
                            </Button>
                            <Button size="small" onClick={() => setEditingId(null)}>
                              Cancel
                            </Button>
                          </Stack>
                        </Stack>
                      ) : (
                        <Stack
                          direction="row"
                          justifyContent="space-between"
                          alignItems="flex-start"
                          gap={1}
                        >
                          <Box>
                            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
                              <Chip
                                size="small"
                                label={tx.type.toUpperCase()}
                                color={tx.type === 'buy' ? 'success' : 'error'}
                                variant="outlined"
                              />
                              <Typography variant="body2" fontWeight={600}>
                                {formatQty(tx.quantity)} @ {formatPkr(tx.price_per_share)}
                              </Typography>
                              <Typography variant="caption" color="text.secondary">
                                {tx.trade_date}
                              </Typography>
                            </Stack>
                            <Typography
                              variant="caption"
                              color="text.secondary"
                              display="block"
                              sx={{ mt: 0.5 }}
                            >
                              {brokerName(brokers, tx.broker_id)} ·{' '}
                              {ownerName(portfolioOwners, tx.portfolio_owner_id)} ·{' '}
                              {formatPkr(total)}
                            </Typography>
                          </Box>
                          <Stack direction="row">
                            <IconButton
                              size="small"
                              onClick={() => startEdit(tx)}
                              disabled={saving}
                            >
                              <EditIcon fontSize="small" />
                            </IconButton>
                            <IconButton
                              size="small"
                              color="error"
                              onClick={() => removeTx(tx.id)}
                              disabled={saving}
                            >
                              <DeleteOutlineIcon fontSize="small" />
                            </IconButton>
                          </Stack>
                        </Stack>
                      )}
                    </Box>
                  )
                })}
              </Stack>
            </TabPanel>

            <TabPanel value="dividends" active={tab}>
              <HoldingDividendsPanel holding={holding} />
            </TabPanel>
          </>
        )}
      </Box>
    </Drawer>
  )
}
