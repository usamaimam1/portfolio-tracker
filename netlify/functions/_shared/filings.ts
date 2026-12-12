import { createHash } from 'node:crypto'
import { PSX_FETCH_HEADERS } from './psx-parser.ts'

export const PSX_FINANCIALS_ORIGIN = 'https://financials.psx.com.pk'
export const PSX_FILING_INDEX_URL = `${PSX_FINANCIALS_ORIGIN}/annQtrStmts.php`

/** Mirrors the `filings` bucket limit in migration 019 (25 MB), minus headroom. */
export const MAX_FILING_BYTES = 20 * 1024 * 1024

export type DocKind =
  | 'annual'
  | 'q1'
  | 'q2'
  | 'q3'
  | 'q4'
  | 'announcement'
  | 'transcript'
  | 'note'
  | 'other'

export type PsxFiling = {
  /** Stable id from the download URL, e.g. `276333` or `FFC-Q1-2013`. */
  externalId: string
  sourceUrl: string
  /** Anchor label as published by PSX, e.g. `Annual` or `Quarterly`. */
  label: string
  docKind: DocKind
  title: string
  /** `YYYY-MM-DD`, or null when PSX only publishes a fiscal year. */
  periodEnd: string | null
  fiscalYear: number | null
  /** Calendar quarter implied by `periodEnd`. See `classifyPeriod`. */
  quarter: number | null
  publishedAt: string | null
}

export type FilingIndexParse = {
  symbol: string
  filings: PsxFiling[]
  /** Rows PSX returned without a usable document link. */
  skipped: number
}

export type DocumentRow = {
  symbol: string
  doc_kind: DocKind
  title: string
  source_system: 'psx_financials'
  external_id: string
  source_url: string
  period_end: string | null
  fiscal_year: number | null
  quarter: number | null
  consolidated: null
  published_at: string | null
  parse_state: 'registered'
}

function stripTags(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {}
}

/**
 * PSX encodes the document id in the anchor href, in one of two shapes:
 *   lib/DownloadPDF.php?id=276333
 *   https://dps.psx.com.pk/download/document/276333.pdf
 */
export function extractExternalId(reportsHtml: string): string | null {
  const download = reportsHtml.match(/DownloadPDF\.php\?id=([^"'&\s]+)/i)
  if (download) return decodeURIComponent(download[1]).trim()
  const dps = reportsHtml.match(/download\/document\/([^"'&\s]+?)\.pdf/i)
  if (dps) return decodeURIComponent(dps[1]).trim()
  return null
}

export function quarterFromDate(isoDate: string): number | null {
  const month = Number(isoDate.slice(5, 7))
  if (month === 3) return 1
  if (month === 6) return 2
  if (month === 9) return 3
  if (month === 12) return 4
  return null
}

/**
 * PSX reports a period *end date*, not a fiscal label, so the quarter we derive
 * is the calendar quarter that date falls in. For a December year-end company
 * that matches the fiscal quarter; for others the mapping happens later, when
 * the parser reads the actual fiscal year off the statement.
 */
export function classifyPeriod(
  periodEnded: string,
  label: string,
): Pick<PsxFiling, 'docKind' | 'periodEnd' | 'fiscalYear' | 'quarter'> {
  const dateMatch = periodEnded.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (dateMatch) {
    const fiscalYear = Number(dateMatch[1])
    const iso = periodEnded
    if (/annual|yearly/i.test(label)) {
      return { docKind: 'annual', periodEnd: iso, fiscalYear, quarter: null }
    }
    const quarter = quarterFromDate(iso)
    return {
      docKind: quarter ? (`q${quarter}` as DocKind) : 'other',
      periodEnd: iso,
      fiscalYear,
      quarter,
    }
  }

  const yearOnly = periodEnded.match(/^(\d{4})$/)
  if (yearOnly) {
    const fiscalYear = Number(yearOnly[1])
    return { docKind: 'annual', periodEnd: null, fiscalYear, quarter: null }
  }

  return { docKind: 'other', periodEnd: null, fiscalYear: null, quarter: null }
}

export function parseFilingIndex(payload: unknown, symbol: string): FilingIndexParse {
  if (!Array.isArray(payload)) {
    throw new Error(`Unexpected PSX filing index response for ${symbol}: expected an array`)
  }

  const filings: PsxFiling[] = []
  let skipped = 0

  for (const raw of payload) {
    const row = asRecord(raw)
    const reportsHtml = String(row.Reports ?? row.reports ?? '')
    const externalId = extractExternalId(reportsHtml)
    if (!externalId) {
      skipped += 1
      continue
    }

    const label = stripTags(reportsHtml).slice(0, 40) || 'Filing'
    const periodEnded = String(row.period_ended ?? row.periodEnded ?? '').trim()
    const posted = String(row.posting_date ?? row.postingDate ?? '').trim()
    const publishedAt = /^\d{4}-\d{2}-\d{2}$/.test(posted) ? `${posted}T00:00:00.000Z` : null

    const period = classifyPeriod(periodEnded, label)
    filings.push({
      externalId,
      sourceUrl: `${PSX_FINANCIALS_ORIGIN}/lib/DownloadPDF.php?id=${encodeURIComponent(externalId)}`,
      label,
      title: `${symbol} ${label} ${period.periodEnd ?? period.fiscalYear ?? externalId}`.trim(),
      publishedAt,
      ...period,
    })
  }

  return { symbol, filings, skipped }
}

export function filingToDocumentRow(filing: PsxFiling, symbol: string): DocumentRow {
  return {
    symbol,
    doc_kind: filing.docKind,
    title: filing.title,
    source_system: 'psx_financials',
    external_id: filing.externalId,
    source_url: filing.sourceUrl,
    period_end: filing.periodEnd,
    fiscal_year: filing.fiscalYear,
    quarter: filing.quarter,
    consolidated: null,
    published_at: filing.publishedAt,
    parse_state: 'registered',
  }
}

/**
 * Deterministic object path. The checksum suffix means a re-published document
 * with the same id but different bytes lands on a new key instead of silently
 * overwriting the copy the extractor already read.
 */
export function filingStoragePath(
  symbol: string,
  filing: Pick<PsxFiling, 'externalId' | 'fiscalYear' | 'publishedAt'>,
  checksum: string,
  ext = 'pdf',
): string {
  const safeSymbol = symbol.replace(/[^A-Za-z0-9._-]+/g, '_') || 'UNKNOWN'
  const safeId = filing.externalId.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 80) || 'filing'
  const yearSeg = filing.fiscalYear ?? filing.publishedAt?.slice(0, 4) ?? 'unknown'
  return `${safeSymbol}/${yearSeg}/${safeId}-${checksum.slice(0, 10)}.${ext}`
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/** Trust the bytes, not the header: PSX serves WAF error pages with a 200. */
export function sniffContentType(bytes: Uint8Array): 'application/pdf' | 'text/html' | 'text/plain' | null {
  if (bytes.byteLength >= 5 && Buffer.from(bytes.subarray(0, 5)).toString('latin1') === '%PDF-') {
    return 'application/pdf'
  }
  const head = Buffer.from(bytes.subarray(0, 1024)).toString('utf8').toLowerCase()
  if (head.includes('<html') || head.includes('<!doctype html')) return 'text/html'
  if (bytes.byteLength > 0 && !head.includes('\u0000')) return 'text/plain'
  return null
}

export async function fetchFilingIndex(symbol: string): Promise<FilingIndexParse> {
  const res = await fetch(PSX_FILING_INDEX_URL, {
    method: 'POST',
    headers: {
      ...PSX_FETCH_HEADERS,
      Accept: 'application/json, text/javascript, */*; q=0.01',
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      'X-Requested-With': 'XMLHttpRequest',
      Origin: PSX_FINANCIALS_ORIGIN,
      Referer: `${PSX_FINANCIALS_ORIGIN}/`,
    },
    body: new URLSearchParams({ name: 'get_comp_data', smbCode: symbol }).toString(),
    signal: AbortSignal.timeout(20_000),
  })
  if (!res.ok) {
    throw new Error(`PSX filing index failed for ${symbol} (${res.status})`)
  }
  const text = await res.text()
  let payload: unknown
  try {
    payload = JSON.parse(text)
  } catch {
    throw new Error(`PSX filing index returned non-JSON for ${symbol} (${text.slice(0, 120)})`)
  }
  return parseFilingIndex(payload, symbol)
}

export type DownloadBudget = {
  /** Give up when no bytes arrive for this long: PSX parks the connection once done. */
  idleMs: number
  /** Hard cap on wall-clock time for one file. */
  deadlineMs: number
}

/**
 * PSX serves filings at roughly 10-20 KB/s, so a 1 MB statement takes a minute
 * or more. Callers pick a budget that fits their runtime.
 */
export const SYNC_BUDGET: DownloadBudget = { idleMs: 6_000, deadlineMs: 40_000 }
/** For Netlify background functions, which may run for up to 15 minutes. */
export const PATIENT_BUDGET: DownloadBudget = { idleMs: 30_000, deadlineMs: 12 * 60_000 }

class IdleTimeout extends Error {}

function timeoutAfter<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new IdleTimeout(`no data in ${ms} ms`)), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

function isPdf(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 5 && Buffer.from(bytes.subarray(0, 5)).toString('latin1') === '%PDF-'
}

function endsWithPdfEof(bytes: Uint8Array): boolean {
  if (!isPdf(bytes)) return false
  return Buffer.from(bytes.subarray(Math.max(0, bytes.byteLength - 1024)))
    .toString('latin1')
    .includes('%%EOF')
}

/**
 * Read a response body until it is obviously complete.
 *
 * `response.arrayBuffer()` is not safe against PSX: the server streams the PDF
 * and then parks the chunked connection, so the stream may never end. We stop
 * on the first of: stream end, declared content-length, idle gap, or the
 * deadline — and reject a PDF without its `%%EOF` trailer, because that is a
 * truncated file rather than a complete one.
 */
export async function readResponseBody(
  res: Response,
  budget: DownloadBudget = SYNC_BUDGET,
): Promise<Uint8Array> {
  const declared = Number(res.headers.get('content-length') ?? 0)
  if (declared > MAX_FILING_BYTES) {
    throw new Error(`Filing is ${declared} bytes, over the ${MAX_FILING_BYTES} byte limit`)
  }
  if (!res.body) {
    throw new Error('Filing download returned no body')
  }

  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  const startedAt = Date.now()

  try {
    for (;;) {
      const elapsed = Date.now() - startedAt
      const remaining = budget.deadlineMs - elapsed
      if (remaining <= 0) {
        throw new Error(`Filing download exceeded the ${budget.deadlineMs} ms budget`)
      }

      let step: ReadableStreamReadResult<Uint8Array>
      try {
        step = await timeoutAfter(reader.read(), Math.min(budget.idleMs, remaining))
      } catch (err) {
        // An idle gap after real data means PSX finished sending and is just
        // holding the socket open.
        if (err instanceof IdleTimeout && total > 0) break
        throw err
      }

      if (step.done) break
      const chunk = step.value
      if (!chunk?.byteLength) continue

      total += chunk.byteLength
      if (total > MAX_FILING_BYTES) {
        throw new Error(`Filing exceeds the ${MAX_FILING_BYTES} byte limit`)
      }
      chunks.push(chunk)

      if (declared > 0 && total >= declared) break
    }
  } finally {
    void reader.cancel().catch(() => {})
  }

  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }

  if (bytes.byteLength === 0) {
    throw new Error('Filing download returned an empty body')
  }
  if (isPdf(bytes) && !endsWithPdfEof(bytes)) {
    throw new Error(
      `Downloaded PDF looks truncated (${bytes.byteLength} bytes, no %%EOF trailer)`,
    )
  }
  return bytes
}

export async function fetchFilingBytes(
  url: string,
  budget: DownloadBudget = SYNC_BUDGET,
): Promise<Uint8Array> {
  const res = await fetch(url, {
    headers: { ...PSX_FETCH_HEADERS, Accept: 'application/pdf,text/html,*/*' },
    redirect: 'follow',
    signal: AbortSignal.timeout(budget.deadlineMs + 15_000),
  })
  if (!res.ok) {
    throw new Error(`Filing download failed (${res.status}) from ${url}`)
  }
  return readResponseBody(res, budget)
}
