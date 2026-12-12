import { supabase } from './supabase'
import type {
  DocumentRef,
  ReviewCheck,
  ReviewClaim,
  ReviewFact,
  ReviewQueue,
  ReviewSuggestion,
  ReviewThesis,
  Verification,
} from './review-model'

export type {
  CompanyReview,
  DocumentRef,
  ReviewCheck,
  ReviewClaim,
  ReviewFact,
  SuggestionIndex,
  ReviewQueue,
  ReviewSuggestion,
  ReviewThesis,
  Verification,
} from './review-model'
export { groupByCompany, suggestionKey, verdictRank, youtubeTimestamp } from './review-model'

export async function fetchReviewQueue(): Promise<ReviewQueue> {
  const [facts, claims, theses, checks, suggestions] = await Promise.all([
    supabase
      .from('facts')
      .select(
        'id, company_symbol, line_item, statement, period_end, unit, value, page_no, confidence, verification, source_document_id',
      )
      .in('verification', ['auto', 'needs_review'])
      .order('confidence', { ascending: true, nullsFirst: true })
      .limit(500),
    supabase
      .from('claims')
      .select(
        'id, company_symbol, claim, quote, stance, kind, start_seconds, confidence, verification, source_document_id',
      )
      .in('verification', ['auto', 'needs_review'])
      .order('confidence', { ascending: true, nullsFirst: true })
      .limit(500),
    supabase
      .from('company_theses')
      .select('id, company_symbol, as_of, summary, markdown, status')
      .in('status', ['auto', 'needs_review'])
      .limit(100),
    supabase
      .from('document_checks')
      .select('id, document_id, check_name, status, detail, expected, actual, difference')
      .eq('status', 'fail')
      .limit(200),
    supabase
      .from('review_suggestions')
      .select('item_type, item_id, verdict, findings, checked_at')
      .limit(2000),
  ])

  const failure =
    facts.error ?? claims.error ?? theses.error ?? checks.error ?? suggestions.error
  if (failure) throw new Error(failure.message)

  const documentIds = new Set<string>([
    ...(facts.data ?? []).map((row) => row.source_document_id as string),
    ...(claims.data ?? []).map((row) => row.source_document_id as string),
    ...(checks.data ?? []).map((row) => row.document_id as string),
  ])

  const documents: Record<string, DocumentRef> = {}
  if (documentIds.size) {
    const { data, error } = await supabase
      .from('documents')
      .select('id, title, source_url, symbol, doc_kind')
      .in('id', [...documentIds])
    if (error) throw new Error(error.message)
    for (const row of data ?? []) documents[row.id as string] = row as DocumentRef
  }

  const suggestionIndex: Record<string, ReviewSuggestion> = {}
  for (const row of (suggestions.data ?? []) as ReviewSuggestion[]) {
    suggestionIndex[`${row.item_type}:${row.item_id}`] = row
  }

  return {
    facts: (facts.data ?? []) as ReviewFact[],
    claims: (claims.data ?? []) as ReviewClaim[],
    theses: (theses.data ?? []) as ReviewThesis[],
    checks: (checks.data ?? []) as ReviewCheck[],
    documents,
    suggestions: suggestionIndex,
  }
}

export async function verifyFact(
  id: string,
  verification: Exclude<Verification, 'auto' | 'needs_review'>,
  userId: string,
): Promise<void> {
  const { error } = await supabase
    .from('facts')
    .update({
      verification,
      verified_by: userId,
      verified_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
  if (error) throw new Error(error.message)
}

export async function verifyClaim(
  id: string,
  verification: Exclude<Verification, 'auto' | 'needs_review'>,
): Promise<void> {
  const { error } = await supabase
    .from('claims')
    .update({ verification, updated_at: new Date().toISOString() })
    .eq('id', id)
  if (error) throw new Error(error.message)
}

export async function setThesisStatus(id: string, status: 'verified' | 'needs_review'): Promise<void> {
  const { error } = await supabase
    .from('company_theses')
    .update({ status, updated_at: new Date().toISOString() })
    .eq('id', id)
  if (error) throw new Error(error.message)
}
