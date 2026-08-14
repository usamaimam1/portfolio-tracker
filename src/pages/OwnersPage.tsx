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
import { usePortfolioContext } from '../context/PortfolioContext'
import type { PortfolioOwner } from '../types'

export function OwnersPage() {
  const { portfolioOwners, loading, upsertPortfolioOwner, deletePortfolioOwner } =
    usePortfolioContext()
  const [name, setName] = useState('')
  const [relationship, setRelationship] = useState('')
  const [notes, setNotes] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const handleSave = async () => {
    if (!name.trim()) {
      setError('Owner name is required.')
      return
    }
    setSaving(true)
    setError(null)
    const { error: upsertError } = await upsertPortfolioOwner({
      name: name.trim(),
      relationship: relationship || null,
      notes: notes || null,
    })
    setSaving(false)
    if (upsertError) {
      setError(upsertError)
      return
    }
    setName('')
    setRelationship('')
    setNotes('')
  }

  const toggleActive = async (owner: PortfolioOwner) => {
    await upsertPortfolioOwner({ ...owner, is_active: !owner.is_active })
  }

  if (loading) return <Typography color="text.secondary">Loading…</Typography>

  return (
    <Stack spacing={3}>
      <Box>
        <Typography variant="h5">Portfolio owners</Typography>
        <Typography variant="body2" color="text.secondary">
          People whose portfolios you manage. Tag each trade (and planner context) to an owner.
        </Typography>
      </Box>

      {error && <Alert severity="error">{error}</Alert>}

      <Card>
        <CardContent>
          <Typography variant="subtitle1" sx={{ mb: 2 }}>
            Add owner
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
              label="Relationship"
              placeholder="Self, spouse, client…"
              fullWidth
              value={relationship}
              onChange={(e) => setRelationship(e.target.value)}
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
                <TableCell>Relationship</TableCell>
                <TableCell>Notes</TableCell>
                <TableCell>Status</TableCell>
                <TableCell align="right">Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {portfolioOwners.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5}>
                    <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>
                      No portfolio owners yet.
                    </Typography>
                  </TableCell>
                </TableRow>
              ) : (
                portfolioOwners.map((o) => (
                  <TableRow key={o.id} hover>
                    <TableCell>
                      <Typography fontWeight={600}>{o.name}</Typography>
                    </TableCell>
                    <TableCell>{o.relationship || '—'}</TableCell>
                    <TableCell>{o.notes || '—'}</TableCell>
                    <TableCell>
                      <Chip
                        size="small"
                        label={o.is_active ? 'Active' : 'Inactive'}
                        color={o.is_active ? 'success' : 'default'}
                        onClick={() => toggleActive(o)}
                      />
                    </TableCell>
                    <TableCell align="right">
                      <IconButton
                        color="error"
                        size="small"
                        onClick={() => {
                          if (confirm(`Delete owner ${o.name}?`)) deletePortfolioOwner(o.id)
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
