import { useCallback, useEffect, useMemo, useState } from 'react'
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
import {
  cannotStart,
  evaluateTest,
  TOP,
  type CurrentQuote,
  type ForwardTest,
  type TestEntry,
} from '../lib/forward-test'
import {
  loadFairValues,
  loadForwardTests,
  loadRuleStances,
  saveForwardTest,
  type RuleStance,
} from '../lib/forward-test-api'
import type { IndexLevel } from '../lib/index-levels'
import { loadIndexLevels } from '../lib/index-levels-api'
import { karachiDate, normalizeSymbol } from '../lib/portfolio'
import { rankCompanies, RANKING_METHOD, type CompanyFigures } from '../lib/ranking'
import type { StockPrice } from '../types'

const percent = (value: number) => {
  const rounded = Number(value.toFixed(1)) || 0
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)}%`
}

interface Loaded {
  tests: ForwardTest[]
  stances: RuleStance[]
  fairValues: Map<string, number>
  levels: IndexLevel[]
}

/** Saves the Shariah-compliant ranking and shows how earlier ones have done since. */
export function ForwardTestCard({
  userId,
  companies,
  prices,
}: {
  userId: string
  companies: CompanyFigures[]
  prices: StockPrice[]
}) {
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [today] = useState(() => karachiDate(new Date().toISOString()))

  const load = useCallback(async () => {
    const [tests, stances, fairValues, levels] = await Promise.all([
      loadForwardTests(),
      loadRuleStances(),
      loadFairValues(),
      loadIndexLevels('KMI30'),
    ])
    setError(tests.error ?? stances.error ?? fairValues.error ?? levels.error)
    setLoaded({
      tests: tests.tests,
      stances: stances.rows,
      fairValues: fairValues.values,
      levels: levels.levels,
    })
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- state is set after the fetch
    void load()
  }, [load])

  const quotes = useMemo(() => {
    const shares = new Map(companies.map((row) => [row.symbol, row.shares]))
    return new Map<string, CurrentQuote>(
      prices
        .filter((row) => Number(row.price) > 0)
        .map((row) => {
          const symbol = normalizeSymbol(row.symbol)
          return [
            symbol,
            {
              price: Number(row.price),
              date: karachiDate(row.updated_at),
              shares: shares.get(symbol) ?? null,
            },
          ]
        }),
    )
  }, [companies, prices])

  const entries = useMemo(() => {
    const stances = new Map(loaded?.stances.map((row) => [row.symbol, row]))
    const compliant = companies.filter((row) => row.shariahCompliant)
    const ranks = new Map(rankCompanies(compliant).ranked.map((row) => [row.symbol, row]))
    return compliant.flatMap((row): TestEntry[] => {
      const ranked = ranks.get(row.symbol)
      const stance = stances.get(row.symbol)
      if (!row.price || (!ranked && !stance)) return []
      return [
        {
          symbol: row.symbol,
          rank: ranked?.rank ?? null,
          score: ranked ? Number(ranked.score.toFixed(2)) : null,
          price: row.price,
          shares: row.shares,
          stance: stance?.stance ?? null,
          confidence: stance?.confidence ?? null,
          fairValue: loaded?.fairValues.get(row.symbol) ?? null,
        },
      ]
    })
  }, [companies, loaded])

  if (!loaded) return null

  const blocked = error ?? cannotStart(entries, quotes, loaded.tests, today)

  async function start() {
    const startedOn = quotes.get(entries.find((row) => row.rank !== null)!.symbol)!.date
    setSaving(true)
    const failure = await saveForwardTest(userId, { startedOn, method: RANKING_METHOD, entries })
    if (failure) setError(failure)
    else await load()
    setSaving(false)
  }

  return (
    <Card>
      <CardContent>
        <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" gap={2}>
          <Box>
            <Typography variant="subtitle1">Is this ranking any good?</Typography>
            <Typography variant="body2" color="text.secondary">
              Save the Shariah-compliant ranking and see how it does from that day on. The test is
              whether the top {TOP}, bought in equal amounts and held for a year, beat the average
              ranked company. Saved rankings cannot be changed here.
            </Typography>
          </Box>
          <Box sx={{ flexShrink: 0 }}>
            <Button
              variant="outlined"
              disabled={saving || blocked !== null}
              onClick={() => void start()}
            >
              Save this ranking
            </Button>
          </Box>
        </Stack>
        {error && (
          <Alert severity="error" sx={{ mt: 2 }}>
            {error}
          </Alert>
        )}
        {!error && blocked && (
          <Typography variant="caption" color="text.secondary">
            {blocked}
          </Typography>
        )}
        {loaded.tests.map((test) => (
          <TestResultView
            key={test.startedOn}
            test={test}
            quotes={quotes}
            levels={loaded.levels}
          />
        ))}
      </CardContent>
    </Card>
  )
}

function TestResultView({
  test,
  quotes,
  levels,
}: {
  test: ForwardTest
  quotes: Map<string, CurrentQuote>
  levels: IndexLevel[]
}) {
  const result = useMemo(() => evaluateTest(test, quotes, levels), [test, quotes, levels])
  const groups = [result.top, result.all, result.bottom, ...result.stances].filter(
    (group) => group !== null,
  )
  const started = result.days > 0

  return (
    <Box sx={{ mt: 3 }}>
      <Typography variant="subtitle2">
        Saved {test.startedOn}
        {started && ` · ${result.days} days to ${result.end}`}
      </Typography>
      {!started && (
        <Typography variant="body2" color="text.secondary">
          Results appear after the next price sync on a later day.
        </Typography>
      )}
      {started && result.lead !== null && (
        <Typography variant="body2" color="text.secondary">
          The top {TOP} are {Math.abs(result.lead).toFixed(1)} points{' '}
          {result.lead >= 0 ? 'ahead of' : 'behind'} the average ranked company.{' '}
          {!result.finished && 'Before a full year this is mostly luck.'}
          {result.finished && 'One start date is weak evidence; look for the same in others.'}
        </Typography>
      )}
      <TableContainer>
        <Table size="small" sx={{ mt: 1 }}>
          <TableHead>
            <TableRow>
              <TableCell>Group</TableCell>
              <TableCell>Companies</TableCell>
              <TableCell align="right">Price change</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {groups.map((group) => (
              <TableRow key={group.label}>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{group.label}</TableCell>
                <TableCell>
                  <Typography variant="caption" color="text.secondary">
                    {group.symbols.length > TOP
                      ? `${group.symbols.length} companies`
                      : group.symbols.join(', ')}
                  </Typography>
                </TableCell>
                <TableCell align="right">{started ? percent(group.returnPct) : '—'}</TableCell>
              </TableRow>
            ))}
            <TableRow>
              <TableCell>KMI-30</TableCell>
              <TableCell>
                <Typography variant="caption" color="text.secondary">
                  {result.index
                    ? `Includes dividends · levels from ${result.index.from} to ${result.index.to}`
                    : 'No KMI-30 level near these dates. Upload a newer file on the scoreboard page.'}
                </Typography>
              </TableCell>
              <TableCell align="right">
                {started && result.index ? percent(result.index.returnPct) : '—'}
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </TableContainer>
      <Typography variant="caption" color="text.secondary">
        Company figures leave out dividends and trading costs, so they look worse than KMI-30 by
        roughly the dividends paid.
      </Typography>
      {result.stale.length > 0 && (
        <Alert severity="info" sx={{ mt: 1 }}>
          No recent price for {result.stale.join(', ')}. They count at their last known price.
        </Alert>
      )}
      {result.check.length > 0 && (
        <Alert severity="warning" sx={{ mt: 1 }}>
          Check {result.check.join(', ')}: the share count changed or the price fell sharply. After a
          split or bonus issue, run the worker's stance update so the new share count is used.
          Shares sold for new money make the result look too good.
        </Alert>
      )}
    </Box>
  )
}
