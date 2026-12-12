import type { SupabaseClient } from '@supabase/supabase-js'
import { embedTexts } from './deepseek.ts'

export type RetrievedChunk = {
  id: string
  document_id: string
  content: string
  symbol_tags: string[]
  source_type: string | null
  url: string | null
  title: string | null
  published_at: string | null
  similarity: number | null
}

function extractSymbols(question: string, allowlist: string[]): string[] {
  const upper = question.toUpperCase()
  return allowlist.filter((sym) => {
    const re = new RegExp(`\\b${sym.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i')
    return re.test(upper)
  })
}

export async function retrieveChunks(
  supabase: SupabaseClient,
  userId: string,
  question: string,
  options?: {
    allowlist?: string[]
    matchCount?: number
    sourceTypes?: string[]
  },
): Promise<RetrievedChunk[]> {
  const matchCount = options?.matchCount ?? 8
  const allowlist = options?.allowlist ?? []
  const symbols = extractSymbols(question, allowlist)

  const embeddings = await embedTexts([question])
  if (embeddings?.[0]) {
    const { data, error } = await supabase.rpc('match_ai_chunks', {
      query_embedding: embeddings[0],
      match_user_id: userId,
      match_count: matchCount,
      filter_symbols: symbols.length ? symbols : null,
    })
    if (error) throw error
    let rows = (data ?? []) as RetrievedChunk[]
    if (options?.sourceTypes?.length) {
      rows = rows.filter((r) => r.source_type && options.sourceTypes!.includes(r.source_type))
    }
    return rows
  }

  // Fallback: keyword + symbol filter when embeddings are not configured
  let query = supabase
    .from('ai_chunks')
    .select(
      'id, document_id, content, symbol_tags, ai_documents(source_type, url, title, published_at)',
    )
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(40)

  if (symbols.length) {
    query = query.overlaps('symbol_tags', symbols)
  }

  const { data, error } = await query
  if (error) throw error

  const terms = question
    .toLowerCase()
    .split(/\W+/)
    .filter((t) => t.length > 3)
    .slice(0, 8)

  type Row = {
    id: string
    document_id: string
    content: string
    symbol_tags: string[]
    ai_documents: {
      source_type: string | null
      url: string | null
      title: string | null
      published_at: string | null
    } | null
  }

  let rows = (data ?? []) as Row[]
  if (options?.sourceTypes?.length) {
    rows = rows.filter(
      (r) => r.ai_documents?.source_type && options.sourceTypes!.includes(r.ai_documents.source_type),
    )
  }

  const scored = rows
    .map((r) => {
      const hay = r.content.toLowerCase()
      const score = terms.reduce((s, t) => s + (hay.includes(t) ? 1 : 0), 0)
      return { r, score }
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, matchCount)

  return scored.map(({ r, score }) => ({
    id: r.id,
    document_id: r.document_id,
    content: r.content,
    symbol_tags: r.symbol_tags ?? [],
    source_type: r.ai_documents?.source_type ?? null,
    url: r.ai_documents?.url ?? null,
    title: r.ai_documents?.title ?? null,
    published_at: r.ai_documents?.published_at ?? null,
    similarity: terms.length ? score / terms.length : null,
  }))
}

export function formatChunksForPrompt(chunks: RetrievedChunk[]): string {
  if (!chunks.length) return 'No retrieved research chunks.'
  return chunks
    .map((c, i) => {
      const meta = [
        c.source_type ?? 'unknown',
        c.symbol_tags?.join(',') || '',
        c.title ?? '',
        c.url ?? '',
        c.published_at ?? '',
      ]
        .filter(Boolean)
        .join(' | ')
      return `[${i + 1}] (${meta})\n${c.content}`
    })
    .join('\n\n')
}
