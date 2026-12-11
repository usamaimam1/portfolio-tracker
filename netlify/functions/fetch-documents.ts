import type { Handler } from '@netlify/functions'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import {
  aiCorsHeaders,
  getSupabaseEnv,
  isCron,
  jsonResponse,
  requireUser,
} from './_shared/ai-auth.ts'
import { normalizeSymbol } from './_shared/psx-parser.ts'
import { SYNC_BUDGET } from './_shared/filings.ts'
import {
  discoverDocuments,
  fetchDocument,
  listPendingDocuments,
  loadDocument,
  type FetchOutcome,
} from './_shared/filings-store.ts'

const MAX_FETCH_PER_RUN = 5
/** Netlify caps synchronous functions at 60 s; stop early and let the caller re-run. */
const RUN_BUDGET_MS = 35_000

async function runBatch(
  service: SupabaseClient,
  symbol: string,
  limit: number,
  requestedBy: string | null,
) {
  const discover = await discoverDocuments(service, symbol)
  const pending = await listPendingDocuments(service, symbol, limit)

  const startedAt = Date.now()
  const fetched: FetchOutcome[] = []
  const errors: { documentId: string; externalId: string | null; error: string }[] = []
  let stoppedEarly = false

  for (const doc of pending) {
    if (Date.now() - startedAt > RUN_BUDGET_MS) {
      stoppedEarly = true
      break
    }
    try {
      fetched.push(await fetchDocument(service, doc, { requestedBy, budget: SYNC_BUDGET }))
    } catch (err) {
      errors.push({
        documentId: doc.id,
        externalId: doc.external_id,
        error: err instanceof Error ? err.message : 'Fetch failed',
      })
    }
  }

  return {
    ok: true,
    action: 'run',
    ...discover,
    attempted: pending.length,
    fetched,
    errors,
    stoppedEarly,
    hint: stoppedEarly
      ? 'PSX throttles downloads to ~10-20 KB/s; use fetch-document-background for the rest.'
      : undefined,
  }
}

export const handler: Handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: aiCorsHeaders, body: '' }
  }
  if (event.httpMethod !== 'POST') {
    return jsonResponse(405, { error: 'Method not allowed' })
  }

  try {
    const body = (event.body ? JSON.parse(event.body) : {}) as Record<string, unknown>
    const cron = isCron(event)

    let service: SupabaseClient
    let requestedBy: string | null = null
    if (cron) {
      const { supabaseUrl, serviceKey } = getSupabaseEnv()
      service = createClient(supabaseUrl, serviceKey)
    } else {
      const auth = await requireUser(event)
      service = auth.service
      requestedBy = auth.user.id
    }

    const action = String(body.action ?? 'run')

    if (action === 'discover') {
      const symbol = normalizeSymbol(String(body.symbol ?? ''))
      if (!symbol) return jsonResponse(400, { error: 'discover needs a symbol' })
      const result = await discoverDocuments(service, symbol)
      return jsonResponse(200, { ok: true, action: 'discover', ...result })
    }

    if (action === 'fetch') {
      const doc = await loadDocument(service, {
        documentId: body.documentId,
        symbol: normalizeSymbol(String(body.symbol ?? '')),
        externalId: body.externalId,
      })
      try {
        const outcome = await fetchDocument(service, doc, {
          force: Boolean(body.force),
          requestedBy,
          budget: SYNC_BUDGET,
        })
        return jsonResponse(200, { ok: true, action: 'fetch', ...outcome })
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Fetch failed'
        const retryable = /budget|timeout|aborted|truncated/i.test(message)
        if (!retryable) throw err
        return jsonResponse(200, {
          ok: false,
          action: 'fetch',
          retryable,
          documentId: doc.id,
          externalId: doc.external_id,
          error: message,
          hint: 'PSX throttles PDFs to ~10-20 KB/s — POST this document to fetch-document-background.',
        })
      }
    }

    if (action === 'run') {
      const symbol = normalizeSymbol(String(body.symbol ?? ''))
      if (!symbol) return jsonResponse(400, { error: 'run needs a symbol' })
      const limit = Math.min(Math.max(Number(body.limit ?? 3) || 3, 1), MAX_FETCH_PER_RUN)
      return jsonResponse(200, await runBatch(service, symbol, limit, requestedBy))
    }

    return jsonResponse(400, { error: `Unknown action "${action}"` })
  } catch (err) {
    const status = (err as { statusCode?: number }).statusCode ?? 500
    return jsonResponse(status, {
      error: err instanceof Error ? err.message : 'Filing fetch failed',
    })
  }
}
