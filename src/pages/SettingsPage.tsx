import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  FormControlLabel,
  Stack,
  Switch,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material'
import { usePortfolioContext } from '../context/PortfolioContext'
import { fetchAiRuns, ingestYoutube } from '../lib/ai-api'
import { indexLabel } from '../lib/index-labels'
import {
  computeCustomBucketMetrics,
  computeTopNIndexMetrics,
  getTopNSymbolsFromConstituents,
  shouldHoldCustomSymbol,
  type IndexPortfolioRule,
  type PortfolioSettings,
  type RestDistribution,
} from '../lib/portfolio-settings'
import type { BenchmarkIndex, Holding, IndexConstituent } from '../types'
import { formatPct, portfolioTopNWeight } from '../lib/portfolio'

const BENCHMARK_INDEXES: BenchmarkIndex[] = ['KMI30', 'KSE100']

function CustomBucketSection({
  rule,
  holdings,
  constituents,
  topNSymbols,
  watchlistSymbols,
  heldSymbols,
  onChange,
}: {
  rule: IndexPortfolioRule
  holdings: Holding[]
  constituents: IndexConstituent[]
  topNSymbols: Set<string>
  watchlistSymbols: string[]
  heldSymbols: Set<string>
  onChange: (patch: Partial<IndexPortfolioRule>) => void
}) {
  const metrics = useMemo(
    () =>
      computeCustomBucketMetrics(
        holdings,
        rule,
        topNSymbols,
        constituents,
        watchlistSymbols,
      ),
    [holdings, rule, topNSymbols, constituents, watchlistSymbols],
  )

  const setCustomWeight = (symbol: string, value: number) => {
    onChange({
      customRestWeights: { ...rule.customRestWeights, [symbol]: value },
    })
  }

  const setShouldHold = (symbol: string, hold: boolean) => {
    onChange({
      customRestShouldHold: { ...rule.customRestShouldHold, [symbol]: hold },
    })
  }

  const heldCustom = metrics.symbols.filter((s) => shouldHoldCustomSymbol(rule, s))
  const customSum = heldCustom.reduce(
    (sum, sym) => sum + (rule.customRestWeights[sym] ?? 0),
    0,
  )

  const symbolMeta = (symbol: string) => {
    const held = heldSymbols.has(symbol)
    const inIndex = constituents.some((c) => c.symbol === symbol)
    const onWatch = watchlistSymbols.includes(symbol)
    const parts: string[] = []
    if (held) parts.push('held')
    else if (onWatch) parts.push('watchlist')
    if (inIndex && !topNSymbols.has(symbol)) parts.push('index ex-Top N')
    else if (!inIndex) parts.push('off-index')
    return parts.join(' · ')
  }

  return (
    <Box sx={{ p: 2, border: 1, borderColor: 'divider', borderRadius: 1, bgcolor: 'grey.50' }}>
      <Stack direction="row" flexWrap="wrap" justifyContent="space-between" alignItems="center" gap={1} sx={{ mb: 1.5 }}>
        <Typography variant="body2" fontWeight={500}>
          Custom portfolio bucket
        </Typography>
        <ToggleButtonGroup
          exclusive
          size="small"
          value={rule.restDistribution}
          onChange={(_, v) => v && onChange({ restDistribution: v as RestDistribution })}
        >
          <ToggleButton value="equal">Auto (A/B)</ToggleButton>
          <ToggleButton value="custom">Override %</ToggleButton>
        </ToggleButtonGroup>
      </Stack>

      <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1.5 }}>
        Remaining {formatPct(100 - rule.topNBudgetPct, 0)}: Group A (index, outside top{' '}
        {rule.topNCount}) by index weight among rest-of-index; leftover equally to Group B
        (off-index holdings + non-held watchlist). Turn off “Hold” to set a 0% preferred target.
      </Typography>

      {metrics.symbols.length === 0 ? (
        <Typography variant="caption" color="text.secondary">
          No custom holdings or watchlist symbols outside top N yet.
        </Typography>
      ) : (
        <Stack spacing={1.5}>
          {metrics.symbols.map((symbol) => {
            const hold = shouldHoldCustomSymbol(rule, symbol)
            const autoPct = metrics.autoRestShares[symbol] ?? 0
            return (
              <Stack
                key={symbol}
                direction={{ xs: 'column', sm: 'row' }}
                alignItems={{ sm: 'center' }}
                spacing={1}
                sx={{ opacity: hold ? 1 : 0.55 }}
              >
                <Typography variant="body2" fontWeight={600} sx={{ width: 72 }}>
                  {symbol}
                </Typography>
                <Typography variant="caption" color="text.secondary" sx={{ flex: 1, minWidth: 120 }}>
                  {symbolMeta(symbol)}
                  {rule.restDistribution === 'equal' && hold && (
                    <> · auto {autoPct.toFixed(2)}% of portfolio</>
                  )}
                </Typography>
                <FormControlLabel
                  control={
                    <Switch
                      size="small"
                      checked={hold}
                      onChange={(e) => setShouldHold(symbol, e.target.checked)}
                    />
                  }
                  label="Hold"
                  sx={{ mr: 0, '& .MuiFormControlLabel-label': { fontSize: 12 } }}
                />
                {rule.restDistribution === 'custom' && (
                  <Stack direction="row" alignItems="center" spacing={1}>
                    <TextField
                      type="number"
                      size="small"
                      disabled={!hold}
                      inputProps={{ min: 0, max: 100, step: 0.1 }}
                      value={rule.customRestWeights[symbol] ?? 0}
                      onChange={(e) => setCustomWeight(symbol, Number(e.target.value))}
                      sx={{ width: 88 }}
                    />
                    <Typography variant="caption" color="text.secondary">
                      % rem.
                    </Typography>
                  </Stack>
                )}
              </Stack>
            )
          })}
          {rule.restDistribution === 'custom' && (
            <Typography
              variant="caption"
              color={Math.abs(customSum - 100) < 0.01 ? 'success.main' : 'warning.main'}
            >
              Held weights sum: {customSum.toFixed(1)}% of remainder (target 100%)
            </Typography>
          )}
          {rule.restDistribution === 'equal' && (
            <Stack direction="row" flexWrap="wrap" gap={0.75}>
              {metrics.groupA.map((symbol) => (
                <Chip
                  key={`a-${symbol}`}
                  size="small"
                  label={`${symbol} A`}
                  color="info"
                  variant="outlined"
                />
              ))}
              {metrics.groupB.map((symbol) => (
                <Chip
                  key={`b-${symbol}`}
                  size="small"
                  label={`${symbol} B`}
                  color="warning"
                  variant="outlined"
                />
              ))}
            </Stack>
          )}
        </Stack>
      )}
    </Box>
  )
}

function IndexRuleCard({
  indexCode,
  rule,
  constituents,
  holdings,
  watchlistSymbols,
  heldSymbols,
  onChange,
}: {
  indexCode: BenchmarkIndex
  rule: IndexPortfolioRule
  constituents: IndexConstituent[]
  holdings: Holding[]
  watchlistSymbols: string[]
  heldSymbols: Set<string>
  onChange: (patch: Partial<IndexPortfolioRule>) => void
}) {
  const metrics = useMemo(
    () => computeTopNIndexMetrics(constituents, rule.topNCount),
    [constituents, rule.topNCount],
  )

  const topNSymbols = useMemo(
    () => getTopNSymbolsFromConstituents(constituents, rule.topNCount),
    [constituents, rule.topNCount],
  )
  const yourTopNWeight = portfolioTopNWeight(holdings, topNSymbols)

  return (
    <Card>
      <CardContent>
        <Typography variant="subtitle1" sx={{ mb: 2 }}>
          {indexLabel(indexCode)}
        </Typography>
        <Stack spacing={2}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField
              label="Top N companies"
              type="number"
              size="small"
              fullWidth
              inputProps={{ min: 1, max: 30 }}
              value={rule.topNCount}
              onChange={(e) => onChange({ topNCount: Number(e.target.value) })}
            />
            <TextField
              label="Budget to top N (%)"
              type="number"
              size="small"
              fullWidth
              inputProps={{ min: 0, max: 100 }}
              value={rule.topNBudgetPct}
              onChange={(e) => onChange({ topNBudgetPct: Number(e.target.value) })}
            />
          </Stack>

          {constituents.length === 0 ? (
            <Typography variant="body2" color="text.secondary">
              Sync this index from Index Data to see weights.
            </Typography>
          ) : (
            <>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <Box sx={{ flex: 1, p: 2, bgcolor: 'grey.50', borderRadius: 1 }}>
                  <Typography variant="caption" color="text.secondary">
                    Top {rule.topNCount} index weight
                  </Typography>
                  <Typography variant="h6" color="success.main">
                    {metrics.indexWeightPct.toFixed(2)}%
                  </Typography>
                </Box>
                <Box sx={{ flex: 1, p: 2, bgcolor: 'grey.50', borderRadius: 1 }}>
                  <Typography variant="caption" color="text.secondary">
                    Your portfolio in top {rule.topNCount}
                  </Typography>
                  <Typography variant="h6">{yourTopNWeight.toFixed(2)}%</Typography>
                </Box>
              </Stack>

              <CustomBucketSection
                rule={rule}
                holdings={holdings}
                constituents={constituents}
                topNSymbols={topNSymbols}
                watchlistSymbols={watchlistSymbols}
                heldSymbols={heldSymbols}
                onChange={onChange}
              />
            </>
          )}
        </Stack>
      </CardContent>
    </Card>
  )
}

export function SettingsPage() {
  const {
    loading,
    portfolioSettings,
    constituentsByIndex,
    holdings,
    watchlist,
    settingsSaving,
    savePortfolioSettings,
  } = usePortfolioContext()

  const [draft, setDraft] = useState<PortfolioSettings>(portfolioSettings)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    setDraft(portfolioSettings)
  }, [portfolioSettings])

  const watchlistSymbols = useMemo(
    () => watchlist.map((row) => row.symbol.replace(/XD$/i, '').trim().toUpperCase()),
    [watchlist],
  )
  const heldSymbols = useMemo(
    () => new Set(holdings.filter((h) => h.quantity > 0).map((h) => h.symbol)),
    [holdings],
  )

  const updateRule = (code: BenchmarkIndex, patch: Partial<IndexPortfolioRule>) => {
    setDraft((prev) => ({
      ...prev,
      rules: {
        ...prev.rules,
        [code]: { ...prev.rules[code], ...patch },
      },
    }))
    setSaved(false)
  }

  const handleSave = async () => {
    setSaveError(null)
    const { error } = await savePortfolioSettings(draft)
    if (error) {
      setSaveError(error)
      return
    }
    setSaved(true)
  }

  const [aiRuns, setAiRuns] = useState<Array<Record<string, unknown>>>([])
  const [aiBusy, setAiBusy] = useState(false)
  const [aiMsg, setAiMsg] = useState<string | null>(null)
  const [aiErr, setAiErr] = useState<string | null>(null)

  const reloadAiRuns = useCallback(() => {
    void fetchAiRuns(10).then((rows) => setAiRuns(rows as Array<Record<string, unknown>>))
  }, [])

  useEffect(() => {
    reloadAiRuns()
  }, [reloadAiRuns])

  if (loading) return <Typography color="text.secondary">Loading…</Typography>

  const primaryRule = draft.rules[draft.primaryIndex]
  const primaryTopN = getTopNSymbolsFromConstituents(
    constituentsByIndex[draft.primaryIndex],
    primaryRule.topNCount,
  )
  const primaryCustom = computeCustomBucketMetrics(
    holdings,
    primaryRule,
    primaryTopN,
    constituentsByIndex[draft.primaryIndex],
    watchlistSymbols,
  )

  return (
    <Stack spacing={3}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" gap={2}>
        <Box>
          <Typography variant="h5">Settings</Typography>
          <Typography variant="body2" color="text.secondary">
            Top N gets a budget share; the remainder goes to holdings outside Top N and non-held
            watchlist (Group A by index weight, Group B equal). Watchlist Compare uses KMI-30
            first, then KSE-100.
          </Typography>
        </Box>
        <Button variant="contained" disabled={settingsSaving} onClick={handleSave}>
          {settingsSaving ? 'Saving…' : 'Save settings'}
        </Button>
      </Stack>

      {saveError && <Alert severity="error">{saveError}</Alert>}
      {saved && (
        <Alert severity="success">Settings saved. Planner and Compare use the new rules.</Alert>
      )}

      <Card>
        <CardContent>
          <Typography variant="subtitle1" sx={{ mb: 2 }}>
            Primary index (planner target)
          </Typography>
          <ToggleButtonGroup
            exclusive
            size="small"
            value={draft.primaryIndex}
            onChange={(_, v) => {
              if (v) {
                setDraft((prev) => ({ ...prev, primaryIndex: v as BenchmarkIndex }))
                setSaved(false)
              }
            }}
            sx={{ mb: 2 }}
          >
            {BENCHMARK_INDEXES.map((code) => (
              <ToggleButton key={code} value={code}>
                {indexLabel(code)}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
          <Typography variant="body2" color="text.secondary">
            {formatPct(primaryRule.topNBudgetPct, 0)} to top {primaryRule.topNCount} ·{' '}
            {formatPct(100 - primaryRule.topNBudgetPct, 0)} to custom (
            {primaryCustom.symbolCount} held for target · {primaryCustom.symbols.length} in bucket)
          </Typography>
        </CardContent>
      </Card>

      <Stack direction={{ xs: 'column', lg: 'row' }} spacing={2}>
        {BENCHMARK_INDEXES.map((code) => (
          <Box key={code} sx={{ flex: 1 }}>
            <IndexRuleCard
              indexCode={code}
              rule={draft.rules[code]}
              constituents={constituentsByIndex[code]}
              holdings={holdings}
              watchlistSymbols={watchlistSymbols}
              heldSymbols={heldSymbols}
              onChange={(patch) => updateRule(code, patch)}
            />
          </Box>
        ))}
      </Stack>

      <Card>
        <CardContent>
          <Typography variant="subtitle1" sx={{ mb: 1 }}>
            Portfolio AI / research ingest
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            YouTube channel <code>@AbdulRehmanNajamOfficial</code> (hold/watch tickers only) and PSX
            DPS company filings. Set <code>DEEPSEEK_API_KEY</code> on Netlify. Optional:{' '}
            <code>YOUTUBE_API_KEY</code>, <code>EMBEDDING_API_KEY</code>,{' '}
            <code>AI_DEFAULT_USER_ID</code> for scheduled ingest.
          </Typography>
          <Stack direction="row" flexWrap="wrap" gap={1} sx={{ mb: 1.5 }}>
            <Button
              variant="contained"
              disabled={aiBusy}
              onClick={() => {
                setAiBusy(true)
                setAiErr(null)
                setAiMsg(null)
                void ingestYoutube()
                  .then((res) => {
                    const r = res as {
                      skipped?: string
                      video?: { title?: string }
                      symbols?: string[]
                    }
                    setAiMsg(
                      r.skipped
                        ? r.skipped
                        : `Ingested: ${r.video?.title ?? 'video'} · ${(r.symbols ?? []).join(', ')}`,
                    )
                    reloadAiRuns()
                  })
                  .catch((e) => setAiErr(e instanceof Error ? e.message : 'Ingest failed'))
                  .finally(() => setAiBusy(false))
              }}
            >
              {aiBusy ? 'Ingesting…' : 'Ingest next YouTube video'}
            </Button>
          </Stack>
          {aiMsg && <Alert severity="success" sx={{ mb: 1 }}>{aiMsg}</Alert>}
          {aiErr && <Alert severity="error" sx={{ mb: 1 }}>{aiErr}</Alert>}
          <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
            Sync filings and cross-check stances from each holding’s AI tab. Scheduled job runs one
            YouTube + one DPS symbol after market close when configured.
          </Typography>
          {aiRuns.length > 0 && (
            <Stack spacing={0.75}>
              {aiRuns.map((run) => (
                <Typography key={String(run.id)} variant="body2">
                  <Chip size="small" label={String(run.kind)} sx={{ mr: 1 }} />
                  <Chip
                    size="small"
                    variant="outlined"
                    color={
                      run.status === 'success'
                        ? 'success'
                        : run.status === 'error'
                          ? 'error'
                          : 'default'
                    }
                    label={String(run.status)}
                    sx={{ mr: 1 }}
                  />
                  {run.started_at ? new Date(String(run.started_at)).toLocaleString() : ''}
                  {run.error ? ` · ${String(run.error)}` : ''}
                </Typography>
              ))}
            </Stack>
          )}
        </CardContent>
      </Card>
    </Stack>
  )
}
