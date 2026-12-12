import type { Handler } from '@netlify/functions'
import { aiCorsHeaders, jsonResponse, requireUser } from './_shared/ai-auth.ts'
import { deepseekChat } from './_shared/deepseek.ts'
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
    const plan = body.plan
    if (!plan || typeof plan !== 'object') {
      return jsonResponse(400, { error: 'plan (suggestShareBuys result) is required' })
    }

    const snapshot = await buildPortfolioSnapshot(service, user.id)
    const symbols: string[] = Array.isArray(plan.suggestions)
      ? plan.suggestions.map((s: { symbol?: string }) => String(s.symbol ?? '').toUpperCase())
      : []

    const { data: stances } = await service
      .from('holding_ai_stances')
      .select('symbol, stance, validation, confidence, rationale, generated_at')
      .eq('user_id', user.id)
      .in('symbol', symbols.length ? symbols : ['__none__'])

    const explanation = await deepseekChat([
      {
        role: 'system',
        content: `Explain an existing share-buy plan from portfolio math. Do not invent new quantities.
Reference Top N / custom / watchlist buckets, allocation gaps, and any AI stances (buy/hold/sell/watch) with filing validation.
Flag conflicts (e.g. planner suggests buy but stance is sell).
Not financial advice. Markdown, concise.`,
      },
      {
        role: 'user',
        content: JSON.stringify({
          snapshotSummary: {
            primaryIndex: snapshot.primaryIndex,
            topNCount: snapshot.topNCount,
            topNBudgetPct: snapshot.topNBudgetPct,
            allocation: snapshot.allocation,
            totalMarketValue: snapshot.totalMarketValue,
          },
          plan,
          stances: stances ?? [],
        }),
      },
    ])

    return jsonResponse(200, {
      ok: true,
      explanation,
      stances: stances ?? [],
    })
  } catch (err) {
    const status = (err as { statusCode?: number }).statusCode ?? 500
    return jsonResponse(status, {
      error: err instanceof Error ? err.message : 'Planner explain failed',
    })
  }
}
