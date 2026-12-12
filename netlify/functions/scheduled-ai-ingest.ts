import type { Config, Handler, HandlerEvent } from '@netlify/functions'
import { createClient } from '@supabase/supabase-js'
import { getSupabaseEnv, isCron, jsonResponse, aiCorsHeaders } from './_shared/ai-auth.ts'

async function invokeLocal(path: string, body: Record<string, unknown>) {
  const base = process.env.URL || process.env.DEPLOY_PRIME_URL || 'http://127.0.0.1:8888'
  const cronSecret = process.env.CRON_SECRET ?? ''
  const res = await fetch(`${base}/.netlify/functions/${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(cronSecret ? { 'x-cron-secret': cronSecret } : {}),
    },
    body: JSON.stringify(body),
  })
  try {
    return await res.json()
  } catch {
    return { error: `Non-JSON response (${res.status})` }
  }
}

async function runForUser(userId: string, symbol?: string | null) {
  const youtube = await invokeLocal('ai-ingest-youtube', { userId })
  const dps = await invokeLocal('ai-ingest-dps-company', {
    userId,
    symbol: symbol ?? null,
  })
  return { youtube, dps }
}

export const handler: Handler = async (event: HandlerEvent) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: aiCorsHeaders, body: '' }
  }

  const body = event.body ? JSON.parse(event.body) : {}
  const cron = isCron(event)

  if (!cron) {
    const authHeader = event.headers.authorization ?? event.headers.Authorization
    if (!authHeader?.startsWith('Bearer ')) {
      return jsonResponse(401, { error: 'Unauthorized' })
    }
    const { supabaseUrl, anonKey } = getSupabaseEnv()
    const client = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    })
    const {
      data: { user },
    } = await client.auth.getUser()
    if (!user) return jsonResponse(401, { error: 'Unauthorized' })
    const results = await runForUser(user.id, body.symbol)
    return jsonResponse(200, { ok: true, userId: user.id, results })
  }

  const userId = String(body.userId ?? process.env.AI_DEFAULT_USER_ID ?? '')
  if (!userId) {
    return jsonResponse(400, {
      error: 'Set AI_DEFAULT_USER_ID or pass userId for scheduled AI ingest.',
    })
  }

  const results = await runForUser(userId, body.symbol)
  return jsonResponse(200, { ok: true, userId, results })
}

/** After market close weekdays (~17:30 PKT ≈ 12:30 UTC). One YT + one DPS per run. */
export default async () => {
  const userId = process.env.AI_DEFAULT_USER_ID
  if (!userId) {
    return {
      statusCode: 200,
      body: JSON.stringify({ ok: true, skipped: 'AI_DEFAULT_USER_ID not set' }),
    }
  }
  try {
    const results = await runForUser(userId)
    return { statusCode: 200, body: JSON.stringify({ ok: true, userId, results }) }
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Scheduled AI ingest failed'
    console.error(message)
    return { statusCode: 500, body: JSON.stringify({ error: message }) }
  }
}

export const config: Config = {
  schedule: '30 12 * * 1-5',
}
