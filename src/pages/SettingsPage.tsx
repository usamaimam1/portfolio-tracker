import { useEffect, useMemo, useState } from 'react'
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material'
import { usePortfolioContext } from '../context/PortfolioContext'
import { indexLabel } from '../lib/index-labels'
import {
  computeCustomBucketMetrics,
  computeTopNIndexMetrics,
  getTopNSymbolsFromConstituents,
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
  topNSymbols,
  onChange,
}: {
  rule: IndexPortfolioRule
  holdings: Holding[]
  topNSymbols: Set<string>
  onChange: (patch: Partial<IndexPortfolioRule>) => void
}) {
  const metrics = useMemo(
    () => computeCustomBucketMetrics(holdings, rule, topNSymbols),
    [holdings, rule, topNSymbols],
  )

  const setCustomWeight = (symbol: string, value: number) => {
    onChange({
      customRestWeights: { ...rule.customRestWeights, [symbol]: value },
    })
  }

  const customSum = metrics.symbols.reduce(
    (sum, sym) => sum + (rule.customRestWeights[sym] ?? 0),
    0,
  )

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
          <ToggleButton value="equal">Equal</ToggleButton>
          <ToggleButton value="custom">Custom</ToggleButton>
        </ToggleButtonGroup>
      </Stack>

      <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1.5 }}>
        Remaining {formatPct(100 - rule.topNBudgetPct, 0)} split across{' '}
        <Typography component="span" variant="caption" color="text.primary">
          {metrics.symbolCount}
        </Typography>{' '}
        owned holding(s) outside top {rule.topNCount} (includes off-index).
        {metrics.symbolCount > 0 && rule.restDistribution === 'equal' && (
          <Typography component="span" variant="caption" color="success.main">
            {' '}
            → {metrics.equalWeightPct.toFixed(2)}% each
          </Typography>
        )}
      </Typography>

      {metrics.symbolCount === 0 ? (
        <Typography variant="caption" color="text.secondary">
          No custom holdings yet — add positions outside top N.
        </Typography>
      ) : rule.restDistribution === 'custom' ? (
        <Stack spacing={1.5}>
          {metrics.symbols.map((symbol) => (
            <Stack key={symbol} direction="row" alignItems="center" spacing={1.5}>
              <Typography variant="body2" fontWeight={600} sx={{ width: 64 }}>
                {symbol}
              </Typography>
              <TextField
                type="number"
                size="small"
                inputProps={{ min: 0, max: 100, step: 0.1 }}
                value={rule.customRestWeights[symbol] ?? 0}
                onChange={(e) => setCustomWeight(symbol, Number(e.target.value))}
                sx={{ width: 96 }}
              />
              <Typography variant="caption" color="text.secondary">
                % of remainder
              </Typography>
            </Stack>
          ))}
          <Typography
            variant="caption"
            color={Math.abs(customSum - 100) < 0.01 ? 'success.main' : 'warning.main'}
          >
            Weights sum: {customSum.toFixed(1)}% (target 100%)
          </Typography>
        </Stack>
      ) : (
        <Stack direction="row" flexWrap="wrap" gap={0.75}>
          {metrics.symbols.map((symbol) => (
            <Chip key={symbol} size="small" label={symbol} color="warning" variant="outlined" />
          ))}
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
  onChange,
}: {
  indexCode: BenchmarkIndex
  rule: IndexPortfolioRule
  constituents: IndexConstituent[]
  holdings: Holding[]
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
                topNSymbols={topNSymbols}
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
    settingsSaving,
    savePortfolioSettings,
  } = usePortfolioContext()

  const [draft, setDraft] = useState<PortfolioSettings>(portfolioSettings)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    setDraft(portfolioSettings)
  }, [portfolioSettings])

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

  if (loading) return <Typography color="text.secondary">Loading…</Typography>

  const primaryRule = draft.rules[draft.primaryIndex]

  return (
    <Stack spacing={3}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" gap={2}>
        <Box>
          <Typography variant="h5">Settings</Typography>
          <Typography variant="body2" color="text.secondary">
            Top N gets a budget share; the remainder goes to your other holdings (including
            off-index).
          </Typography>
        </Box>
        <Button variant="contained" disabled={settingsSaving} onClick={handleSave}>
          {settingsSaving ? 'Saving…' : 'Save settings'}
        </Button>
      </Stack>

      {saveError && <Alert severity="error">{saveError}</Alert>}
      {saved && (
        <Alert severity="success">Settings saved. Planner will use the new rules.</Alert>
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
            {formatPct(100 - primaryRule.topNBudgetPct, 0)} to custom holdings (
            {computeCustomBucketMetrics(
              holdings,
              primaryRule,
              getTopNSymbolsFromConstituents(
                constituentsByIndex[draft.primaryIndex],
                primaryRule.topNCount,
              ),
            ).symbolCount}{' '}
            symbols)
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
              onChange={(patch) => updateRule(code, patch)}
            />
          </Box>
        ))}
      </Stack>
    </Stack>
  )
}
