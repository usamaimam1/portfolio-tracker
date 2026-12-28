import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import UploadFileOutlinedIcon from '@mui/icons-material/UploadFileOutlined'
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material'
import { usePortfolioContext } from '../context/PortfolioContext'
import { parseIndexCsv, type IndexLevel } from '../lib/index-levels'
import { loadIndexLevels, saveIndexLevels } from '../lib/index-levels-api'
import {
  formatPct,
  formatPkr,
  normalizeSymbol,
  userTransactionFees,
} from '../lib/portfolio'
import {
  activeShare,
  buildScoreboard,
  requiredEdge,
  TARGET_POINTS,
  type ScoreboardResult,
} from '../lib/scoreboard'

const INDEX = 'KMI30'

const karachiDate = (timestamp: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date(timestamp))

// Rounded first, so a tiny loss does not show as "-0".
const rounded = (value: number, digits: number) => Number(value.toFixed(digits)) || 0
const signedPkr = (value: number) => {
  const rupees = rounded(value, 0)
  return `${rupees > 0 ? '+' : ''}${formatPkr(rupees)}`
}
const percent = (value: number | null) => (value === null ? '—' : formatPct(rounded(value, 1), 1))
const points = (value: number | null) =>
  value === null ? '—' : `${value > 0 ? '+' : ''}${value.toFixed(1)} points`
const toneOf = (value: number) => (value >= 0 ? 'success.main' : 'error.main')

function blockedMessage(result: ScoreboardResult): string | null {
  switch (result.status) {
    case 'no-trades':
      return 'Add your transactions to compare them with KMI-30.'
    case 'no-price':
      return `No price for ${result.symbols.join(', ')}. Sync prices first.`
    case 'old-prices':
      return `Prices are from ${result.priceDate}, before your last trade or dividend on ${result.lastFlow}. Sync prices first.`
    case 'missing-levels':
      return `KMI-30 levels are missing for ${result.days} day${result.days === 1 ? '' : 's'} between ${result.from} and ${result.to}. Upload a KMI-30 history file (CSV with Date and Close columns) that covers them.`
    case 'ready':
      return null
  }
}

export function ScoreboardPage() {
  const { user, loading, transactions, dividends, holdings, prices, constituentsByIndex } =
    usePortfolioContext()
  const fileRef = useRef<HTMLInputElement>(null)
  const [levels, setLevels] = useState<IndexLevel[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    const result = await loadIndexLevels(INDEX)
    setLevels(result.levels)
    if (result.error) setError(result.error)
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- state is set after the fetch
    void load()
  }, [load])

  const priceDates = useMemo(() => {
    const held = new Set(holdings.map((row) => row.symbol))
    return prices
      .filter((row) => held.has(normalizeSymbol(row.symbol)))
      .map((row) => karachiDate(row.updated_at))
      .sort()
  }, [holdings, prices])

  const result = useMemo(() => {
    if (!levels) return null
    const end = priceDates[priceDates.length - 1] ?? karachiDate(new Date().toISOString())
    return buildScoreboard({ transactions, dividends, holdings, levels, end })
  }, [transactions, dividends, holdings, levels, priceDates])

  const share = useMemo(
    () => activeShare(holdings, constituentsByIndex[INDEX] ?? []),
    [holdings, constituentsByIndex],
  )
  const edge = requiredEdge(share)
  const withoutFees = transactions.filter((tx) => userTransactionFees(tx) === 0).length

  const upload = async (file: File | null) => {
    if (fileRef.current) fileRef.current.value = ''
    if (!file || !user) return
    setError(null)
    setMessage(null)
    const parsed = parseIndexCsv(await file.text())
    if (parsed.error) {
      setError(parsed.error)
      return
    }
    setSaving(true)
    const saveError = await saveIndexLevels(user.id, INDEX, parsed.levels)
    setSaving(false)
    if (saveError) {
      setError(saveError)
      return
    }
    const { levels: saved } = parsed
    setMessage(
      `Saved ${saved.length} KMI-30 levels, ${saved[0].date} to ${saved[saved.length - 1].date}.`,
    )
    await load()
  }

  if (loading || !result) return <Typography color="text.secondary">Loading…</Typography>

  const blocked = blockedMessage(result)

  return (
    <Stack spacing={3}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" gap={2}>
        <Box>
          <Typography variant="h5">You against KMI-30</Typography>
          <Typography variant="body2" color="text.secondary">
            What you would have if every rupee you put in or took out had gone into KMI-30 on the
            same day.
          </Typography>
        </Box>
        <Button
          variant="contained"
          startIcon={<UploadFileOutlinedIcon />}
          disabled={saving}
          onClick={() => fileRef.current?.click()}
          sx={{ flexShrink: 0 }}
        >
          {saving ? 'Saving…' : 'Upload KMI-30 history'}
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept=".csv,text/csv"
          aria-label="KMI-30 history file"
          hidden
          onChange={(event) => void upload(event.target.files?.[0] ?? null)}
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
      {blocked && <Alert severity="info">{blocked}</Alert>}

      {result.status === 'ready' && (
        <>
          {result.levelDate !== result.end && (
            <Alert severity="warning">
              Your prices are from {result.end}, but the last KMI-30 level is from{' '}
              {result.levelDate}. Unless the market was closed in between, upload a newer file.
            </Alert>
          )}
          {priceDates[0] < result.end && (
            <Alert severity="warning">
              Some of your prices are older, from {priceDates[0]}. Sync prices to compare fairly.
            </Alert>
          )}
          {withoutFees > 0 && (
            <Alert severity="warning">
              {withoutFees} of {transactions.length} trades have no fees recorded, so your return
              looks slightly better than it was.
            </Alert>
          )}

          <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
            {[
              {
                label: 'Your return',
                value: percent(result.total.returnPct),
                note: `${formatPkr(result.total.value)} now, after dividends and costs`,
              },
              {
                label: 'KMI-30 return',
                value: percent(result.total.indexReturnPct),
                note: `${formatPkr(result.total.indexValue)} with the same money`,
              },
              {
                label: 'Ahead or behind',
                value: points(result.total.leadPoints),
                note: signedPkr(result.total.lead),
                color: toneOf(result.total.lead),
              },
              {
                label: 'Needed by now',
                value: points((TARGET_POINTS * result.days) / 365),
                note: `on the way to +${TARGET_POINTS} points a year`,
              },
            ].map((card) => (
              <Card key={card.label} sx={{ flex: 1 }}>
                <CardContent>
                  <Typography variant="overline" color="text.secondary">
                    {card.label}
                  </Typography>
                  <Typography variant="h6" color={card.color}>
                    {card.value}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {card.note}
                  </Typography>
                </CardContent>
              </Card>
            ))}
          </Stack>
          <Typography variant="body2" color="text.secondary">
            {result.start} to {result.end}, {result.days} days, not annualised. Returns are on the
            average money invested.
            {result.days < 365 && ' Less than a year says little about skill.'} KMI-30 has no
            trading costs or dividend tax, so this is a slightly hard test.
          </Typography>
        </>
      )}

      {share !== null && (
        <Card>
          <CardContent>
            <Typography variant="subtitle1">How different you are from KMI-30</Typography>
            <Typography variant="body2" color="text.secondary">
              {share.toFixed(0)}% of your portfolio is invested differently from the index.
              {edge !== null &&
                ` To beat it by ${TARGET_POINTS} points a year, what you hold more of must beat what you hold less of by about ${edge.toFixed(0)} points a year.`}
            </Typography>
          </CardContent>
        </Card>
      )}

      {result.status === 'ready' && (
        <Card>
          <CardContent>
            <Typography variant="subtitle1">Where the difference comes from</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
              Each holding against KMI-30 with the same money on the same days, including shares
              you have sold. Percentages are for what you still hold.
            </Typography>
            <TableContainer>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Symbol</TableCell>
                    <TableCell align="right">Value now</TableCell>
                    <TableCell align="right">In KMI-30 instead</TableCell>
                    <TableCell align="right">Difference</TableCell>
                    <TableCell align="right">Your return</TableCell>
                    <TableCell align="right">KMI-30 return</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {result.bySymbol.map((row) => (
                    <TableRow key={row.symbol}>
                      <TableCell>{row.symbol}</TableCell>
                      <TableCell align="right">{formatPkr(row.value)}</TableCell>
                      <TableCell align="right">{formatPkr(row.indexValue)}</TableCell>
                      <TableCell align="right" sx={{ color: toneOf(row.lead) }}>
                        {signedPkr(row.lead)}
                      </TableCell>
                      <TableCell align="right">
                        {percent(row.value > 0 ? row.returnPct : null)}
                      </TableCell>
                      <TableCell align="right">
                        {percent(row.value > 0 ? row.indexReturnPct : null)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </CardContent>
        </Card>
      )}
    </Stack>
  )
}
