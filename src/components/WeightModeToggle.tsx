import { ToggleButton, ToggleButtonGroup } from '@mui/material'
import type { WeightMode } from '../types'

export function WeightModeToggle({
  value,
  onChange,
}: {
  value: WeightMode
  onChange: (mode: WeightMode) => void
}) {
  return (
    <ToggleButtonGroup
      exclusive
      size="small"
      value={value}
      onChange={(_, next) => next && onChange(next)}
    >
      <ToggleButton value="actual">Actual</ToggleButton>
      <ToggleButton value="preferred">Preferred</ToggleButton>
    </ToggleButtonGroup>
  )
}
