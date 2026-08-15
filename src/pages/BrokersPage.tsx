import { useState } from 'react'
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  IconButton,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material'
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline'
import { BrokerIcon, EntityLabel } from '../components/EntityIcon'
import { usePortfolioContext } from '../context/PortfolioContext'
import type { Broker } from '../types'

export function BrokersPage() {
  const { brokers, loading, upsertBroker, deleteBroker } = usePortfolioContext()
  const [name, setName] = useState('')
  const [accountNumber, setAccountNumber] = useState('')
  const [notes, setNotes] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const handleSave = async () => {
    if (!name.trim()) {
      setError('Broker name is required.')
      return
    }
    setSaving(true)
    setError(null)
    const { error: upsertError } = await upsertBroker({
      name: name.trim(),
      account_number: accountNumber || null,
      notes: notes || null,
    })
    setSaving(false)
    if (upsertError) {
      setError(upsertError)
      return
    }
    setName('')
    setAccountNumber('')
    setNotes('')
  }

  const toggleActive = async (broker: Broker) => {
    await upsertBroker({ ...broker, is_active: !broker.is_active })
  }

  if (loading) return <Typography color="text.secondary">Loading…</Typography>

  return (
    <Stack spacing={3}>
      <Box>
        <Typography variant="h5">Brokers</Typography>
        <Typography variant="body2" color="text.secondary">
          Accounts you trade with. Transactions and CSV imports can be tagged to a broker and filtered.
        </Typography>
      </Box>

      {error && <Alert severity="error">{error}</Alert>}

      <Card>
        <CardContent>
          <Typography variant="subtitle1" sx={{ mb: 2 }}>
            Add broker
          </Typography>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
            <TextField
              label="Name"
              required
              fullWidth
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <TextField
              label="Account number"
              fullWidth
              value={accountNumber}
              onChange={(e) => setAccountNumber(e.target.value)}
            />
            <TextField
              label="Notes"
              fullWidth
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
            <Button variant="contained" onClick={handleSave} disabled={saving} sx={{ minWidth: 120 }}>
              {saving ? 'Saving…' : 'Add'}
            </Button>
          </Stack>
        </CardContent>
      </Card>

      <Card>
        <CardContent sx={{ p: 0, '&:last-child': { pb: 0 } }}>
          <Table>
            <TableHead>
              <TableRow>
                <TableCell>Name</TableCell>
                <TableCell>Account</TableCell>
                <TableCell>Notes</TableCell>
                <TableCell>Status</TableCell>
                <TableCell align="right">Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {brokers.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5}>
                    <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>
                      No brokers yet.
                    </Typography>
                  </TableCell>
                </TableRow>
              ) : (
                brokers.map((b) => (
                  <TableRow key={b.id} hover>
                    <TableCell>
                      <EntityLabel icon={<BrokerIcon name={b.name} />} primary={b.name} />
                    </TableCell>
                    <TableCell>{b.account_number || '—'}</TableCell>
                    <TableCell>{b.notes || '—'}</TableCell>
                    <TableCell>
                      <Chip
                        size="small"
                        label={b.is_active ? 'Active' : 'Inactive'}
                        color={b.is_active ? 'success' : 'default'}
                        onClick={() => toggleActive(b)}
                      />
                    </TableCell>
                    <TableCell align="right">
                      <IconButton
                        color="error"
                        size="small"
                        onClick={() => {
                          if (confirm(`Delete broker ${b.name}? Linked trades keep history with broker cleared.`)) {
                            deleteBroker(b.id)
                          }
                        }}
                      >
                        <DeleteOutlineIcon fontSize="small" />
                      </IconButton>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </Stack>
  )
}
