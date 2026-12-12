import type { Handler } from '@netlify/functions'
import { aiCorsHeaders, jsonResponse, requireUser } from './_shared/ai-auth.ts'
import { deepseekChat } from './_shared/deepseek.ts'
import { buildPortfolioSnapshot } from './_shared/portfolio-snapshot.ts'
import { checksum } from './_shared/ai-store.ts'

export const handler: Handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: aiCorsHeaders, body: '' }
  }
  if (event.httpMethod !== 'POST') {
    return jsonResponse(405, { error: 'Method not allowed' })
  }

  try {
    const { user, service } = await requireUser(event)
    const body = event.body ? JSON.parse(event.body) : {}
    const cacheKey = `weekly-narrative-${new Date().toISOString().slice(0, 10)}`
    const force = Boolean(body.force)

    if (!force) {
      const { data: cached } = await service
        .from('ai_documents')
        .select('id, metadata, checksum, updated_at')
        .eq('user_id', user.id)
        .eq('source_type', 'user_note')
        .eq('external_id', cacheKey)
        .maybeSingle()
      const narrative = (cached?.metadata as { narrative?: string } | null)?.narrative
      if (narrative) {
        return jsonResponse(200, {
          ok: true,
          cached: true,
          narrative,
          generatedAt: cached?.updated_at,
        })
      }
    }

    const snapshot = await buildPortfolioSnapshot(service, user.id)
    const [{ data: stances }, { data: recentRuns }, { data: recentNotes }] = await Promise.all([
      service
        .from('holding_ai_stances')
        .select('symbol, stance, validation, confidence, rationale, generated_at')
        .eq('user_id', user.id)
        .order('generated_at', { ascending: false }),
      service
        .from('ai_runs')
        .select('kind, status, started_at, finished_at, counts, error')
        .eq('user_id', user.id)
        .order('started_at', { ascending: false })
        .limit(15),
      service
        .from('holding_ai_notes')
        .select('symbol, source, content, created_at')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(20),
    ])

    const narrative = await deepseekChat([
      {
        role: 'system',
        content: `Write a weekly PSX portfolio research narrative in markdown.
Include: allocation gaps vs Top N rules, stance summary (buy/hold/sell/watch) where cross-check ran, notable YouTube vs filing conflicts, and open watch items.
Not financial advice. Concise sections.`,
      },
      {
        role: 'user',
        content: JSON.stringify({
          snapshot,
          stances: stances ?? [],
          recentRuns: recentRuns ?? [],
          recentNotes: (recentNotes ?? []).map((n) => ({
            symbol: n.symbol,
            source: n.source,
            created_at: n.created_at,
            preview: String(n.content).slice(0, 280),
          })),
        }),
      },
    ])

    const sum = checksum(narrative)
    const { data: existingCache } = await service
      .from('ai_documents')
      .select('id')
      .eq('user_id', user.id)
      .eq('source_type', 'user_note')
      .eq('external_id', cacheKey)
      .maybeSingle()
    if (existingCache?.id) {
      await service
        .from('ai_documents')
        .update({
          title: 'Weekly AI narrative',
          checksum: sum,
          metadata: { narrative },
          updated_at: new Date().toISOString(),
        })
        .eq('id', existingCache.id)
    } else {
      await service.from('ai_documents').insert({
        user_id: user.id,
        source_type: 'user_note',
        title: 'Weekly AI narrative',
        external_id: cacheKey,
        checksum: sum,
        metadata: { narrative },
      })
    }

    return jsonResponse(200, {
      ok: true,
      cached: false,
      narrative,
      stanceSummary: (stances ?? []).map((s) => ({
        symbol: s.symbol,
        stance: s.stance,
        validation: s.validation,
        confidence: s.confidence,
      })),
      generatedAt: new Date().toISOString(),
    })
  } catch (err) {
    const status = (err as { statusCode?: number }).statusCode ?? 500
    return jsonResponse(status, {
      error: err instanceof Error ? err.message : 'Report narrative failed',
    })
  }
}
