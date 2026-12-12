import type { Handler } from '@netlify/functions'
import { aiCorsHeaders, jsonResponse, requireUser } from './_shared/ai-auth.ts'
import { deepseekChatJson } from './_shared/deepseek.ts'
import { formatChunksForPrompt, retrieveChunks } from './_shared/ai-retrieve.ts'
import { buildPortfolioSnapshot } from './_shared/portfolio-snapshot.ts'

type InsightResult = {
  strengths: string[]
  weaknesses: string[]
  agreement: string
  conflict: string
  summary: string
  disclaimer: string
}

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
    const symbol = String(body.symbol ?? '')
      .replace(/XD$/i, '')
      .trim()
      .toUpperCase()
    if (!symbol) return jsonResponse(400, { error: 'symbol is required' })

    const snapshot = await buildPortfolioSnapshot(service, user.id)
    const holding = snapshot.holdings.find((h) => h.symbol === symbol) ?? null
    const onWatch = snapshot.watchlist.includes(symbol)
    if (!holding && !onWatch) {
      return jsonResponse(400, {
        error: 'Symbol must be in holdings or watchlist.',
      })
    }

    const [{ data: stance }, { data: notes }, chunks] = await Promise.all([
      service
        .from('holding_ai_stances')
        .select('*')
        .eq('user_id', user.id)
        .eq('symbol', symbol)
        .maybeSingle(),
      service
        .from('holding_ai_notes')
        .select('*')
        .eq('user_id', user.id)
        .eq('symbol', symbol)
        .order('created_at', { ascending: false })
        .limit(5),
      retrieveChunks(service, user.id, `${symbol} financials announcements outlook`, {
        allowlist: [symbol],
        matchCount: 10,
      }),
    ])

    const insight = await deepseekChatJson<InsightResult>(
      [
        {
          role: 'system',
          content: `You analyze one PSX symbol for a retail portfolio.
Return JSON: strengths[], weaknesses[], agreement, conflict, summary, disclaimer.
Quant from portfolio first; qualitative from YouTube notes and DPS filings.
Explicitly note agreement/conflict between channel commentary and filings.
Prefer filings for numbers. Not financial advice.`,
        },
        {
          role: 'user',
          content: JSON.stringify({
            symbol,
            holding,
            onWatch,
            inTopN: snapshot.topNSymbols.includes(symbol),
            allocation: snapshot.allocation,
            primaryIndex: snapshot.primaryIndex,
            stance,
            notes: notes ?? [],
            chunks: formatChunksForPrompt(chunks),
          }),
        },
      ],
      { temperature: 0.25 },
    )

    return jsonResponse(200, {
      ok: true,
      symbol,
      insight,
      stance: stance ?? null,
      notes: notes ?? [],
      citations: chunks.map((c) => ({
        id: c.id,
        source_type: c.source_type,
        title: c.title,
        url: c.url,
        published_at: c.published_at,
      })),
    })
  } catch (err) {
    const status = (err as { statusCode?: number }).statusCode ?? 500
    return jsonResponse(status, {
      error: err instanceof Error ? err.message : 'Insight failed',
    })
  }
}
