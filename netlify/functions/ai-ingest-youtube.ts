import type { Handler } from '@netlify/functions'
import {
  aiCorsHeaders,
  getSupabaseEnv,
  isCron,
  jsonResponse,
  requireUser,
} from './_shared/ai-auth.ts'
import { createClient } from '@supabase/supabase-js'
import { deepseekChat } from './_shared/deepseek.ts'
import { buildPortfolioSnapshot } from './_shared/portfolio-snapshot.ts'
import {
  checksum,
  finishAiRun,
  startAiRun,
  upsertDocumentWithChunks,
} from './_shared/ai-store.ts'
import {
  channelHandle,
  extractMentionedSymbols,
  fetchTranscript,
  listChannelVideos,
  type YoutubeVideo,
} from './_shared/youtube.ts'

async function listCandidates(
  service: ReturnType<typeof createClient>,
  userId: string,
  allowlist: string[],
  videoId?: string,
): Promise<Array<{ video: YoutubeVideo; symbols: string[] }>> {
  const videos = await listChannelVideos(40)
  const pool = videoId ? videos.filter((v) => v.videoId === videoId) : videos
  const out: Array<{ video: YoutubeVideo; symbols: string[] }> = []

  for (const video of pool) {
    const hay = `${video.title}\n${video.description}`
    const symbols = extractMentionedSymbols(hay, allowlist)
    if (!symbols.length) continue

    const { data: existing } = await service
      .from('ai_documents')
      .select('id')
      .eq('user_id', userId)
      .eq('source_type', 'youtube')
      .eq('external_id', video.videoId)
      .maybeSingle()
    if (existing && !videoId) continue

    out.push({ video, symbols })
  }
  return out
}

/** Record a failed transcript so automatic ingest does not retry the same video forever. */
async function markTranscriptUnavailable(
  service: ReturnType<typeof createClient>,
  userId: string,
  video: YoutubeVideo,
  symbols: string[],
  reason: string,
) {
  await upsertDocumentWithChunks(service, {
    userId,
    sourceType: 'youtube',
    symbol: symbols[0],
    title: video.title,
    url: video.url,
    externalId: video.videoId,
    publishedAt: video.publishedAt,
    checksum: checksum(`no-transcript:${video.videoId}:${reason}`),
    metadata: {
      symbols,
      channel: channelHandle(),
      transcriptUnavailable: true,
      reason,
    },
    content: `Title: ${video.title}\nURL: ${video.url}\nSymbols: ${symbols.join(', ')}\n\nTranscript unavailable (${reason}). Description:\n${video.description}`,
    symbolTags: symbols,
    section: 'unavailable',
  })
}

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

    runId = await startAiRun(service, {
      userId,
      kind: 'youtube_ingest',
      triggeredBy: cron ? 'cron' : 'manual',
      input: { videoId: body.videoId ?? null, channel: channelHandle() },
    })

    const snapshot = await buildPortfolioSnapshot(service, userId)
    if (!snapshot.allowlist.length) {
      await finishAiRun(service, runId, {
        status: 'skipped',
        counts: { reason: 'empty_allowlist' },
      })
      return jsonResponse(200, { ok: true, skipped: 'No holdings or watchlist symbols.' })
    }

    const candidates = await listCandidates(
      service,
      userId,
      snapshot.allowlist,
      body.videoId,
    )
    if (!candidates.length) {
      const skipped = body.videoId
        ? 'Video not found or mentions no hold/watch tickers.'
        : 'No new hold/watch-relevant videos found.'
      await finishAiRun(service, runId, {
        status: 'skipped',
        counts: { reason: skipped },
      })
      return jsonResponse(200, { ok: true, skipped })
    }

    const failures: string[] = []
    for (const { video, symbols } of candidates) {
      let transcript: string
      try {
        transcript = await fetchTranscript(video.videoId)
      } catch (err) {
        const reason = err instanceof Error ? err.message : 'transcript failed'
        failures.push(`${video.videoId}: ${reason}`)
        if (!body.videoId) {
          await markTranscriptUnavailable(service, userId, video, symbols, reason)
        }
        continue
      }

      const content = `Title: ${video.title}\nSymbols: ${symbols.join(', ')}\n\nTranscript:\n${transcript}`
      const sum = checksum(content)

      const upserted = await upsertDocumentWithChunks(service, {
        userId,
        sourceType: 'youtube',
        symbol: symbols[0],
        title: video.title,
        url: video.url,
        externalId: video.videoId,
        publishedAt: video.publishedAt,
        checksum: sum,
        metadata: { symbols, channel: channelHandle() },
        content,
        symbolTags: symbols,
        section: 'transcript',
      })

      const note = await deepseekChat([
        {
          role: 'system',
          content: `Summarize this YouTube video for portfolio notes on symbols ${symbols.join(', ')}.
Bullets: claims, catalysts, risks. Tag opinion vs facts. Not financial advice. Markdown short.`,
        },
        { role: 'user', content: content.slice(0, 14000) },
      ])

      const noteRows = symbols.map((symbol) => ({
        user_id: userId,
        symbol,
        content: note,
        source: 'youtube_deepseek',
        document_id: upserted.documentId,
        model: process.env.DEEPSEEK_CHAT_MODEL ?? 'deepseek-chat',
        metadata: { videoId: video.videoId, url: video.url, title: video.title },
      }))
      await service.from('holding_ai_notes').insert(noteRows)

      await finishAiRun(service, runId, {
        status: 'success',
        counts: {
          videoId: video.videoId,
          symbols,
          chunks: upserted.chunkCount,
          skippedDoc: upserted.skipped,
          priorFailures: failures.length,
        },
      })

      return jsonResponse(200, {
        ok: true,
        video: { id: video.videoId, title: video.title, url: video.url },
        symbols,
        documentId: upserted.documentId,
        chunkCount: upserted.chunkCount,
        notePreview: note.slice(0, 400),
        priorFailures: failures,
      })
    }

    await finishAiRun(service, runId, {
      status: 'error',
      error: failures.join('; ') || 'No transcript available',
      counts: { failures: failures.length },
    })
    return jsonResponse(500, {
      error: failures[0] || 'No transcript available for candidate videos.',
      failures,
    })
  } catch (err) {
    if (runId) {
      try {
        const { supabaseUrl, serviceKey } = getSupabaseEnv()
        const service = createClient(supabaseUrl, serviceKey)
        await finishAiRun(service, runId, {
          status: 'error',
          error: err instanceof Error ? err.message : 'YouTube ingest failed',
        })
      } catch {
        // ignore
      }
    }
    const status = (err as { statusCode?: number }).statusCode ?? 500
    return jsonResponse(status, {
      error: err instanceof Error ? err.message : 'YouTube ingest failed',
    })
  }
}
