export type Verification = 'auto' | 'needs_review' | 'verified' | 'rejected'

export type ReviewFact = {
  id: string
  company_symbol: string | null
  line_item: string
  statement: string
  period_end: string
  unit: string
  value: number
  page_no: number | null
  confidence: number | null
  verification: Verification
  source_document_id: string
}

export type ReviewClaim = {
  id: string
  company_symbol: string | null
  claim: string
  quote: string | null
  stance: string
  kind: string
  start_seconds: number | null
  confidence: number | null
  verification: Verification
  source_document_id: string
}

export type ReviewThesis = {
  id: string
  company_symbol: string
  as_of: string
  summary: string | null
  markdown: string
  status: string
}

export type ReviewCheck = {
  id: string
  document_id: string
  check_name: string
  status: string
  detail: string | null
  expected: number | null
  actual: number | null
  difference: number | null
}

export type DocumentRef = {
  id: string
  title: string | null
  source_url: string | null
  symbol: string | null
  doc_kind: string | null
}

export type SuggestionFinding = {
  rule: string
  level: 'ok' | 'info' | 'suspect'
  message: string
}

export type ReviewSuggestion = {
  item_type: 'fact' | 'claim' | 'thesis' | 'dividend'
  item_id: string
  verdict: 'ok' | 'suspect' | 'duplicate' | 'unrelated'
  findings: SuggestionFinding[]
  checked_at: string
}

export type SuggestionIndex = Record<string, ReviewSuggestion>

export type ReviewQueue = {
  facts: ReviewFact[]
  claims: ReviewClaim[]
  theses: ReviewThesis[]
  checks: ReviewCheck[]
  documents: Record<string, DocumentRef>
  suggestions: SuggestionIndex
}

export type CompanyReview = {
  symbol: string
  facts: ReviewFact[]
  claims: ReviewClaim[]
  theses: ReviewThesis[]
  checks: ReviewCheck[]
  total: number
}

export const MARKET_BUCKET = 'Market-wide'

function symbolOf(symbol: string | null | undefined): string {
  return symbol?.trim() ? symbol.trim().toUpperCase() : MARKET_BUCKET
}

/**
 * Group the unverified queue by company, most-urgent first.
 *
 * Kept pure so the screen's ordering rules can be tested without a database.
 */
export function suggestionKey(itemType: string, itemId: string): string {
  return `${itemType}:${itemId}`
}

/** Suspect and duplicate items first; unchecked items sit between them and clean ones. */
export function verdictRank(suggestion: ReviewSuggestion | undefined): number {
  if (!suggestion) return 1
  return suggestion.verdict === 'suspect' || suggestion.verdict === 'duplicate' ? 0 : 2
}

function sortByVerdict<T>(
  items: T[],
  itemType: string,
  idOf: (item: T) => string,
  suggestions: SuggestionIndex,
): T[] {
  return [...items].sort(
    (left, right) =>
      verdictRank(suggestions[suggestionKey(itemType, idOf(left))]) -
      verdictRank(suggestions[suggestionKey(itemType, idOf(right))]),
  )
}

export function groupByCompany(queue: ReviewQueue): CompanyReview[] {
  const groups = new Map<string, CompanyReview>()

  const bucket = (symbol: string | null | undefined): CompanyReview => {
    const key = symbolOf(symbol)
    let group = groups.get(key)
    if (!group) {
      group = { symbol: key, facts: [], claims: [], theses: [], checks: [], total: 0 }
      groups.set(key, group)
    }
    return group
  }

  const suggestions = queue.suggestions ?? {}
  for (const fact of sortByVerdict(queue.facts, 'fact', (row) => row.id, suggestions)) {
    bucket(fact.company_symbol).facts.push(fact)
  }
  for (const claim of sortByVerdict(queue.claims, 'claim', (row) => row.id, suggestions)) {
    bucket(claim.company_symbol).claims.push(claim)
  }
  for (const thesis of sortByVerdict(queue.theses, 'thesis', (row) => row.id, suggestions)) {
    bucket(thesis.company_symbol).theses.push(thesis)
  }
  for (const check of queue.checks) bucket(queue.documents[check.document_id]?.symbol).checks.push(check)

  for (const group of groups.values()) {
    group.total = group.facts.length + group.claims.length + group.theses.length + group.checks.length
  }

  return [...groups.values()].sort(
    (a, b) => b.total - a.total || a.symbol.localeCompare(b.symbol),
  )
}

export function youtubeTimestamp(url: string | null, seconds: number | null): string | null {
  if (!url || seconds === null) return url
  return `${url}${url.includes('?') ? '&' : '?'}t=${Math.max(0, Math.floor(seconds))}s`
}

