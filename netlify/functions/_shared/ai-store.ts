import { createHash } from 'crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { chunkText, embedTexts, EMBED_MODEL } from './deepseek.ts'

export function checksum(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

export async function startAiRun(
  service: SupabaseClient,
  input: {
    userId?: string | null
    kind: string
    triggeredBy?: string
    input?: Record<string, unknown>
  },
) {
  const { data, error } = await service
    .from('ai_runs')
    .insert({
      user_id: input.userId ?? null,
      kind: input.kind,
      status: 'running',
      triggered_by: input.triggeredBy ?? 'manual',
      input: input.input ?? {},
    })
    .select('id')
    .single()
  if (error) throw error
  return data.id as string
}

export async function finishAiRun(
  service: SupabaseClient,
  runId: string,
  result: {
    status: 'success' | 'error' | 'skipped'
    counts?: Record<string, unknown>
    error?: string
  },
) {
  await service
    .from('ai_runs')
    .update({
      status: result.status,
      counts: result.counts ?? null,
      error: result.error ?? null,
      finished_at: new Date().toISOString(),
    })
    .eq('id', runId)
}

export async function upsertDocumentWithChunks(
  service: SupabaseClient,
  args: {
    userId: string
    sourceType: string
    symbol?: string | null
    title?: string | null
    url?: string | null
    externalId?: string | null
    publishedAt?: string | null
    checksum: string
    metadata?: Record<string, unknown>
    content: string
    symbolTags?: string[]
    section?: string | null
  },
): Promise<{ documentId: string; chunkCount: number; skipped: boolean }> {
  let existingDoc: { id: string; checksum: string | null } | null = null
  if (args.externalId) {
    const { data } = await service
      .from('ai_documents')
      .select('id, checksum')
      .eq('user_id', args.userId)
      .eq('source_type', args.sourceType)
      .eq('external_id', args.externalId)
      .maybeSingle()
    existingDoc = data
  } else if (args.url) {
    const { data } = await service
      .from('ai_documents')
      .select('id, checksum')
      .eq('user_id', args.userId)
      .eq('source_type', args.sourceType)
      .eq('url', args.url)
      .maybeSingle()
    existingDoc = data
  }

  if (existingDoc?.checksum === args.checksum) {
    return { documentId: existingDoc.id, chunkCount: 0, skipped: true }
  }

  let documentId = existingDoc?.id as string | undefined
  if (documentId) {
    await service
      .from('ai_documents')
      .update({
        title: args.title ?? null,
        url: args.url ?? null,
        symbol: args.symbol ?? null,
        published_at: args.publishedAt ?? null,
        checksum: args.checksum,
        metadata: args.metadata ?? {},
        updated_at: new Date().toISOString(),
      })
      .eq('id', documentId)
    await service.from('ai_chunks').delete().eq('document_id', documentId)
  } else {
    const { data, error } = await service
      .from('ai_documents')
      .insert({
        user_id: args.userId,
        source_type: args.sourceType,
        symbol: args.symbol ?? null,
        title: args.title ?? null,
        url: args.url ?? null,
        external_id: args.externalId ?? null,
        published_at: args.publishedAt ?? null,
        checksum: args.checksum,
        metadata: args.metadata ?? {},
      })
      .select('id')
      .single()
    if (error) throw error
    documentId = data.id
  }

  const pieces = chunkText(args.content)
  if (!pieces.length) {
    return { documentId: documentId!, chunkCount: 0, skipped: false }
  }

  const embeddings = await embedTexts(pieces)
  const rows = pieces.map((content, i) => ({
    document_id: documentId!,
    user_id: args.userId,
    content,
    symbol_tags: args.symbolTags ?? (args.symbol ? [args.symbol] : []),
    embedding: embeddings?.[i] ?? null,
    embedding_model: embeddings ? EMBED_MODEL : null,
    section: args.section ?? null,
    metadata: {},
  }))

  const { error: chunkErr } = await service.from('ai_chunks').insert(rows)
  if (chunkErr) throw chunkErr

  return { documentId: documentId!, chunkCount: rows.length, skipped: false }
}
