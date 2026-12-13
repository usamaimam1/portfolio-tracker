import { useMemo, useState } from 'react'
import {
  Alert,
  Box,
  Card,
  CardContent,
  Chip,
  Divider,
  Link,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material'
import { MarkdownNote } from './MarkdownNote'
import {
  flaggedCount,
  formatFactValue,
  groupFacts,
  headlineValuation,
  humaniseLineItem,
  periodsOf,
  pricePosition,
  stanceTone,
  upsidePct,
  youtubeTimestamp,
  type HoldingResearch,
  type ResearchSuggestion,
} from '../lib/research-api'

const STATE_COLOUR: Record<string, 'success' | 'warning' | 'error' | 'default'> = {
  extracted: 'success',
  parsed: 'success',
  fetched: 'warning',
  registered: 'default',
  needs_review: 'warning',
  failed: 'error',
}

function stanceColour(stance: string): 'success' | 'error' | 'info' | 'default' {
  if (stance === 'bullish') return 'success'
  if (stance === 'bearish') return 'error'
  if (stance === 'watch') return 'info'
  return 'default'
}

function CheckBadge({ suggestion }: { suggestion?: ResearchSuggestion }) {
  if (!suggestion) return null
  const flagged = suggestion.verdict === 'suspect' || suggestion.verdict === 'duplicate'
  if (!flagged && suggestion.verdict === 'ok') {
    return (
      <Tooltip title={suggestion.findings.map((finding) => finding.message).join(' · ')}>
        <Chip size="small" variant="outlined" color="success" label="checked" />
      </Tooltip>
    )
  }
  return (
    <Tooltip title={suggestion.findings.map((finding) => finding.message).join(' · ')}>
      <Chip size="small" color="warning" label="check" />
    </Tooltip>
  )
}

function Empty({ children }: { children: React.ReactNode }) {
  return (
    <Typography variant="body2" color="text.secondary">
      {children}
    </Typography>
  )
}

export function HoldingResearchPanel({
  research,
}: {
  research: HoldingResearch
}) {
  const [period, setPeriod] = useState<string | null>(null)
  const periods = useMemo(() => periodsOf(research.facts), [research.facts])
  const groups = useMemo(() => groupFacts(research.facts, period), [research.facts, period])
  const valuation = headlineValuation(research.valuations)
  const flagged = flaggedCount(research.suggestions)

  const position = valuation
    ? pricePosition(research.price, valuation.fair_low, valuation.fair_high)
    : null
  const upside = valuation ? upsidePct(research.price, valuation.fair_base) : null

  const filingById = useMemo(
    () => Object.fromEntries(research.filings.map((filing) => [filing.id, filing])),
    [research.filings],
  )

  return (
    <Card variant="outlined">
      <CardContent>
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          justifyContent="space-between"
          alignItems={{ xs: 'flex-start', sm: 'center' }}
          spacing={1}
          mb={1.5}
        >
          <Box>
            <Typography variant="subtitle1" fontWeight={700}>
              Research
            </Typography>
            <Typography variant="caption" color="text.secondary">
              Extracted facts, checked against the filing, plus the written notes.
            </Typography>
          </Box>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            {research.stance && (
              <Tooltip title={research.stance.rationale}>
                <Chip
                  size="small"
                  color={stanceTone(research.stance.stance)}
                  label={
                    research.stance.confidence !== null
                      ? `${research.stance.stance} ${Math.round(research.stance.confidence)}`
                      : research.stance.stance
                  }
                />
              </Tooltip>
            )}
            <Chip size="small" label={`${research.facts.length} facts`} />
            <Chip
              size="small"
              label={`${flagged} flagged`}
              color={flagged ? 'warning' : 'default'}
              variant={flagged ? 'filled' : 'outlined'}
            />
            {research.thesis && (
              <Chip
                size="small"
                label={`thesis ${research.thesis.status}`}
                color={research.thesis.status === 'verified' ? 'success' : 'default'}
                variant="outlined"
              />
            )}
          </Stack>
        </Stack>

        {research.facts.length === 0 && research.claims.length === 0 && !research.thesis && (
          <Alert severity="info" sx={{ mb: 2 }}>
            No research for {research.symbol} yet. Run <code>ptw backfill {research.symbol}</code>{' '}
            and then <code>ptw run</code> on the worker.
          </Alert>
        )}

        {valuation && (
          <>
            <Typography variant="overline" color="text.secondary">
              Fair value
            </Typography>
            <Stack direction="row" spacing={2} alignItems="baseline" flexWrap="wrap">
              <Typography variant="h6" fontWeight={700}>
                {formatFactValue(valuation.fair_base, 'PKR')}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                range {formatFactValue(valuation.fair_low, 'PKR')} –{' '}
                {formatFactValue(valuation.fair_high, 'PKR')}
              </Typography>
              {upside !== null && (
                <Chip
                  size="small"
                  color={upside >= 0 ? 'success' : 'error'}
                  label={`${upside > 0 ? '+' : ''}${upside.toFixed(1)}% vs price`}
                />
              )}
            </Stack>
            <Box sx={{ position: 'relative', height: 34, my: 1 }}>
              <Box
                sx={{
                  position: 'absolute',
                  top: 14,
                  left: 0,
                  right: 0,
                  height: 6,
                  borderRadius: 3,
                  background:
                    'linear-gradient(90deg, rgba(220,38,38,0.25), rgba(22,163,74,0.25))',
                }}
              />
              {position !== null && (
                <Tooltip title={`price ${formatFactValue(research.price ?? 0, 'PKR')}`}>
                  <Box
                    sx={{
                      position: 'absolute',
                      top: 6,
                      left: `${position}%`,
                      transform: 'translateX(-50%)',
                      width: 2,
                      height: 22,
                      bgcolor: 'text.primary',
                    }}
                  />
                </Tooltip>
              )}
            </Box>
            <Typography variant="caption" color="text.secondary">
              {valuation.notes ?? valuation.method} · price {formatFactValue(research.price ?? 0, 'PKR')}
            </Typography>
            <Divider sx={{ my: 2 }} />
          </>
        )}

        {research.thesis && (
          <>
            <Typography variant="overline" color="text.secondary">
              Thesis · {research.thesis.as_of}
            </Typography>
            <Box
              sx={{
                bgcolor: 'action.hover',
                borderRadius: 1,
                p: 2,
                my: 1,
                maxHeight: 260,
                overflow: 'auto',
              }}
            >
              <MarkdownNote markdown={research.thesis.markdown} />
            </Box>
            <Divider sx={{ my: 2 }} />
          </>
        )}

        <Stack direction="row" justifyContent="space-between" alignItems="baseline">
          <Typography variant="overline" color="text.secondary">
            Facts
          </Typography>
          {periods.length > 1 && (
            <Stack direction="row" spacing={0.5}>
              {periods.slice(0, 4).map((option) => (
                <Chip
                  key={option}
                  size="small"
                  label={option}
                  variant={(period ?? periods[0]) === option ? 'filled' : 'outlined'}
                  onClick={() => setPeriod(option)}
                />
              ))}
            </Stack>
          )}
        </Stack>

        {groups.length === 0 ? (
          <Empty>No facts extracted for {research.symbol} yet.</Empty>
        ) : (
          <Stack spacing={1.5} sx={{ mt: 1 }}>
            {groups.map((group) => (
              <Box key={group.statement}>
                <Typography variant="subtitle2" fontWeight={700}>
                  {group.label}
                </Typography>
                <Stack divider={<Divider flexItem />} spacing={0.5}>
                  {group.facts.map((fact) => (
                    <Stack
                      key={fact.id}
                      direction="row"
                      justifyContent="space-between"
                      alignItems="center"
                      spacing={1}
                    >
                      <Typography variant="body2">{humaniseLineItem(fact.line_item)}</Typography>
                      <Stack direction="row" spacing={1} alignItems="center">
                        <Typography variant="body2" fontWeight={600}>
                          {formatFactValue(fact.value, fact.unit)}
                        </Typography>
                        {fact.page_no && (
                          <Typography variant="caption" color="text.secondary">
                            p{fact.page_no}
                          </Typography>
                        )}
                        {fact.verification === 'verified' && (
                          <Chip size="small" color="success" variant="outlined" label="verified" />
                        )}
                        <CheckBadge suggestion={research.suggestions[`fact:${fact.id}`]} />
                      </Stack>
                    </Stack>
                  ))}
                </Stack>
              </Box>
            ))}
          </Stack>
        )}

        {(research.claims.length > 0 || research.filings.length > 0) && <Divider sx={{ my: 2 }} />}

        {research.claims.length > 0 && (
          <>
            <Typography variant="overline" color="text.secondary">
              Claims from videos
            </Typography>
            <Stack spacing={1} sx={{ mt: 1 }}>
              {research.claims.slice(0, 8).map((claim) => {
                const filing = filingById[claim.source_document_id]
                const link = youtubeTimestamp(filing?.source_url ?? null, claim.start_seconds)
                return (
                  <Box key={claim.id}>
                    <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
                      <Chip size="small" color={stanceColour(claim.stance)} label={claim.stance} />
                      <CheckBadge suggestion={research.suggestions[`claim:${claim.id}`]} />
                      {link && (
                        <Link href={link} target="_blank" rel="noreferrer" variant="caption">
                          {claim.start_seconds !== null
                            ? `${Math.floor(claim.start_seconds / 60)}:${String(
                                claim.start_seconds % 60,
                              ).padStart(2, '0')}`
                            : 'source'}
                        </Link>
                      )}
                    </Stack>
                    <Typography variant="body2">{claim.claim}</Typography>
                  </Box>
                )
              })}
            </Stack>
          </>
        )}

        {research.filings.length > 0 && (
          <>
            <Typography variant="overline" color="text.secondary" display="block" sx={{ mt: 2 }}>
              Filings
            </Typography>
            <Stack spacing={0.5}>
              {research.filings.map((filing) => (
                <Stack
                  key={filing.id}
                  direction="row"
                  justifyContent="space-between"
                  alignItems="center"
                >
                  <Typography variant="body2" noWrap sx={{ maxWidth: '65%' }}>
                    {filing.doc_kind} · {filing.period_end ?? filing.fiscal_year ?? '—'}
                    {filing.page_count ? ` · ${filing.page_count}p` : ''}
                  </Typography>
                  <Chip
                    size="small"
                    variant="outlined"
                    color={STATE_COLOUR[filing.parse_state] ?? 'default'}
                    label={filing.parse_state.replace('_', ' ')}
                  />
                </Stack>
              ))}
            </Stack>
          </>
        )}
      </CardContent>
    </Card>
  )
}
