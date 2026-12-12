import type { Handler } from '@netlify/functions'
import { createClient } from '@supabase/supabase-js'
import {
  aiCorsHeaders,
  getSupabaseEnv,
  isCron,
  jsonResponse,
  requireUser,
} from './_shared/ai-auth.ts'
import {
  fetchDocumentText,
  fetchDpsCompanyPage,
  parseDpsCompanyHtml,
} from './_shared/dps-company.ts'
import { buildPortfolioSnapshot } from './_shared/portfolio-snapshot.ts'
import {
  checksum,
  finishAiRun,
  startAiRun,
  upsertDocumentWithChunks,
} from './_shared/ai-store.ts'

export const handler: Handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: aiCorsHeaders, body: '' }
  }
  if (event.httpMethod !== 'POST') {
    return jsonResponse(405, { error: 'Method not allowed' })
  }

  let runId: string | undefined
  try {
    const body = event.body ? JSON.parse(event.body) : {}
    const cron = isCron(event)
    let userId: string
    let service: ReturnType<typeof createClient>

    if (cron) {
      const { supabaseUrl, serviceKey } = getSupabaseEnv()
      service = createClient(supabaseUrl, serviceKey)
      userId = String(body.userId ?? process.env.AI_DEFAULT_USER_ID ?? '')
      if (!userId) {
        return jsonResponse(400, { error: 'Cron ingest requires userId or AI_DEFAULT_USER_ID' })
      }
    } else {
      const auth = await requireUser(event)
      userId = auth.user.id
      service = auth.service
    }

    const snapshot = await buildPortfolioSnapshot(service, userId)
    let symbol = String(body.symbol ?? '')
      .replace(/XD$/i, '')
      .trim()
      .toUpperCase()

    if (!symbol) {
      // Pick next allowlist symbol without a recent successful financials doc today
      const today = new Date().toISOString().slice(0, 10)
      const { data: recent } = await service
        .from('ai_documents')
        .select('symbol, updated_at')
        .eq('user_id', userId)
        .eq('source_type', 'psx_financials')
        .gte('updated_at', `${today}T00:00:00.000Z`)
      const done = new Set((recent ?? []).map((r: { symbol: string | null }) => r.symbol))
      symbol = snapshot.allowlist.find((s) => !done.has(s)) ?? ''
      if (!symbol) {
        return jsonResponse(200, { ok: true, skipped: 'All hold/watch symbols already synced today.' })
      }
    }

    if (!snapshot.allowlist.includes(symbol)) {
      return jsonResponse(400, { error: 'Symbol must be in holdings or watchlist.' })
    }

    runId = await startAiRun(service, {
      userId,
      kind: 'dps_ingest',
      triggeredBy: cron ? 'cron' : 'manual',
      input: { symbol },
    })

    const html = await fetchDpsCompanyPage(symbol)
    const parsed = parseDpsCompanyHtml(symbol, html)
    let docs = 0
    let chunks = 0

    const fin = await upsertDocumentWithChunks(service, {
      userId,
      sourceType: 'psx_financials',
      symbol,
      title: `${symbol} DPS financials / profile`,
      url: parsed.url,
      externalId: `dps-financials-${symbol}`,
      publishedAt: new Date().toISOString(),
      checksum: checksum(parsed.financialsText + parsed.rawChecksum),
      metadata: { companyName: parsed.companyName },
      content: `Company: ${parsed.companyName ?? symbol}\nPage: ${parsed.url}\n\n${parsed.financialsText}`,
      symbolTags: [symbol],
      section: 'financials',
    })
    if (!fin.skipped) {
      docs += 1
      chunks += fin.chunkCount
    }

    if (parsed.announcements.length) {
      const annText = parsed.announcements
        .map((a) => `- ${a.date ?? 'n/a'}: ${a.title}${a.url ? ` (${a.url})` : ''}`)
        .join('\n')
      const ann = await upsertDocumentWithChunks(service, {
        userId,
        sourceType: 'psx_announcement',
        symbol,
        title: `${symbol} DPS announcements`,
        url: parsed.url,
        externalId: `dps-announcements-${symbol}`,
        publishedAt: new Date().toISOString(),
        checksum: checksum(annText),
        metadata: { count: parsed.announcements.length },
        content: `Announcements for ${symbol} from ${parsed.url}:\n${annText}`,
        symbolTags: [symbol],
        section: 'announcements',
      })
      if (!ann.skipped) {
        docs += 1
        chunks += ann.chunkCount
      }
    }

    // Ingest up to 2 report PDFs/HTML for text when feasible
    for (const report of parsed.reportLinks.slice(0, 2)) {
      const text = await fetchDocumentText(report.url)
      const content =
        text ??
        `Report link only (text extraction unavailable):\n${report.title}\n${report.url}`
      const rep = await upsertDocumentWithChunks(service, {
        userId,
        sourceType: 'psx_report',
        symbol,
        title: report.title,
        url: report.url,
        externalId: `dps-report-${checksum(report.url).slice(0, 16)}`,
        publishedAt: null,
        checksum: checksum(content),
        metadata: { linkOnly: !text },
        content,
        symbolTags: [symbol],
        section: 'report',
      })
      if (!rep.skipped) {
        docs += 1
        chunks += rep.chunkCount
      }
    }

    await finishAiRun(service, runId, {
      status: 'success',
      counts: {
        symbol,
        docs,
        chunks,
        announcements: parsed.announcements.length,
        reports: Math.min(2, parsed.reportLinks.length),
      },
    })

    return jsonResponse(200, {
      ok: true,
      symbol,
      companyName: parsed.companyName,
      docs,
      chunks,
      announcements: parsed.announcements.length,
      reportsAttempted: Math.min(2, parsed.reportLinks.length),
      pageUrl: parsed.url,
    })
  } catch (err) {
    if (runId) {
      try {
        const { supabaseUrl, serviceKey } = getSupabaseEnv()
        const service = createClient(supabaseUrl, serviceKey)
        await finishAiRun(service, runId, {
          status: 'error',
          error: err instanceof Error ? err.message : 'DPS ingest failed',
        })
      } catch {
        // ignore
      }
    }
    const status = (err as { statusCode?: number }).statusCode ?? 500
    return jsonResponse(status, {
      error: err instanceof Error ? err.message : 'DPS ingest failed',
    })
  }
}
