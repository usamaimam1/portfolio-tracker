import { useCallback, useEffect, useState } from 'react'
import {
  Alert,
  Box,
  Button,
  Chip,
  Link,
  Stack,
  Typography,
} from '@mui/material'
import {
  crossCheckSymbol,
  fetchHoldingAi,
  holdingInsight,
  ingestDpsCompany,
} from '../lib/ai-api'

type Props = { symbol: string }

const stanceColor = (stance: string | null | undefined) => {
  switch (stance) {
    case 'buy':
      return 'success' as const
    case 'sell':
      return 'error' as const
    case 'hold':
      return 'info' as const
    default:
      return 'default' as const
  }
}

export function HoldingAiPanel({ symbol }: Props) {
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notes, setNotes] = useState<Array<Record<string, unknown>>>([])
  const [stance, setStance] = useState<Record<string, unknown> | null>(null)
  const [filings, setFilings] = useState<Array<Record<string, unknown>>>([])
  const [insight, setInsight] = useState<Record<string, unknown> | null>(null)

  const reload = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await fetchHoldingAi(symbol)
      setNotes(data.notes as Array<Record<string, unknown>>)
      setStance(data.stance as Record<string, unknown> | null)
      setFilings(data.filings as Array<Record<string, unknown>>)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load AI data')
    } finally {
      setLoading(false)
    }
  }, [symbol])

  useEffect(() => {
    void reload()
  }, [reload])

  const run = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label)
    setError(null)
    try {
      await fn()
      await reload()
    } catch (e) {
      setError(e instanceof Error ? e.message : `${label} failed`)
    } finally {
      setBusy(null)
    }
  }

  if (loading) {
    return <Typography color="text.secondary">Loading AI notes…</Typography>
  }

  const validation = stance?.validation as string | undefined
  const stanceLabel = stance?.stance as string | undefined

  return (
    <Stack spacing={2}>
      {error && <Alert severity="error">{error}</Alert>}

      <Stack direction="row" flexWrap="wrap" gap={1} alignItems="center">
        {stanceLabel ? (
          <Chip
            label={`Stance: ${stanceLabel}${stance?.confidence != null ? ` · ${stance.confidence}%` : ''}`}
            color={stanceColor(stanceLabel)}
            size="small"
          />
        ) : (
          <Chip label="No stance yet" size="small" variant="outlined" />
        )}
        {validation && (
          <Chip
            label={`Validation: ${validation.replace(/_/g, ' ')}`}
            size="small"
            color={
              validation === 'contradicted'
                ? 'warning'
                : validation === 'supported'
                  ? 'success'
                  : 'default'
            }
            variant="outlined"
          />
        )}
        <Chip
          size="small"
          variant="outlined"
          label={
            filings.length
              ? `Filings synced · ${filings.length}`
              : 'No DPS filings yet'
          }
        />
      </Stack>

      <Stack direction="row" flexWrap="wrap" gap={1}>
        <Button
          size="small"
          variant="outlined"
          disabled={!!busy}
          onClick={() =>
            void run('insight', async () => {
              const res = (await holdingInsight(symbol)) as {
                insight?: Record<string, unknown>
              }
              setInsight(res.insight ?? null)
            })
          }
        >
          {busy === 'insight' ? 'Generating…' : 'Generate insight'}
        </Button>
        <Button
          size="small"
          variant="outlined"
          disabled={!!busy}
          onClick={() => void run('filings', () => ingestDpsCompany(symbol))}
        >
          {busy === 'filings' ? 'Syncing…' : 'Sync filings'}
        </Button>
        <Button
          size="small"
          variant="contained"
          disabled={!!busy}
          onClick={() => void run('cross-check', () => crossCheckSymbol(symbol))}
        >
          {busy === 'cross-check' ? 'Checking…' : 'Cross-check → stance'}
        </Button>
      </Stack>

      {insight && (
        <Box sx={{ border: 1, borderColor: 'divider', borderRadius: 1, p: 1.5 }}>
          <Typography variant="subtitle2" gutterBottom>
            Insight
          </Typography>
          <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>
            {String(insight.summary ?? '')}
          </Typography>
          {Array.isArray(insight.strengths) && insight.strengths.length > 0 && (
            <Box sx={{ mt: 1 }}>
              <Typography variant="caption" color="text.secondary">
                Strengths
              </Typography>
              <ul style={{ margin: '4px 0', paddingLeft: 18 }}>
                {(insight.strengths as string[]).map((s) => (
                  <li key={s}>
                    <Typography variant="body2">{s}</Typography>
                  </li>
                ))}
              </ul>
            </Box>
          )}
          {Array.isArray(insight.weaknesses) && insight.weaknesses.length > 0 && (
            <Box sx={{ mt: 1 }}>
              <Typography variant="caption" color="text.secondary">
                Weaknesses
              </Typography>
              <ul style={{ margin: '4px 0', paddingLeft: 18 }}>
                {(insight.weaknesses as string[]).map((s) => (
                  <li key={s}>
                    <Typography variant="body2">{s}</Typography>
                  </li>
                ))}
              </ul>
            </Box>
          )}
          {typeof insight.agreement === 'string' && insight.agreement && (
            <Typography variant="body2" sx={{ mt: 1 }}>
              <strong>Agreement:</strong> {insight.agreement}
            </Typography>
          )}
          {typeof insight.conflict === 'string' && insight.conflict && (
            <Typography variant="body2" sx={{ mt: 0.5 }}>
              <strong>Conflict:</strong> {insight.conflict}
            </Typography>
          )}
        </Box>
      )}

      {typeof stance?.rationale === 'string' && stance.rationale && (
        <Box>
          <Typography variant="subtitle2">Latest stance rationale</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'pre-wrap' }}>
            {stance.rationale}
          </Typography>
          <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
            Research tool only — not financial advice.
          </Typography>
        </Box>
      )}

      <Box>
        <Typography variant="subtitle2" gutterBottom>
          Filings
        </Typography>
        {filings.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            Sync DPS filings to validate channel commentary.
          </Typography>
        ) : (
          <Stack spacing={0.75}>
            {filings.map((f) => (
              <Box key={String(f.id)}>
                <Typography variant="body2">
                  {String(f.source_type)} · {String(f.title ?? 'Untitled')}
                </Typography>
                {typeof f.url === 'string' && f.url && (
                  <Link href={f.url} target="_blank" rel="noreferrer" variant="caption">
                    Open source
                  </Link>
                )}
              </Box>
            ))}
          </Stack>
        )}
      </Box>

      <Box>
        <Typography variant="subtitle2" gutterBottom>
          AI notes
        </Typography>
        {notes.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            No YouTube / validation notes yet. Run YouTube ingest from Settings.
          </Typography>
        ) : (
          <Stack spacing={1.25}>
            {notes.map((n) => (
              <Box
                key={String(n.id)}
                sx={{ border: 1, borderColor: 'divider', borderRadius: 1, p: 1.25 }}
              >
                <Stack direction="row" spacing={1} sx={{ mb: 0.5 }}>
                  <Chip size="small" label={String(n.source)} />
                  <Typography variant="caption" color="text.secondary">
                    {n.created_at ? new Date(String(n.created_at)).toLocaleString() : ''}
                  </Typography>
                </Stack>
                <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>
                  {String(n.content)}
                </Typography>
              </Box>
            ))}
          </Stack>
        )}
      </Box>
    </Stack>
  )
}
