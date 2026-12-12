import type { SupabaseClient } from '@supabase/supabase-js'
import {
  PSX_FINANCIALS_ORIGIN,
  SYNC_BUDGET,
  fetchFilingBytes,
  fetchFilingIndex,
  filingStoragePath,
  filingToDocumentRow,
  sha256Hex,
  sniffContentType,
  type DownloadBudget,
  type PsxFiling,
} from './filings.ts'

export const FILINGS_BUCKET = 'filings'

export type DocumentRow = {
  id: string
  symbol: string | null
  external_id: string | null
  source_url: string | null
  parse_state: string
  checksum: string | null
  storage_path: string | null
  fiscal_year: number | null
  published_at: string | null
}

export type FetchOutcome = {
  documentId: string
  externalId: string | null
  skipped?: string
  bytes?: number
  checksum?: string
  storagePath?: string
  contentType?: string
  jobId?: string
}

const DOCUMENT_COLUMNS =
  'id, symbol, external_id, source_url, parse_state, checksum, storage_path, fiscal_year, published_at'

const RETRYABLE_STATES = ['registered', 'failed']

function isRetryableDownloadError(message: string): boolean {
  return /budget|timeout|aborted|truncated|ECONNRESET|socket hang up/i.test(message)
}

async function claimCompany(service: SupabaseClient, symbol: string): Promise<void> {
  const { error } = await service
    .from('companies')
    .upsert({ symbol }, { onConflict: 'symbol', ignoreDuplicates: true })
  if (error) throw new Error(`Could not register ${symbol} in companies: ${error.message}`)
}

/**
 * A download that ran out of time is not a broken document — the file is
 * usually fine, we just could not pull 1 MB over a throttled link. Keep those
 * `registered` so the next attempt (or the patient background path) retries.
 */
async function recordFetchError(
  service: SupabaseClient,
  documentId: string,
  message: string,
): Promise<void> {
  const retryable = isRetryableDownloadError(message)
  await service
    .from('documents')
    .update({
      parse_state: retryable ? 'registered' : 'failed',
      parse_error: message.slice(0, 500),
      updated_at: new Date().toISOString(),
    })
    .eq('id', documentId)
}

export async function discoverDocuments(service: SupabaseClient, symbol: string) {
  const index = await fetchFilingIndex(symbol)
  await claimCompany(service, symbol)

  const ids = index.filings.map((f) => f.externalId)
  const known = new Set<string>()
  if (ids.length) {
    const { data, error } = await service
      .from('documents')
      .select('external_id')
      .eq('source_system', 'psx_financials')
      .in('external_id', ids)
    if (error) throw new Error(`Could not read existing filings: ${error.message}`)
    for (const row of data ?? []) {
      if (row.external_id) known.add(String(row.external_id))
    }
  }

  const missing = index.filings.filter((f) => !known.has(f.externalId))
  if (missing.length) {
    const { error } = await service
      .from('documents')
      .insert(missing.map((f) => filingToDocumentRow(f, symbol)))
    if (error) throw new Error(`Could not register filings: ${error.message}`)
  }

  return {
    symbol,
    discovered: index.filings.length,
    registered: missing.length,
    alreadyKnown: known.size,
    unlinkable: index.skipped,
  }
}

async function enqueueParseJob(
  service: SupabaseClient,
  doc: DocumentRow,
  storagePath: string,
  requestedBy: string | null,
): Promise<string | null> {
  const { data: pending } = await service
    .from('jobs')
    .select('id')
    .eq('kind', 'parse_document')
    .in('status', ['queued', 'running'])
    .contains('payload', { documentId: doc.id })
    .limit(1)
  if (pending?.length) return String(pending[0].id)

  const { data, error } = await service
    .from('jobs')
    .insert({
      user_id: requestedBy,
      kind: 'parse_document',
      payload: { documentId: doc.id, symbol: doc.symbol, storagePath, requestedBy },
    })
    .select('id')
    .single()
  if (error) throw new Error(`Could not enqueue parse job: ${error.message}`)
  return data?.id ? String(data.id) : null
}

/**
 * Download one filing, store it in the `filings` bucket, mark the document
 * fetched, and queue the parser. Idempotent: a re-run with identical bytes is a
 * no-op, and a changed checksum lands under a new object key.
 */
export async function fetchDocument(
  service: SupabaseClient,
  doc: DocumentRow,
  options: {
    force?: boolean
    requestedBy?: string | null
    budget?: DownloadBudget
  } = {},
): Promise<FetchOutcome> {
  const { force = false, requestedBy = null, budget = SYNC_BUDGET } = options
  const base = { documentId: doc.id, externalId: doc.external_id }

  if (!force && !RETRYABLE_STATES.includes(doc.parse_state)) {
    return { ...base, skipped: `already ${doc.parse_state}` }
  }
  if (!doc.external_id) {
    return { ...base, skipped: 'document has no external id' }
  }

  const sourceUrl =
    doc.source_url ??
    `${PSX_FINANCIALS_ORIGIN}/lib/DownloadPDF.php?id=${encodeURIComponent(doc.external_id)}`

  let bytes: Uint8Array
  try {
    bytes = await fetchFilingBytes(sourceUrl, budget)
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Download failed'
    await recordFetchError(service, doc.id, message)
    throw new Error(message, { cause: err })
  }

  const contentType = sniffContentType(bytes)
  if (!contentType) {
    const message = 'Downloaded file is neither PDF nor HTML'
    await recordFetchError(service, doc.id, message)
    throw new Error(message)
  }

  const checksum = sha256Hex(bytes)
  if (!force && doc.checksum === checksum && doc.storage_path) {
    return { ...base, skipped: 'unchanged checksum' }
  }

  const ref: Pick<PsxFiling, 'externalId' | 'fiscalYear' | 'publishedAt'> = {
    externalId: doc.external_id,
    fiscalYear: doc.fiscal_year,
    publishedAt: doc.published_at,
  }
  const ext =
    contentType === 'application/pdf' ? 'pdf' : contentType === 'text/html' ? 'html' : 'txt'
  const storagePath = filingStoragePath(doc.symbol ?? 'UNKNOWN', ref, checksum, ext)

  const { error: uploadError } = await service.storage
    .from(FILINGS_BUCKET)
    .upload(storagePath, Buffer.from(bytes), { contentType, upsert: true })
  if (uploadError) {
    await recordFetchError(service, doc.id, `Upload failed: ${uploadError.message}`)
    throw new Error(`Upload failed for ${doc.external_id}: ${uploadError.message}`)
  }

  const now = new Date().toISOString()
  const { error: updateError } = await service
    .from('documents')
    .update({
      storage_path: storagePath,
      checksum,
      fetched_at: now,
      updated_at: now,
      parse_state: 'fetched',
      parse_error: null,
      page_count: null,
    })
    .eq('id', doc.id)
  if (updateError) {
    throw new Error(`Could not mark ${doc.external_id} fetched: ${updateError.message}`)
  }

  const jobId = await enqueueParseJob(
    service,
    { ...doc, storage_path: storagePath, checksum },
    storagePath,
    requestedBy,
  )

  return {
    ...base,
    bytes: bytes.byteLength,
    checksum,
    storagePath,
    contentType,
    jobId: jobId ?? undefined,
  }
}

export async function loadDocument(
  service: SupabaseClient,
  lookup: { documentId?: unknown; symbol?: string; externalId?: unknown },
): Promise<DocumentRow> {
  if (lookup.documentId) {
    const { data, error } = await service
      .from('documents')
      .select(DOCUMENT_COLUMNS)
      .eq('id', String(lookup.documentId))
      .maybeSingle()
    if (error) throw new Error(`Could not load document: ${error.message}`)
    if (!data) throw Object.assign(new Error('Document not found'), { statusCode: 404 })
    return data as DocumentRow
  }

  const symbol = lookup.symbol
  const externalId = String(lookup.externalId ?? '')
  if (!symbol || !externalId) {
    throw Object.assign(new Error('Pass documentId, or symbol + externalId'), { statusCode: 400 })
  }
  const { data, error } = await service
    .from('documents')
    .select(DOCUMENT_COLUMNS)
    .eq('source_system', 'psx_financials')
    .eq('symbol', symbol)
    .eq('external_id', externalId)
    .maybeSingle()
  if (error) throw new Error(`Could not load document: ${error.message}`)
  if (!data) {
    throw Object.assign(new Error('Document not registered — run discover first'), {
      statusCode: 404,
    })
  }
  return data as DocumentRow
}

export async function listPendingDocuments(
  service: SupabaseClient,
  symbol: string,
  limit: number,
): Promise<DocumentRow[]> {
  const { data, error } = await service
    .from('documents')
    .select(DOCUMENT_COLUMNS)
    .eq('source_system', 'psx_financials')
    .eq('symbol', symbol)
    .in('parse_state', RETRYABLE_STATES)
    .order('published_at', { ascending: false, nullsFirst: false })
    .limit(limit)
  if (error) throw new Error(`Could not list pending filings: ${error.message}`)
  return (data ?? []) as DocumentRow[]
}
