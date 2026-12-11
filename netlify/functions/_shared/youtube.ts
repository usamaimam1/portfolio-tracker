import { PSX_FETCH_HEADERS } from './psx-parser.ts'

const YT_HEADERS = {
  ...PSX_FETCH_HEADERS,
  Referer: 'https://www.youtube.com/',
}

/** Public Android client key used by YouTube mobile apps (not a user secret). */
const INNERTUBE_ANDROID_KEY = 'AIzaSyA8eiZmM1FaDVz_Nhxl2mFm2E7wHTk3D0I'

export type YoutubeVideo = {
  videoId: string
  title: string
  description: string
  publishedAt: string | null
  url: string
}

type CaptionTrack = {
  baseUrl?: string
  languageCode?: string
  kind?: string
  name?: { simpleText?: string }
}

function channelHandle() {
  const raw = process.env.YOUTUBE_CHANNEL_HANDLE ?? '@AbdulRehmanNajamOfficial'
  return raw.startsWith('@') ? raw : `@${raw}`
}

export function extractMentionedSymbols(text: string, allowlist: string[]): string[] {
  const upper = text.toUpperCase()
  return allowlist.filter((sym) => {
    const re = new RegExp(`\\b${sym.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`)
    return re.test(upper)
  })
}

async function resolveChannelId(handle: string): Promise<string> {
  const url = `https://www.youtube.com/${handle}`
  const res = await fetch(url, { headers: YT_HEADERS })
  if (!res.ok) throw new Error(`Failed to resolve YouTube channel (${res.status})`)
  const html = await res.text()
  const id =
    html.match(/"channelId":"(UC[\w-]+)"/)?.[1] ||
    html.match(/https:\/\/www\.youtube\.com\/channel\/(UC[\w-]+)/)?.[1]
  if (!id) throw new Error('Could not resolve YouTube channel id from handle page.')
  return id
}

async function listViaApi(channelId: string, max = 25): Promise<YoutubeVideo[]> {
  const key = process.env.YOUTUBE_API_KEY
  if (!key) return []

  const searchUrl = new URL('https://www.googleapis.com/youtube/v3/search')
  searchUrl.searchParams.set('key', key)
  searchUrl.searchParams.set('channelId', channelId)
  searchUrl.searchParams.set('part', 'snippet')
  searchUrl.searchParams.set('order', 'date')
  searchUrl.searchParams.set('type', 'video')
  searchUrl.searchParams.set('maxResults', String(max))

  const res = await fetch(searchUrl.toString())
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`YouTube API search failed (${res.status}): ${text.slice(0, 300)}`)
  }
  const body = (await res.json()) as {
    items?: Array<{
      id?: { videoId?: string }
      snippet?: {
        title?: string
        description?: string
        publishedAt?: string
      }
    }>
  }

  return (body.items ?? [])
    .filter((i) => i.id?.videoId)
    .map((i) => ({
      videoId: i.id!.videoId!,
      title: i.snippet?.title ?? '',
      description: i.snippet?.description ?? '',
      publishedAt: i.snippet?.publishedAt ?? null,
      url: `https://www.youtube.com/watch?v=${i.id!.videoId}`,
    }))
}

async function listViaRss(channelId: string): Promise<YoutubeVideo[]> {
  const res = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`, {
    headers: YT_HEADERS,
  })
  if (!res.ok) throw new Error(`YouTube RSS failed (${res.status})`)
  const xml = await res.text()
  const entries = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)]
  return entries
    .map((m) => {
      const block = m[1]
      const videoId = block.match(/<yt:videoId>([^<]+)<\/yt:videoId>/)?.[1] ?? ''
      const title = block.match(/<title>([^<]*)<\/title>/)?.[1] ?? ''
      const publishedAt = block.match(/<published>([^<]+)<\/published>/)?.[1] ?? null
      const description =
        block.match(/<media:description>([\s\S]*?)<\/media:description>/)?.[1]?.trim() ?? ''
      return {
        videoId,
        title,
        description,
        publishedAt,
        url: `https://www.youtube.com/watch?v=${videoId}`,
      }
    })
    .filter((v) => v.videoId)
}

export async function listChannelVideos(max = 25): Promise<YoutubeVideo[]> {
  const handle = channelHandle()
  const channelId = process.env.YOUTUBE_CHANNEL_ID || (await resolveChannelId(handle))
  const viaApi = await listViaApi(channelId, max)
  if (viaApi.length) return viaApi
  return (await listViaRss(channelId)).slice(0, max)
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\\n/g, ' ')
}

function parseCaptionPayload(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''

  // json3
  if (trimmed.startsWith('{')) {
    try {
      const json = JSON.parse(trimmed) as {
        events?: Array<{ segs?: Array<{ utf8?: string }> }>
      }
      const parts =
        json.events?.flatMap((e) => (e.segs ?? []).map((s) => s.utf8 ?? '').filter(Boolean)) ?? []
      return parts.join(' ').replace(/\s+/g, ' ').trim()
    } catch {
      // fall through
    }
  }

  // Legacy srv3 / XML timedtext with <text>
  const legacy = [...trimmed.matchAll(/<text[^>]*>([\s\S]*?)<\/text>/g)].map((m) =>
    decodeEntities(m[1].replace(/<[^>]+>/g, '')).trim(),
  )
  if (legacy.length) return legacy.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()

  // timedtext format="3" — word segments in <s> inside <p> (Android ASR)
  if (trimmed.includes('timedtext') || trimmed.includes('<s ') || trimmed.includes('<p ')) {
    const paragraphs = [...trimmed.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/g)]
      .map((m) => {
        const inner = m[1]
        const segments = [...inner.matchAll(/<s\b[^>]*>([\s\S]*?)<\/s>/g)].map((s) =>
          decodeEntities(s[1].replace(/<[^>]+>/g, '')),
        )
        if (segments.length) return segments.join('').replace(/\s+/g, ' ').trim()
        return decodeEntities(inner.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
      })
      .filter(Boolean)
    if (paragraphs.length) return paragraphs.join(' ').replace(/\s+/g, ' ').trim()
  }

  // VTT
  if (trimmed.includes('WEBVTT')) {
    return trimmed
      .split('\n')
      .filter(
        (line) =>
          line && !line.startsWith('WEBVTT') && !line.includes('-->') && !/^\d+$/.test(line),
      )
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim()
  }

  return ''
}

function pickTrack(tracks: CaptionTrack[]): CaptionTrack | null {
  if (!tracks.length) return null
  return (
    tracks.find((t) => t.languageCode?.startsWith('en') && t.kind !== 'asr') ||
    tracks.find((t) => t.languageCode?.startsWith('en')) ||
    tracks.find((t) => t.languageCode?.startsWith('ur')) ||
    tracks[0]
  )
}

async function fetchCaptionText(
  baseUrl: string,
  headers: Record<string, string> = YT_HEADERS,
): Promise<string> {
  const clean = baseUrl.replace(/\\u0026/g, '&')
  // Prefer URL as issued by the player (Android already sets fmt=srv3). Extra fmt params can 404/empty.
  const urls = [clean]
  for (const fmt of ['srv3', 'json3', 'vtt']) {
    if (!clean.includes(`fmt=${fmt}`)) {
      urls.push(`${clean}${clean.includes('?') ? '&' : '?'}fmt=${fmt}`)
    }
  }
  for (const url of urls) {
    const res = await fetch(url, { headers })
    if (!res.ok) continue
    const text = parseCaptionPayload(await res.text())
    if (text.length > 40) return text
  }
  return ''
}

async function captionTracksViaAndroid(videoId: string): Promise<CaptionTrack[]> {
  const res = await fetch(
    `https://www.youtube.com/youtubei/v1/player?key=${INNERTUBE_ANDROID_KEY}&prettyPrint=false`,
    {
      method: 'POST',
      headers: {
        'User-Agent': 'com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip',
        'Content-Type': 'application/json',
        'X-Youtube-Client-Name': '3',
        'X-Youtube-Client-Version': '20.10.38',
      },
      body: JSON.stringify({
        context: {
          client: {
            clientName: 'ANDROID',
            clientVersion: '20.10.38',
            hl: 'en',
            gl: 'US',
          },
        },
        videoId,
        contentCheckOk: true,
        racyCheckOk: true,
      }),
    },
  )
  if (!res.ok) return []
  const json = (await res.json()) as {
    captions?: {
      playerCaptionsTracklistRenderer?: { captionTracks?: CaptionTrack[] }
    }
  }
  return json.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? []
}

async function captionTracksViaWatchPage(videoId: string): Promise<CaptionTrack[]> {
  const watchRes = await fetch(`https://www.youtube.com/watch?v=${videoId}`, {
    headers: YT_HEADERS,
  })
  if (!watchRes.ok) return []
  const html = await watchRes.text()
  const player = html.match(/ytInitialPlayerResponse\s*=\s*(\{.+?\});\s*(?:var|<\/script>)/s)
  if (player?.[1]) {
    try {
      const json = JSON.parse(player[1]) as {
        captions?: {
          playerCaptionsTracklistRenderer?: { captionTracks?: CaptionTrack[] }
        }
      }
      const tracks = json.captions?.playerCaptionsTracklistRenderer?.captionTracks
      if (tracks?.length) return tracks
    } catch {
      // fall through
    }
  }
  return []
}

export async function fetchTranscript(videoId: string): Promise<string> {
  // Prefer Android Innertube — watch-page ASR URLs often return empty bodies to browsers.
  const androidHeaders = {
    'User-Agent': 'com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip',
    Accept: '*/*',
    'Accept-Language': 'en-US,en;q=0.9',
    Referer: 'https://www.youtube.com/',
  }
  const androidTracks = await captionTracksViaAndroid(videoId)
  const androidTrack = pickTrack(androidTracks)
  if (androidTrack?.baseUrl) {
    const text = await fetchCaptionText(androidTrack.baseUrl, androidHeaders)
    if (text) return text
  }

  const pageTracks = await captionTracksViaWatchPage(videoId)
  const pageTrack = pickTrack(pageTracks)
  if (pageTrack?.baseUrl) {
    const text = await fetchCaptionText(pageTrack.baseUrl, androidHeaders)
    if (text) return text
  }

  throw new Error(`Empty transcript for ${videoId}`)
}

export { channelHandle }
