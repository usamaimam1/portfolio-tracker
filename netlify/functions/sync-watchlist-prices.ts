import type { Handler } from '@netlify/functions'
import { createClient } from '@supabase/supabase-js'
import { normalizeSymbol } from './_shared/psx-parser.ts'
import { runWatchlistPriceSync } from './_shared/watchlist-prices.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type',
  'Content-Type': 'application/json',
}

export const handler: Handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: corsHeaders, body: '' }
  }

  if (event.httpMethod !== 'POST') {
    return {
      statusCode: 405,
      headers: corsHeaders,
      body: JSON.stringify({ error: 'Method not allowed' }),
    }
  }

  const supabaseUrl = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  const anonKey = process.env.VITE_SUPABASE_ANON_KEY ?? process.env.SUPABASE_ANON_KEY

  if (!supabaseUrl || !serviceKey || !anonKey) {
    return {
      statusCode: 500,
      headers: corsHeaders,
      body: JSON.stringify({ error: 'Missing Supabase environment variables on Netlify.' }),
    }
  }

  const authHeader = event.headers.authorization ?? event.headers.Authorization
  if (!authHeader?.startsWith('Bearer ')) {
    return {
      statusCode: 401,
      headers: corsHeaders,
      body: JSON.stringify({ error: 'Unauthorized — sign in and try again.' }),
    }
  }

  const supabaseUser = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  })

  const {
    data: { user },
    error: authError,
  } = await supabaseUser.auth.getUser()

  if (authError || !user) {
    return {
      statusCode: 401,
      headers: corsHeaders,
      body: JSON.stringify({ error: authError?.message ?? 'Unauthorized' }),
    }
  }

  let requestedSymbols: string[] = []
  if (event.body) {
    try {
      const body = JSON.parse(event.body) as { symbols?: unknown }
      if (Array.isArray(body.symbols)) {
        requestedSymbols = body.symbols
          .filter((value): value is string => typeof value === 'string')
          .map(normalizeSymbol)
      }
    } catch {
      // ignore
    }
  }

  const supabase = createClient(supabaseUrl, serviceKey)

  const { data: watchRows, error: watchError } = await supabase
    .from('watchlist_items')
    .select('symbol')
    .eq('user_id', user.id)

  if (watchError) {
    return {
      statusCode: 500,
      headers: corsHeaders,
      body: JSON.stringify({ error: watchError.message }),
    }
  }

  const allowed = new Set(
    ((watchRows ?? []) as Array<{ symbol: string }>).map((row) => normalizeSymbol(row.symbol)),
  )
  const symbols =
    requestedSymbols.length > 0
      ? requestedSymbols.filter((symbol) => allowed.has(symbol))
      : [...allowed]

  try {
    const result = await runWatchlistPriceSync(supabase, symbols)
    return {
      statusCode: 200,
      headers: corsHeaders,
      body: JSON.stringify({ ok: true, ...result }),
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Watchlist price sync failed'
    console.error('netlify sync-watchlist-prices:', message)
    return {
      statusCode: 500,
      headers: corsHeaders,
      body: JSON.stringify({ error: message }),
    }
  }
}
