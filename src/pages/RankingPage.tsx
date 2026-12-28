import { useEffect, useMemo, useState } from 'react'
import {
  Alert,
  Box,
  Card,
  CardContent,
  Chip,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material'
import { ForwardTestCard } from '../components/ForwardTestCard'
import { usePortfolioContext } from '../context/PortfolioContext'
import { buildPriceMap, normalizeSymbol, parseNum } from '../lib/portfolio'
import { rankCompanies } from '../lib/ranking'
import { loadCompanyReferences, type CompanyReference } from '../lib/ranking-api'

const MAX_PRICE_AGE_MS = 7 * 86_400_000
const position = (value: number | null) => (value === null ? '—' : value.toFixed(0))

export function RankingPage() {
  const { user, loading, prices, holdings, holdingSectors, constituentsByIndex } = usePortfolioContext()
  const [references, setReferences] = useState<CompanyReference[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [shariahOnly, setShariahOnly] = useState(true)
  const [openedAt] = useState(() => Date.now())

  useEffect(() => {
    void loadCompanyReferences().then((result) => {
      setReferences(result.rows)
      setError(result.error)
    })
  }, [])

  const priceMap = useMemo(() => buildPriceMap(prices), [prices])
  const indexWeights = useMemo(
    () =>
      new Map(
        (constituentsByIndex.KMI30 ?? []).map((row) => [
          normalizeSymbol(row.symbol),
          parseNum(row.weight_pct),
        ]),
      ),
    [constituentsByIndex],
  )
  const portfolioWeights = useMemo(
    () => new Map(holdings.map((row) => [row.symbol, row.portfolioWeight])),
    [holdings],
  )

  const companies = useMemo(() => {
    const sectors = new Map(
      holdingSectors.map((row) => [normalizeSymbol(row.symbol), row.sector]),
    )
    return (references ?? []).map((row) => {
      const price = priceMap.get(row.symbol)
      return {
        ...row,
        name: price?.name ?? row.symbol,
        sector: sectors.get(row.symbol) ?? null,
        price: price ? parseNum(price.price) : null,
        shariahCompliant: price?.shariah_compliant ?? false,
      }
    })
  }, [references, priceMap, holdingSectors])

  const ranking = useMemo(
    () => rankCompanies(companies.filter((row) => !shariahOnly || row.shariahCompliant)),
    [companies, shariahOnly],
  )

  const oldestPrice = useMemo(() => {
    const dates = ranking.ranked.flatMap((row) => priceMap.get(row.symbol)?.updated_at ?? [])
    return dates.sort()[0]
  }, [ranking, priceMap])

  // Shares that matter to you but have no figures would otherwise go unnoticed.
  const missing = useMemo(() => {
    const known = new Set((references ?? []).map((row) => row.symbol))
    return [...new Set([...indexWeights.keys(), ...portfolioWeights.keys()])]
      .filter((symbol) => !known.has(symbol))
      .sort()
  }, [references, indexWeights, portfolioWeights])

  if (loading || !references) return <Typography color="text.secondary">Loading…</Typography>

  const covered = ranking.ranked.reduce((sum, row) => sum + (indexWeights.get(row.symbol) ?? 0), 0)

  return (
    <Stack spacing={3}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" gap={2}>
        <Box>
          <Typography variant="h5">Company ranking</Typography>
          <Typography variant="body2" color="text.secondary">
            Companies compared with each other on value, profitability and growth, counted equally.
            100 is the best of the group, 0 the worst.
          </Typography>
        </Box>
        <ToggleButtonGroup
          size="small"
          exclusive
          value={shariahOnly}
          onChange={(_event, value: boolean | null) => value !== null && setShariahOnly(value)}
          sx={{ flexShrink: 0, alignSelf: 'flex-start' }}
        >
          <ToggleButton value={true}>Shariah-compliant</ToggleButton>
          <ToggleButton value={false}>All</ToggleButton>
        </ToggleButtonGroup>
      </Stack>

      {error && <Alert severity="error">{error}</Alert>}
      <Alert severity="warning">
        Not a buy or sell signal. This ranking has not been tested on past data, so nobody knows yet
        whether the top companies go on to beat the bottom ones.
      </Alert>
      {oldestPrice && openedAt - Date.parse(oldestPrice) > MAX_PRICE_AGE_MS && (
        <Alert severity="warning">
          Prices are from {oldestPrice.slice(0, 10)}. Sync prices before relying on the value
          column.
        </Alert>
      )}
      {missing.length > 0 && (
        <Alert severity="info">
          Ranked companies make up {covered.toFixed(0)}% of KMI-30. There are no company figures yet
          for these KMI-30 members or holdings: {missing.join(', ')}.
        </Alert>
      )}

      {user && <ForwardTestCard userId={user.id} companies={companies} prices={prices} />}

      <Card>
        <CardContent>
          <TableContainer>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Rank</TableCell>
                  <TableCell>Company</TableCell>
                  <TableCell align="right">Score</TableCell>
                  <TableCell align="right">Value</TableCell>
                  <TableCell align="right">Profitability</TableCell>
                  <TableCell align="right">Growth</TableCell>
                  <TableCell align="right">P/E</TableCell>
                  <TableCell align="right">Net margin</TableCell>
                  <TableCell align="right">Year</TableCell>
                  <TableCell align="right">You hold</TableCell>
                  <TableCell align="right">In KMI-30</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {ranking.ranked.map((row) => {
                  const held = portfolioWeights.get(row.symbol)
                  const inIndex = indexWeights.get(row.symbol)
                  return (
                    <TableRow key={row.symbol}>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>
                        {row.rank}
                        <Typography component="span" variant="caption" color="text.secondary">
                          {' '}
                          ({row.bestRank}–{row.worstRank})
                        </Typography>
                      </TableCell>
                      <TableCell>
                        <Typography variant="body2" fontWeight={600}>
                          {row.symbol}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          {row.sector ?? row.name}
                        </Typography>
                      </TableCell>
                      <TableCell align="right">
                        <Chip size="small" label={row.score.toFixed(0)} />
                      </TableCell>
                      <TableCell align="right">{position(row.parts.value)}</TableCell>
                      <TableCell align="right">{position(row.parts.profitability)}</TableCell>
                      <TableCell align="right">{position(row.parts.growth)}</TableCell>
                      <TableCell align="right">
                        {row.priceToEarnings === null ? 'loss' : row.priceToEarnings.toFixed(1)}
                      </TableCell>
                      <TableCell align="right">
                        {row.margin === null ? '—' : `${(row.margin * 100).toFixed(1)}%`}
                      </TableCell>
                      <TableCell align="right">{row.latestYear}</TableCell>
                      <TableCell align="right">{held ? `${held.toFixed(1)}%` : '—'}</TableCell>
                      <TableCell align="right">{inIndex ? `${inIndex.toFixed(1)}%` : '—'}</TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </TableContainer>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
            The range beside each rank is where it would fall if value, profitability or growth
            counted double. A wide range means the rank is mostly a matter of opinion.
          </Typography>
        </CardContent>
      </Card>

      <Card>
        <CardContent>
          <Typography variant="subtitle1">How to read this</Typography>
          <Typography component="ul" variant="body2" color="text.secondary" sx={{ pl: 2.5, m: 0 }}>
            <li>Value is profit against market value, for the latest year and the average year.</li>
            <li>
              Profitability is net margin over three years. It favours software and medicines over
              refineries and fuel retailers, whose margins are always thin. Banks and companies that
              earn mostly from businesses they part-own have none, and are scored on the other two.
            </li>
            <li>
              Growth is the change in profit and sales across the years on PSX. It includes growth
              from buying other companies.
            </li>
            <li>Only full years count, so recent quarters are not reflected.</li>
          </Typography>
          {ranking.unranked.length > 0 && (
            <>
              <Typography variant="subtitle1" sx={{ mt: 2 }}>
                Not ranked
              </Typography>
              {ranking.unranked.map((row) => (
                <Typography key={row.symbol} variant="body2" color="text.secondary">
                  {row.symbol}: {row.reason}
                </Typography>
              ))}
            </>
          )}
        </CardContent>
      </Card>
    </Stack>
  )
}
