import { supabase } from './supabase'

async function authFetch(path: string, body: Record<string, unknown>) {
  const {
    data: { session },
  } = await supabase.auth.getSession()
  if (!session) throw new Error('Please sign in again.')

  const res = await fetch(`/api/${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${session.access_token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })

  let data: Record<string, unknown> = {}
  try {
    data = await res.json()
  } catch {
    // ignore
  }

  if (!res.ok) {
    throw new Error(typeof data.error === 'string' ? data.error : `Request failed (${res.status})`)
  }
  if (typeof data.error === 'string') throw new Error(data.error)
  return data
}

export type AskCitation = {
  id: string
  source_type: string | null
  title: string | null
  url: string | null
  symbol_tags?: string[]
  published_at: string | null
  excerpt?: string
  similarity?: number | null
}

export async function askPortfolio(question: string) {
  return authFetch('ai-ask', { question }) as Promise<{
    ok: boolean
    answer: string
    citations: AskCitation[]
    snapshotSummary: Record<string, number>
  }>
}

export async function holdingInsight(symbol: string) {
  return authFetch('ai-holding-insight', { symbol })
}

export async function plannerExplain(plan: unknown) {
  return authFetch('ai-planner-explain', { plan }) as Promise<{
    ok: boolean
    explanation: string
    stances: Array<{
      symbol: string
      stance: string
      validation: string | null
      confidence: number | null
    }>
  }>
}

export async function ingestYoutube(videoId?: string) {
  return authFetch('ai-ingest-youtube', videoId ? { videoId } : {})
}

export async function ingestDpsCompany(symbol: string) {
  return authFetch('ai-ingest-dps-company', { symbol })
}

export async function crossCheckSymbol(symbol: string) {
  return authFetch('ai-cross-check-symbol', { symbol }) as Promise<{
    ok: boolean
    stance: {
      symbol: string
      stance: string
      validation: string | null
      confidence: number | null
      rationale: string
      channel_claims: string[]
      filing_evidence: Array<{ bullet: string; date?: string | null }>
      generated_at: string
    }
    /** True when a calculated stance exists, so this one was saved only as a note. */
    keptCalculated: boolean
  }>
}

export async function reportNarrative(force = false) {
  return authFetch('ai-report-narrative', { force }) as Promise<{
    ok: boolean
    cached: boolean
    narrative: string
    stanceSummary?: Array<{
      symbol: string
      stance: string
      validation: string | null
      confidence: number | null
    }>
    generatedAt?: string
  }>
}

export async function fetchHoldingAi(symbol: string) {
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { notes: [], stance: null, filings: [] }

  const [{ data: notes }, { data: stance }, { data: filings }] = await Promise.all([
    supabase
      .from('holding_ai_notes')
      .select('*')
      .eq('user_id', user.id)
      .eq('symbol', symbol)
      .order('created_at', { ascending: false })
      .limit(10),
    supabase
      .from('holding_ai_stances')
      .select('*')
      .eq('user_id', user.id)
      .eq('symbol', symbol)
      .maybeSingle(),
    supabase
      .from('ai_documents')
      .select('id, source_type, title, url, published_at, updated_at')
      .eq('user_id', user.id)
      .eq('symbol', symbol)
      .in('source_type', ['psx_financials', 'psx_announcement', 'psx_report'])
      .order('updated_at', { ascending: false })
      .limit(8),
  ])

  return {
    notes: notes ?? [],
    stance: stance ?? null,
    filings: filings ?? [],
  }
}

export async function fetchAiRuns(limit = 12) {
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return []
  const { data } = await supabase
    .from('ai_runs')
    .select('*')
    .eq('user_id', user.id)
    .order('started_at', { ascending: false })
    .limit(limit)
  return data ?? []
}
