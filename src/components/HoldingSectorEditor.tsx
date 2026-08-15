import { useEffect, useState } from 'react'
import {
  Alert,
  Button,
  FormControl,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  Typography,
} from '@mui/material'
import { EntityLabel, SectorIcon } from './EntityIcon'
import { usePortfolioContext } from '../context/PortfolioContext'
import { normalizeSymbol } from '../lib/portfolio'
import { INVESTMENT_SECTORS } from '../lib/sectors'
import type { Holding } from '../types'

export function HoldingSectorEditor({ holding }: { holding: Holding }) {
  const { holdingSectors, setHoldingSector } = usePortfolioContext()

  const currentSector =
    holdingSectors.find((row) => normalizeSymbol(row.symbol) === normalizeSymbol(holding.symbol))
      ?.sector ?? ''

  const [sector, setSector] = useState(currentSector)
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setSector(currentSector)
    setMsg(null)
    setError(null)
  }, [currentSector, holding.symbol])

  const save = async () => {
    setSaving(true)
    setError(null)
    setMsg(null)
    const { error: saveError } = await setHoldingSector(holding.symbol, sector || null)
    setSaving(false)
    if (saveError) setError(saveError)
    else setMsg(sector ? 'Sector saved.' : 'Sector cleared.')
  }

  return (
    <Stack spacing={1}>
      <Typography variant="subtitle2">Investment sector</Typography>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
        <FormControl size="small" fullWidth>
          <InputLabel>Sector</InputLabel>
          <Select
            label="Sector"
            value={sector}
            onChange={(event) => {
              setSector(event.target.value)
              setMsg(null)
            }}
            renderValue={(value) =>
              value ? (
                <EntityLabel icon={<SectorIcon sector={value} />} primary={value} />
              ) : (
                'Unassigned'
              )
            }
          >
            <MenuItem value="">
              <EntityLabel icon={<SectorIcon sector={null} />} primary="Unassigned" />
            </MenuItem>
            {INVESTMENT_SECTORS.map((name) => (
              <MenuItem key={name} value={name}>
                <EntityLabel icon={<SectorIcon sector={name} />} primary={name} />
              </MenuItem>
            ))}
          </Select>
        </FormControl>
        <Button
          variant="outlined"
          size="small"
          disabled={saving || sector === currentSector}
          onClick={save}
          sx={{ minWidth: 100 }}
        >
          {saving ? 'Saving…' : 'Save'}
        </Button>
      </Stack>
      {error && (
        <Alert severity="error" onClose={() => setError(null)}>
          {error}
        </Alert>
      )}
      {msg && (
        <Alert severity="success" onClose={() => setMsg(null)}>
          {msg}
        </Alert>
      )}
    </Stack>
  )
}
