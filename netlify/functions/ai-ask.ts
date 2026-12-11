import type { Handler } from '@netlify/functions'
import { aiCorsHeaders, jsonResponse, requireUser } from './_shared/ai-auth.ts'
import { deepseekChat } from './_shared/deepseek.ts'
import { formatChunksForPrompt, retrieveChunks } from './_shared/ai-retrieve.ts'
import { buildPortfolioSnapshot } from './_shared/portfolio-snapshot.ts'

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
    const question = String(body.question ?? '').trim()
    if (!question) return jsonResponse(400, { error: 'question is required' })

    const snapshot = await buildPortfolioSnapshot(service, user.id)
    const chunks = await retrieveChunks(service, user.id, question, {
      allowlist: snapshot.allowlist,
      matchCount: 8,
    })

    const system = `You are a portfolio research assistant for a Pakistani equity (PSX) investor.
Answer using the portfolio snapshot and retrieved research chunks.
Always cite: portfolio figures, YouTube clips, and DPS filings (dps.psx.com.pk/company/{SYM}) when used.
Prefer filings for hard numbers; treat YouTube as opinion/context.
Never give personalized financial advice; end with a brief "not financial advice" note when discussing buy/sell.
If evidence is missing, say so.`

    const userPrompt = `PORTFOLIO SNAPSHOT (JSON):
${JSON.stringify(snapshot, null, 2)}

RETRIEVED CHUNKS:
${formatChunksForPrompt(chunks)}

QUESTION:
${question}

Respond in markdown with a short answer, then bullet citations grouped by portfolio / youtube / dps when applicable.`

    const answer = await deepseekChat([
      { role: 'system', content: system },
      { role: 'user', content: userPrompt },
    ])

    return jsonResponse(200, {
      ok: true,
      answer,
      snapshotSummary: {
        totalMarketValue: snapshot.totalMarketValue,
        holdingCount: snapshot.holdings.length,
        watchlistCount: snapshot.watchlist.length,
        topNGapPct: snapshot.allocation.topNGapPct,
      },
      citations: chunks.map((c) => ({
        id: c.id,
        source_type: c.source_type,
        title: c.title,
        url: c.url,
        symbol_tags: c.symbol_tags,
        published_at: c.published_at,
        excerpt: c.content.slice(0, 220),
        similarity: c.similarity,
      })),
    })
  } catch (err) {
    const status = (err as { statusCode?: number }).statusCode ?? 500
    return jsonResponse(status, {
      error: err instanceof Error ? err.message : 'Ask failed',
    })
  }
}
