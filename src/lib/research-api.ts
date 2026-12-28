import { supabase } from './supabase'

export type ResearchFact = {
  id: string
  company_symbol: string
  line_item: string
  statement: string
  period_end: string
  period_kind: string
  unit: string
  value: number
  page_no: number | null
  confidence: number | null
  verification: string
  source_document_id: string
}

export type ResearchClaim = {
  id: string
  claim: string
  quote: string | null
  stance: string
  kind: string
  start_seconds: number | null
  verification: string
  source_document_id: string
}

export type ResearchValuation = {
  method: string
  fair_low: number
  fair_base: number
  fair_high: number
  notes: string | null
}

export type ResearchThesis = {
  id: string
  as_of: string
  summary: string | null
  markdown: string
  status: string
}

export type ResearchFiling = {
  id: string
  title: string | null
  doc_kind: string
  source_url: string | null
  parse_state: string
  page_count: number | null
  period_end: string | null
  fiscal_year: number | null
}

export type ResearchSuggestion = {
  item_type: string
  item_id: string
  verdict: string
  findings: { rule: string; level: string; message: string }[]
}

export type HoldingStance = {
  symbol: string
  stance: 'buy' | 'hold' | 'sell' | 'watch'
  confidence: number | null
  rationale: string
}

export type HoldingResearch = {
  symbol: string
  price: number | null
  stance: HoldingStance | null
  facts: ResearchFact[]
  claims: ResearchClaim[]
  valuations: ResearchValuation[]
  thesis: ResearchThesis | null
  filings: ResearchFiling[]
  suggestions: Record<string, ResearchSuggestion>
}

export type FactGroup = {
  statement: string
  label: string
  facts: ResearchFact[]
}

const STATEMENT_LABELS: Record<string, string> = {
  IS: 'Profit or loss',
  BS: 'Balance sheet',
  CF: 'Cash flows',
  NOTE: 'Notes',
}

export function statementLabel(statement: string): string {
  return STATEMENT_LABELS[statement] ?? statement
}

export function humaniseLineItem(lineItem: string): string {
  return lineItem.replace(/_/g, ' ')
}

/** Facts of one period, grouped by statement in reading order. */
export function groupFacts(facts: ResearchFact[], periodEnd?: string | null): FactGroup[] {
  const period = periodEnd ?? latestPeriod(facts)
  const rows = period ? facts.filter((fact) => fact.period_end === period) : facts

  const byStatement = new Map<string, ResearchFact[]>()
  for (const fact of rows) {
    const bucket = byStatement.get(fact.statement) ?? []
    bucket.push(fact)
    byStatement.set(fact.statement, bucket)
  }

  return [...byStatement.entries()]
    .sort(([left], [right]) => order(left) - order(right))
    .map(([statement, statementFacts]) => ({
      statement,
      label: statementLabel(statement),
      facts: [...statementFacts].sort((a, b) => a.line_item.localeCompare(b.line_item)),
    }))
}

function order(statement: string): number {
  return ['IS', 'BS', 'CF', 'NOTE'].indexOf(statement)
}

/**
 * The period to show first: the latest full year when there is one, because a
 * quarter is a snapshot. The valuation may cover a later 12 months; its notes say so.
 */
export function latestPeriod(facts: ResearchFact[]): string | null {
  if (!facts.length) return null
  const annual = facts.filter((fact) => fact.period_kind === 'A')
  const pool = annual.length ? annual : facts
  return pool.reduce(
    (latest, fact) => (fact.period_end > latest ? fact.period_end : latest),
    pool[0].period_end,
  )
}

export function periodsOf(facts: ResearchFact[]): string[] {
  return [...new Set(facts.map((fact) => fact.period_end))].sort().reverse()
}

/** Composite scenario, falling back to the first method available. */
export function headlineValuation(valuations: ResearchValuation[]): ResearchValuation | null {
  return (
    valuations.find((valuation) => valuation.method === 'composite') ?? valuations[0] ?? null
  )
}

export function upsidePct(price: number | null, fairBase: number | null): number | null {
  if (!price || price <= 0 || fairBase === null) return null
  return (fairBase / price - 1) * 100
}

/** Where the price sits inside the fair-value range, clamped to 0–100. */
export function pricePosition(price: number | null, low: number, high: number): number | null {
  if (price === null || high <= low) return null
  return Math.min(100, Math.max(0, ((price - low) / (high - low)) * 100))
}

export function flaggedCount(suggestions: Record<string, ResearchSuggestion>): number {
  return Object.values(suggestions).filter(
    (suggestion) => suggestion.verdict === 'suspect' || suggestion.verdict === 'duplicate',
  ).length
}

export function formatFactValue(value: number, unit: string): string {
  const digits = Math.abs(value) < 1000 ? 2 : 0
  const formatted = value.toLocaleString('en-PK', {
    maximumFractionDigits: digits,
    minimumFractionDigits: 0,
  })
  const label = unit === 'PKR_000' ? "PKR '000" : unit === 'PKR_M' ? 'PKR m' : unit
  return `${formatted} ${label}`
}

export function youtubeTimestamp(url: string | null, seconds: number | null): string | null {
  if (!url) return null
  if (seconds === null) return url
  return `${url}${url.includes('?') ? '&' : '?'}t=${Math.max(0, Math.floor(seconds))}s`
}

export async function fetchHoldingResearch(
  symbol: string,
  price: number | null,
): Promise<HoldingResearch> {
  const [facts, claims, valuations, theses, filings, stances] = await Promise.all([
    supabase
      .from('facts')
      .select(
        'id, company_symbol, line_item, statement, period_end, period_kind, unit, value, page_no, confidence, verification, source_document_id',
      )
      .eq('company_symbol', symbol)
      .order('period_end', { ascending: false })
      .limit(500),
    supabase
      .from('claims')
      .select(
        'id, claim, quote, stance, kind, start_seconds, verification, source_document_id',
      )
      .eq('company_symbol', symbol)
      .limit(100),
    supabase
      .from('valuations')
      .select('method, fair_low, fair_base, fair_high, notes')
      .eq('company_symbol', symbol)
      .order('as_of', { ascending: false })
      .limit(10),
    supabase
      .from('company_theses')
      .select('id, as_of, summary, markdown, status')
      .eq('company_symbol', symbol)
      .order('as_of', { ascending: false })
      .limit(1),
    supabase
      .from('documents')
      .select('id, title, doc_kind, source_url, parse_state, page_count, period_end, fiscal_year')
      .eq('symbol', symbol)
      .eq('source_system', 'psx_financials')
      .order('published_at', { ascending: false, nullsFirst: false })
      .limit(12),
    supabase
      .from('holding_ai_stances')
      .select('symbol, stance, confidence, rationale')
      .eq('symbol', symbol)
      .limit(1),
  ])

  const failure =
    facts.error ??
    claims.error ??
    valuations.error ??
    theses.error ??
    filings.error ??
    stances.error
  if (failure) throw new Error(failure.message)

  const factRows = (facts.data ?? []) as ResearchFact[]
  const claimRows = (claims.data ?? []) as ResearchClaim[]
  const thesisRow = ((theses.data ?? []) as ResearchThesis[])[0] ?? null

  const itemIds = [
    ...factRows.map((row) => row.id),
    ...claimRows.map((row) => row.id),
    ...(thesisRow ? [thesisRow.id] : []),
  ]

  const suggestions: Record<string, ResearchSuggestion> = {}
  if (itemIds.length) {
    const { data } = await supabase
      .from('review_suggestions')
      .select('item_type, item_id, verdict, findings')
      .in('item_id', itemIds)
    for (const row of (data ?? []) as ResearchSuggestion[]) {
      suggestions[`${row.item_type}:${row.item_id}`] = row
    }
  }

  return {
    symbol,
    price,
    stance: ((stances.data ?? []) as HoldingStance[])[0] ?? null,
    facts: factRows,
    claims: claimRows,
    valuations: (valuations.data ?? []) as ResearchValuation[],
    thesis: thesisRow,
    filings: (filings.data ?? []) as ResearchFiling[],
    suggestions,
  }
}

export function stanceTone(stance: string): 'success' | 'error' | 'default' | 'info' {
  if (stance === 'buy') return 'success'
  if (stance === 'sell') return 'error'
  if (stance === 'hold') return 'info'
  return 'default'
}

export async function fetchStances(): Promise<Record<string, HoldingStance>> {
  const { data, error } = await supabase
    .from('holding_ai_stances')
    .select('symbol, stance, confidence, rationale')
    .limit(200)
  if (error) throw new Error(error.message)
  return Object.fromEntries(
    ((data ?? []) as HoldingStance[]).map((row) => [row.symbol, row]),
  )
}
