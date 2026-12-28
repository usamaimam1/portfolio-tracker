import type { Handler } from '@netlify/functions'
import { createClient } from '@supabase/supabase-js'
import { aiCorsHeaders, getSupabaseEnv, jsonResponse, requireUser } from './_shared/ai-auth.ts'
import { deepseekChatJson } from './_shared/deepseek.ts'
import { formatChunksForPrompt, retrieveChunks } from './_shared/ai-retrieve.ts'
import { finishAiRun, startAiRun } from './_shared/ai-store.ts'
import { isCalculatedStance } from './_shared/stance.ts'

type CrossCheckResult = {
  channel_claims: string[]
  filing_evidence: Array<{ bullet: string; date?: string | null }>
  validation: 'supported' | 'partially_supported' | 'contradicted' | 'insufficient_filings'
  stance: 'buy' | 'hold' | 'sell' | 'watch'
  confidence: number
  rationale: string
}

export const handler: Handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: aiCorsHeaders, body: '' }
  }
  if (event.httpMethod !== 'POST') {
    return jsonResponse(405, { error: 'Method not allowed' })
  }

  let runId: string | undefined
  try {
    const { user, service } = await requireUser(event)
    const body = event.body ? JSON.parse(event.body) : {}
    const symbol = String(body.symbol ?? '')
      .replace(/XD$/i, '')
      .trim()
      .toUpperCase()
    if (!symbol) return jsonResponse(400, { error: 'symbol is required' })

    runId = await startAiRun(service, {
      userId: user.id,
      kind: 'cross_check',
      triggeredBy: 'manual',
      input: { symbol },
    })

    const [ytChunks, filingChunks, { data: notes }] = await Promise.all([
      retrieveChunks(service, user.id, `${symbol} youtube outlook claims`, {
        allowlist: [symbol],
        matchCount: 6,
        sourceTypes: ['youtube'],
      }),
      retrieveChunks(service, user.id, `${symbol} financials announcements results EPS dividend`, {
        allowlist: [symbol],
        matchCount: 8,
        sourceTypes: ['psx_financials', 'psx_announcement', 'psx_report'],
      }),
      service
        .from('holding_ai_notes')
        .select('id, content, source, created_at, document_id')
        .eq('user_id', user.id)
        .eq('symbol', symbol)
        .order('created_at', { ascending: false })
        .limit(5),
    ])

    const hasFilings = filingChunks.length > 0
    const hasYoutube = ytChunks.length > 0 || (notes ?? []).length > 0

    const result = await deepseekChatJson<CrossCheckResult>(
      [
        {
          role: 'system',
          content: `Cross-check YouTube channel commentary vs PSX DPS filings for one symbol.
Rules:
- Prefer filings for hard numbers (EPS, dividends, periods).
- Never state a firm buy/sell from YouTube alone when filings exist.
- If filings missing, stance must be "watch" and validation "insufficient_filings".
- Return JSON: channel_claims[], filing_evidence[{bullet,date}], validation (supported|partially_supported|contradicted|insufficient_filings), stance (buy|hold|sell|watch), confidence 0-100, rationale.
Not financial advice.`,
        },
        {
          role: 'user',
          content: JSON.stringify({
            symbol,
            companyPage: `https://dps.psx.com.pk/company/${symbol}`,
            hasFilings,
            hasYoutube,
            youtubeChunks: formatChunksForPrompt(ytChunks),
            filingChunks: formatChunksForPrompt(filingChunks),
            notes: notes ?? [],
          }),
        },
      ],
      { temperature: 0.15 },
    )

    // Enforce prompt rule server-side
    let validation = result.validation
    let stance = result.stance
    if (!hasFilings) {
      validation = 'insufficient_filings'
      stance = 'watch'
    }

    const youtubeDocIds = [
      ...new Set(ytChunks.map((c) => c.document_id).filter(Boolean)),
    ]
    const filingDocIds = [
      ...new Set(filingChunks.map((c) => c.document_id).filter(Boolean)),
    ]

    const row = {
      user_id: user.id,
      symbol,
      stance,
      confidence: Math.max(0, Math.min(100, Number(result.confidence) || 0)),
      validation,
      rationale: result.rationale,
      channel_claims: result.channel_claims ?? [],
      filing_evidence: result.filing_evidence ?? [],
      youtube_doc_ids: youtubeDocIds,
      filing_doc_ids: filingDocIds,
      model: process.env.DEEPSEEK_CHAT_MODEL ?? 'deepseek-chat',
      generated_at: new Date().toISOString(),
    }

    // A model's opinion never replaces a stance calculated from the filings; in
    // that case it is kept only as the note below.
    const { data: existing, error: existingError } = await service
      .from('holding_ai_stances')
      .select('model')
      .eq('user_id', user.id)
      .eq('symbol', symbol)
      .maybeSingle()
    if (existingError) throw existingError
    const keptCalculated = isCalculatedStance(existing)

    if (!keptCalculated) {
      const { error } = await service
        .from('holding_ai_stances')
        .upsert(row, { onConflict: 'user_id,symbol' })
      if (error) throw error
    }

    // Attach filing_validation note for drawer
    await service.from('holding_ai_notes').insert({
      user_id: user.id,
      symbol,
      content: `Validation: ${validation}\nAI stance: ${stance} (${row.confidence}%)\n\n${result.rationale}`,
      source: 'filing_validation',
      model: row.model,
      metadata: {
        channel_claims: result.channel_claims,
        filing_evidence: result.filing_evidence,
      },
    })

    await finishAiRun(service, runId, {
      status: 'success',
      counts: {
        symbol,
        stance,
        validation,
        ytChunks: ytChunks.length,
        filingChunks: filingChunks.length,
      },
    })

    return jsonResponse(200, { ok: true, stance: row, keptCalculated })
  } catch (err) {
    if (runId) {
      try {
        const { supabaseUrl, serviceKey } = getSupabaseEnv()
        await finishAiRun(createClient(supabaseUrl, serviceKey), runId, {
          status: 'error',
          error: err instanceof Error ? err.message : 'Cross-check failed',
        })
      } catch {
        // ignore
      }
    }
    const status = (err as { statusCode?: number }).statusCode ?? 500
    return jsonResponse(status, {
      error: err instanceof Error ? err.message : 'Cross-check failed',
    })
  }
}
