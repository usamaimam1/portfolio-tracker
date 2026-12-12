import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Divider,
  Link,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material'
import CheckOutlinedIcon from '@mui/icons-material/CheckOutlined'
import CloseOutlinedIcon from '@mui/icons-material/CloseOutlined'
import RefreshOutlinedIcon from '@mui/icons-material/RefreshOutlined'
import { usePortfolioContext } from '../context/PortfolioContext'
import {
  fetchReviewQueue,
  groupByCompany,
  setThesisStatus,
  verifyClaim,
  verifyFact,
  youtubeTimestamp,
  type CompanyReview,
  type ReviewQueue,
  type ReviewSuggestion,
  type SuggestionIndex,
} from '../lib/review-api'

const UNIT_LABEL: Record<string, string> = {
  PKR: 'PKR',
  PKR_000: "PKR '000",
  PKR_M: 'PKR m',
}

function amount(value: number): string {
  return value.toLocaleString('en-PK', { maximumFractionDigits: 2 })
}

function humanise(lineItem: string): string {
  return lineItem.replace(/_/g, ' ')
}

function stanceColour(stance: string): 'success' | 'error' | 'default' | 'info' {
  if (stance === 'bullish') return 'success'
  if (stance === 'bearish') return 'error'
  if (stance === 'watch') return 'info'
  return 'default'
}

export function ReviewPage() {
  const { user } = usePortfolioContext()
  const [queue, setQueue] = useState<ReviewQueue | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setError(null)
    try {
      setQueue(await fetchReviewQueue())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the review queue')
    } finally {
      setLoading(false)
    }
  }, [])

  const refresh = () => {
    setLoading(true)
    void load()
  }

  useEffect(() => {
    let active = true
    fetchReviewQueue()
      .then((data) => {
        if (active) setQueue(data)
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : 'Could not load the review queue')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  const groups = useMemo(() => (queue ? groupByCompany(queue) : []), [queue])
  const flagged = useMemo(
    () =>
      Object.values(queue?.suggestions ?? {}).filter(
        (suggestion) => suggestion.verdict === 'suspect' || suggestion.verdict === 'duplicate',
      ).length,
    [queue],
  )

  const drop = (kind: 'facts' | 'claims' | 'theses', id: string) => {
    setQueue((previous) => {
      if (!previous) return previous
      const rows = previous[kind] as { id: string }[]
      return { ...previous, [kind]: rows.filter((row) => row.id !== id) } as ReviewQueue
    })
  }

  const act = async (key: string, run: () => Promise<void>, after: () => void) => {
    setBusy(key)
    setError(null)
    try {
      await run()
      after()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the decision')
    } finally {
      setBusy(null)
    }
  }

  const onFact = (id: string, decision: 'verified' | 'rejected') =>
    act(`fact-${id}`, () => verifyFact(id, decision, user?.id ?? ''), () => drop('facts', id))

  const onClaim = (id: string, decision: 'verified' | 'rejected') =>
    act(`claim-${id}`, () => verifyClaim(id, decision), () => drop('claims', id))

  const onThesis = (id: string) =>
    act(`thesis-${id}`, () => setThesisStatus(id, 'verified'), () => drop('theses', id))

  const counts = {
    facts: queue?.facts.length ?? 0,
    claims: queue?.claims.length ?? 0,
    theses: queue?.theses.length ?? 0,
    checks: queue?.checks.length ?? 0,
  }

  return (
    <Box>
      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        justifyContent="space-between"
        alignItems={{ xs: 'flex-start', sm: 'center' }}
        spacing={2}
        mb={3}
      >
        <Box>
          <Typography variant="h5" fontWeight={600}>
            Review queue
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Facts, claims and notes the extractor produced. Accept them to mark them verified;
            rejected items stop appearing here.
          </Typography>
        </Box>
        <Button
          startIcon={<RefreshOutlinedIcon />}
          onClick={refresh}
          disabled={loading}
          variant="outlined"
          size="small"
        >
          Refresh
        </Button>
      </Stack>

      {queue && (
      <Stack direction="row" spacing={1} mb={3} flexWrap="wrap" useFlexGap>
        <Chip label={`${counts.facts} unverified facts`} size="small" />
        <Chip label={`${counts.claims} unreviewed claims`} size="small" />
        <Chip
          label={`${counts.theses} draft ${counts.theses === 1 ? 'thesis' : 'theses'}`}
          size="small"
        />
        <Chip
          label={`${counts.checks} failed checks`}
          size="small"
          color={counts.checks ? 'error' : 'default'}
          variant={counts.checks ? 'filled' : 'outlined'}
        />
        <Chip
          label={`${flagged} flagged by checks`}
          size="small"
          color={flagged ? 'warning' : 'default'}
          variant={flagged ? 'filled' : 'outlined'}
        />
      </Stack>
      )}

      {error && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>
          {error}
        </Alert>
      )}

      {loading && (
        <Box sx={{ display: 'grid', placeItems: 'center', py: 8 }}>
          <CircularProgress />
        </Box>
      )}

      {!loading && !error && !groups.length && (
        <Alert severity="success">Nothing to review — the queue is empty.</Alert>
      )}

      <Stack spacing={2}>
        {groups.map((group) => (
          <CompanyCard
            key={group.symbol}
            group={group}
            queue={queue}
            suggestions={queue?.suggestions ?? {}}
            busy={busy}
            onFact={onFact}
            onClaim={onClaim}
            onThesis={onThesis}
          />
        ))}
      </Stack>
    </Box>
  )
}

function CheckBadge({ suggestion }: { suggestion?: ReviewSuggestion }) {
  if (!suggestion) {
    return <Chip size="small" variant="outlined" label="not checked" sx={{ opacity: 0.6 }} />
  }
  const suspect = suggestion.verdict === 'suspect' || suggestion.verdict === 'duplicate'
  const label = suggestion.verdict === 'duplicate' ? 'duplicate' : suspect ? 'check' : 'checked'
  const detail = suggestion.findings.map((finding) => finding.message).join(' · ')
  return (
    <Tooltip title={detail || 'no findings'}>
      <Chip
        size="small"
        label={label}
        color={suspect ? 'warning' : 'success'}
        variant={suspect ? 'filled' : 'outlined'}
      />
    </Tooltip>
  )
}

function ThesisMarkdown({ markdown }: { markdown: string }) {
  const blocks = markdown.split('\n').filter((line) => line.trim())
  return (
    <>
      {blocks.map((line, index) => {
        if (line.startsWith('### ')) {
          return (
            <Typography key={index} variant="subtitle2" fontWeight={700} mt={1}>
              {line.slice(4)}
            </Typography>
          )
        }
        if (line.startsWith('## ')) {
          return (
            <Typography key={index} variant="subtitle1" fontWeight={700} mt={1.5}>
              {line.slice(3)}
            </Typography>
          )
        }
        if (line.startsWith('- ')) {
          return (
            <Typography key={index} variant="body2" sx={{ pl: 2 }}>
              • {line.slice(2)}
            </Typography>
          )
        }
        return (
          <Typography key={index} variant="body2" paragraph sx={{ mb: 1 }}>
            {line}
          </Typography>
        )
      })}
    </>
  )
}

function CompanyCard({
  group,
  queue,
  suggestions,
  busy,
  onFact,
  onClaim,
  onThesis,
}: {
  group: CompanyReview
  queue: ReviewQueue | null
  suggestions: SuggestionIndex
  busy: string | null
  onFact: (id: string, decision: 'verified' | 'rejected') => void
  onClaim: (id: string, decision: 'verified' | 'rejected') => void
  onThesis: (id: string) => void
}) {
  return (
    <Card variant="outlined">
      <CardContent>
        <Stack direction="row" alignItems="center" justifyContent="space-between" mb={1}>
          <Typography variant="h6" fontWeight={600}>
            {group.symbol}
          </Typography>
          <Chip size="small" label={`${group.total} item${group.total === 1 ? '' : 's'}`} />
        </Stack>

        {group.facts.length > 0 && (
          <Box mb={2}>
            <Typography variant="overline" color="text.secondary">
              Facts
            </Typography>
            <Stack divider={<Divider flexItem />} spacing={1}>
              {group.facts.map((fact) => (
                <Stack
                  key={fact.id}
                  direction={{ xs: 'column', sm: 'row' }}
                  spacing={1}
                  alignItems={{ xs: 'flex-start', sm: 'center' }}
                  justifyContent="space-between"
                >
                  <Box>
                    <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
                      <Typography variant="body2" fontWeight={500}>
                        {humanise(fact.line_item)}
                      </Typography>
                      <CheckBadge suggestion={suggestions[`fact:${fact.id}`]} />
                    </Stack>
                    <Typography variant="caption" color="text.secondary">
                      {amount(fact.value)} {UNIT_LABEL[fact.unit] ?? fact.unit} · {fact.statement} ·{' '}
                      {fact.period_end}
                      {fact.page_no ? ` · page ${fact.page_no}` : ''}
                      {fact.confidence !== null ? ` · confidence ${fact.confidence.toFixed(2)}` : ''}
                    </Typography>
                  </Box>
                  <Stack direction="row" spacing={1}>
                    <Button
                      size="small"
                      startIcon={<CheckOutlinedIcon />}
                      disabled={busy === `fact-${fact.id}`}
                      onClick={() => onFact(fact.id, 'verified')}
                    >
                      Accept
                    </Button>
                    <Button
                      size="small"
                      color="inherit"
                      startIcon={<CloseOutlinedIcon />}
                      disabled={busy === `fact-${fact.id}`}
                      onClick={() => onFact(fact.id, 'rejected')}
                    >
                      Reject
                    </Button>
                  </Stack>
                </Stack>
              ))}
            </Stack>
          </Box>
        )}

        {group.claims.length > 0 && (
          <Box mb={2}>
            <Typography variant="overline" color="text.secondary">
              Claims from videos
            </Typography>
            <Stack divider={<Divider flexItem />} spacing={1}>
              {group.claims.map((claim) => {
                const document = queue?.documents[claim.source_document_id]
                const link = youtubeTimestamp(document?.source_url ?? null, claim.start_seconds)
                return (
                  <Stack key={claim.id} spacing={0.5}>
                    <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
                      <Chip size="small" color={stanceColour(claim.stance)} label={claim.stance} />
                      <CheckBadge suggestion={suggestions[`claim:${claim.id}`]} />
                      <Typography variant="caption" color="text.secondary">
                        {document?.title ? `${document.title.slice(0, 44)} · ` : ''}
                        {claim.kind}
                        {claim.start_seconds !== null ? (
                          <>
                            {' · '}
                            <Link href={link ?? undefined} target="_blank" rel="noreferrer">
                              {Math.floor(claim.start_seconds / 60)}:
                              {String(claim.start_seconds % 60).padStart(2, '0')}
                            </Link>
                          </>
                        ) : null}
                      </Typography>
                    </Stack>
                    <Typography variant="body2">{claim.claim}</Typography>
                    {claim.quote && (
                      <Typography variant="caption" color="text.secondary" fontStyle="italic">
                        “{claim.quote}”
                      </Typography>
                    )}
                    <Stack direction="row" spacing={1}>
                      <Button
                        size="small"
                        startIcon={<CheckOutlinedIcon />}
                        disabled={busy === `claim-${claim.id}`}
                        onClick={() => onClaim(claim.id, 'verified')}
                      >
                        Accept
                      </Button>
                      <Button
                        size="small"
                        color="inherit"
                        startIcon={<CloseOutlinedIcon />}
                        disabled={busy === `claim-${claim.id}`}
                        onClick={() => onClaim(claim.id, 'rejected')}
                      >
                        Reject
                      </Button>
                    </Stack>
                  </Stack>
                )
              })}
            </Stack>
          </Box>
        )}

        {group.theses.length > 0 && (
          <Box mb={2}>
            <Typography variant="overline" color="text.secondary">
              Draft thesis
            </Typography>
            {group.theses.map((thesis) => (
              <Box key={thesis.id} mb={1}>
                <Stack direction="row" spacing={1} alignItems="center">
                  <Typography variant="caption" color="text.secondary">
                    as of {thesis.as_of}
                  </Typography>
                  <CheckBadge suggestion={suggestions[`thesis:${thesis.id}`]} />
                </Stack>
                <Box
                  sx={{
                    bgcolor: 'action.hover',
                    borderRadius: 1,
                    p: 2,
                    my: 1,
                    maxHeight: 320,
                    overflow: 'auto',
                  }}
                >
                  <ThesisMarkdown markdown={thesis.markdown} />
                </Box>
                <Button
                  size="small"
                  startIcon={<CheckOutlinedIcon />}
                  disabled={busy === `thesis-${thesis.id}`}
                  onClick={() => onThesis(thesis.id)}
                >
                  Accept thesis
                </Button>
              </Box>
            ))}
          </Box>
        )}

        {group.checks.length > 0 && (
          <Box>
            <Typography variant="overline" color="text.secondary">
              Failed checks
            </Typography>
            <Stack spacing={0.5}>
              {group.checks.map((check) => (
                <Typography key={check.id} variant="body2" color="error">
                  {humanise(check.check_name)}: expected {amount(check.expected ?? 0)}, got{' '}
                  {amount(check.actual ?? 0)} (difference {amount(check.difference ?? 0)})
                </Typography>
              ))}
            </Stack>
          </Box>
        )}
      </CardContent>
    </Card>
  )
}
