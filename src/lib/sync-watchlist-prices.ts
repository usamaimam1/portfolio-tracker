import { supabase } from './supabase'

const SYNC_URL = import.meta.env.VITE_WATCHLIST_PRICES_URL ?? '/api/sync-watchlist-prices'

async function parseResponseError(res: Response): Promise<string> {
  try {
    const body = await res.json()
    if (typeof body?.error === 'string') return body.error
  } catch {
    // ignore
  }
  return `Watchlist price sync failed (${res.status})`
}

export async function invokeSyncWatchlistPrices(symbols: string[]) {
  const {
    data: { session },
  } = await supabase.auth.getSession()

  if (!session) {
    throw new Error('Please sign in again to refresh watchlist prices.')
  }

  const unique = [...new Set(symbols.map((s) => s.trim().toUpperCase()).filter(Boolean))]
  if (unique.length === 0) {
    return { ok: true as const, requested: 0, updated: 0, historyRows: 0, missing: [] as string[] }
  }

  const res = await fetch(SYNC_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${session.access_token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ symbols: unique }),
  }).catch(() => null)

  if (!res) {
    throw new Error(
      'Watchlist price API is unavailable. Run `netlify dev` (not `npm run dev`) so /api/sync-watchlist-prices is served.',
    )
  }

  let body: {
    ok?: boolean
    error?: string
    requested?: number
    updated?: number
    historyRows?: number
    missing?: string[]
  } = {}

  try {
    body = await res.json()
  } catch {
    // ignore non-json
  }

  if (!res.ok || body.error) {
    const message = body.error ?? (await parseResponseError(res))
    if (res.status === 502 || res.status === 504 || /ECONNREFUSED|Failed to fetch|NetworkError/i.test(message)) {
      throw new Error(
        'Watchlist price API is unavailable. Run `netlify dev` (not `npm run dev`) so /api/sync-watchlist-prices is served.',
      )
    }
    throw new Error(message)
  }

  return {
    ok: true as const,
    requested: body.requested ?? unique.length,
    updated: body.updated ?? 0,
    historyRows: body.historyRows ?? 0,
    missing: body.missing ?? [],
  }
}
