import type { Handler } from '@netlify/functions'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { getSupabaseEnv, isCron, requireUser } from './_shared/ai-auth.ts'
import { normalizeSymbol } from './_shared/psx-parser.ts'
import { PATIENT_BUDGET } from './_shared/filings.ts'
import { fetchDocument, loadDocument } from './_shared/filings-store.ts'

/**
 * Download one PSX filing without a 60 s ceiling.
 *
 * PSX serves documents at roughly 10-20 KB/s per connection and ignores Range
 * requests, so a 1 MB statement takes a minute or more and an annual report ten
 * minutes. Netlify background functions (file name ends in `-background`) run
 * for up to 15 minutes, which is the only way to finish those transfers without
 * a self-hosted worker.
 *
 * The caller gets a 202 immediately and cannot see the outcome; the document row
 * (`parse_state`, `parse_error`) and the `jobs` table are the source of truth.
 */
export const handler: Handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method not allowed' }) }
  }

  const startedAt = Date.now()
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

    const doc = await loadDocument(service, {
      documentId: body.documentId,
      symbol: normalizeSymbol(String(body.symbol ?? '')),
      externalId: body.externalId,
    })

    const outcome = await fetchDocument(service, doc, {
      force: Boolean(body.force),
      requestedBy,
      budget: PATIENT_BUDGET,
    })

    console.log(
      `[fetch-document-background] ${doc.symbol ?? '?'} ${doc.external_id} -> ${outcome.skipped ?? outcome.storagePath} in ${Date.now() - startedAt} ms`,
    )
    return { statusCode: 202, body: JSON.stringify({ ok: true, ...outcome }) }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Background fetch failed'
    console.error(`[fetch-document-background] failed after ${Date.now() - startedAt} ms: ${message}`)
    return { statusCode: 500, body: JSON.stringify({ ok: false, error: message }) }
  }
}
