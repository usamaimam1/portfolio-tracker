import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Box, List, ListItemButton, Paper, TextField, Typography } from '@mui/material'
import { formatPrice } from '../lib/portfolio'

export interface SymbolOption {
  symbol: string
  name: string
  price: number
  shariahCompliant: boolean
}

interface SymbolComboboxProps {
  options: SymbolOption[]
  value: string
  onChange: (symbol: string, option: SymbolOption | null) => void
  disabled?: boolean
  placeholder?: string
  label?: string
  required?: boolean
  size?: 'small' | 'medium'
}

export function SymbolCombobox({
  options,
  value,
  onChange,
  disabled,
  placeholder = 'Search by symbol or name…',
  label = 'Symbol',
  required = false,
  size = 'medium',
}: SymbolComboboxProps) {
  const listId = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [highlight, setHighlight] = useState(0)

  const selected = options.find((o) => o.symbol === value) ?? null

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return options
    return options.filter((o) => {
      const symbol = o.symbol.toLowerCase()
      const name = o.name.toLowerCase()
      return (
        symbol.includes(q) ||
        name.includes(q) ||
        name.split(/\s+/).some((word) => word.startsWith(q))
      )
    })
  }, [options, query])

  useEffect(() => {
    setHighlight(0)
  }, [query, open])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [open])

  const pick = (option: SymbolOption) => {
    onChange(option.symbol, option)
    setQuery('')
    setOpen(false)
  }

  const display = open ? query : selected ? `${selected.symbol} — ${selected.name}` : query

  return (
    <Box ref={rootRef} sx={{ position: 'relative', width: '100%', minWidth: 0 }}>
      <TextField
        fullWidth
        size={size}
        label={label}
        required={required}
        disabled={disabled}
        placeholder={placeholder}
        value={display}
        onChange={(e) => {
          setQuery(e.target.value)
          setOpen(true)
          if (value) onChange('', null)
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (!open) return
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            setHighlight((h) => Math.min(h + 1, Math.max(filtered.length - 1, 0)))
          } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            setHighlight((h) => Math.max(h - 1, 0))
          } else if (e.key === 'Enter' && filtered[highlight]) {
            e.preventDefault()
            pick(filtered[highlight])
          } else if (e.key === 'Escape') {
            setOpen(false)
          }
        }}
        inputProps={{ role: 'combobox', 'aria-expanded': open, 'aria-controls': listId }}
        InputLabelProps={{ shrink: open || Boolean(display) || undefined }}
      />
      {open && (
        <Paper
          id={listId}
          elevation={8}
          sx={{
            position: 'absolute',
            zIndex: 30,
            left: 0,
            right: 0,
            mt: 0.5,
            minWidth: 280,
            maxHeight: 280,
            overflow: 'auto',
          }}
        >
          <List dense disablePadding>
            {filtered.length === 0 ? (
              <Box sx={{ px: 2, py: 1.5 }}>
                <Typography variant="body2" color="text.secondary">
                  No matches
                </Typography>
              </Box>
            ) : (
              filtered.slice(0, 50).map((o, i) => (
                <ListItemButton
                  key={o.symbol}
                  selected={i === highlight}
                  onMouseEnter={() => setHighlight(i)}
                  onClick={() => pick(o)}
                >
                  <Box sx={{ width: '100%' }}>
                    <Typography fontWeight={600}>{o.symbol}</Typography>
                    <Typography variant="caption" color="text.secondary">
                      {o.name} · {formatPrice(o.price)}
                    </Typography>
                  </Box>
                </ListItemButton>
              ))
            )}
          </List>
        </Paper>
      )}
    </Box>
  )
}
