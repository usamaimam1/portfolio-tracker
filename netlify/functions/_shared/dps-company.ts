import { createHash } from 'crypto'
import { PSX_FETCH_HEADERS } from './psx-parser.ts'

export type DpsAnnouncement = {
  title: string
  date: string | null
  url: string | null
}

export type DpsReportLink = {
  title: string
  url: string
  kind: 'report' | 'announcement' | 'other'
}

export type DpsCompanyParse = {
  symbol: string
  url: string
  companyName: string | null
  financialsText: string
  announcements: DpsAnnouncement[]
  reportLinks: DpsReportLink[]
  rawChecksum: string
}

function stripTags(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim()
}

function absolutize(href: string): string {
  if (href.startsWith('http')) return href
  if (href.startsWith('//')) return `https:${href}`
  if (href.startsWith('/')) return `https://dps.psx.com.pk${href}`
  return `https://dps.psx.com.pk/${href}`
}

export async function fetchDpsCompanyPage(symbol: string): Promise<string> {
  const url = `https://dps.psx.com.pk/company/${encodeURIComponent(symbol)}`
  const res = await fetch(url, { headers: PSX_FETCH_HEADERS })
  if (!res.ok) {
    throw new Error(`DPS company page failed for ${symbol} (${res.status})`)
  }
  return res.text()
}

export function parseDpsCompanyHtml(symbol: string, html: string): DpsCompanyParse {
  const url = `https://dps.psx.com.pk/company/${symbol}`
  const companyName =
    html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1]?.replace(/<[^>]+>/g, '').trim() ||
    html.match(/<title>([^<]+)<\/title>/i)?.[1]?.split('|')[0]?.trim() ||
    null

  // Capture main text blocks that look like financial / profile content
  const financialChunks: string[] = []
  const sectionLabels = [
    'Financials',
    'Financial Results',
    'Key Statistics',
    'Company Profile',
    'Equity Profile',
    'Ratio',
  ]
  for (const label of sectionLabels) {
    const re = new RegExp(`${label}[\\s\\S]{0,4000}`, 'i')
    const m = html.match(re)
    if (m) financialChunks.push(stripTags(m[0]).slice(0, 2500))
  }

  // Tables often hold financial figures
  const tables = [...html.matchAll(/<table[\s\S]*?<\/table>/gi)].slice(0, 6)
  for (const t of tables) {
    const text = stripTags(t[0])
    if (text.length > 80 && /(eps|dividend|profit|revenue|equity|p\/e|assets)/i.test(text)) {
      financialChunks.push(text.slice(0, 2500))
    }
  }

  const announcements: DpsAnnouncement[] = []
  const reportLinks: DpsReportLink[] = []

  const linkMatches = [
    ...html.matchAll(/<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi),
  ]
  for (const m of linkMatches) {
    const href = absolutize(m[1])
    const title = stripTags(m[2])
    if (!title || title.length < 3) continue
    const lower = `${title} ${href}`.toLowerCase()
    const isReport =
      /report|financial.?statement|accounts|annual|quarterly|q[1-4]|half.?year/i.test(lower) ||
      href.endsWith('.pdf')
    const isAnnouncement =
      /announcement|notice|disclosure|dividend|board.?meeting|material/i.test(lower)

    if (isReport) {
      reportLinks.push({ title: title.slice(0, 200), url: href, kind: 'report' })
    } else if (isAnnouncement) {
      const dateMatch = title.match(/\d{1,2}[-/]\w{3}[-/]\d{2,4}|\d{4}-\d{2}-\d{2}/)
      announcements.push({
        title: title.slice(0, 240),
        date: dateMatch?.[0] ?? null,
        url: href,
      })
    }
  }

  // Deduplicate links
  const seen = new Set<string>()
  const uniqReports = reportLinks.filter((r) => {
    const key = r.url
    if (seen.has(key)) return false
    seen.add(key)
    return true
  }).slice(0, 20)

  const seenAnn = new Set<string>()
  const uniqAnn = announcements.filter((a) => {
    const key = a.title
    if (seenAnn.has(key)) return false
    seenAnn.add(key)
    return true
  }).slice(0, 30)

  const financialsText =
    financialChunks.join('\n\n').slice(0, 12000) ||
    stripTags(html).slice(0, 4000)

  return {
    symbol,
    url,
    companyName,
    financialsText,
    announcements: uniqAnn,
    reportLinks: uniqReports,
    rawChecksum: createHash('sha256').update(html).digest('hex'),
  }
}

/** Best-effort text from PDF or HTML linked documents. */
export async function fetchDocumentText(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: {
        ...PSX_FETCH_HEADERS,
        Accept: 'application/pdf,text/html,*/*',
      },
    })
    if (!res.ok) return null
    const ctype = res.headers.get('content-type') ?? ''
    const buf = Buffer.from(await res.arrayBuffer())

    if (ctype.includes('pdf') || url.toLowerCase().endsWith('.pdf')) {
      // Lightweight PDF text extraction: pull printable ASCII runs
      const raw = buf.toString('latin1')
      const streams = [...raw.matchAll(/\((?:\\.|[^\\)]){4,}\)/g)]
        .map((m) =>
          m[0]
            .slice(1, -1)
            .replace(/\\n/g, ' ')
            .replace(/\\r/g, ' ')
            .replace(/\\\(/g, '(')
            .replace(/\\\)/g, ')')
            .replace(/\\\\/g, '\\'),
        )
        .filter((s) => /[A-Za-z]{3,}/.test(s))
      const text = streams.join(' ').replace(/\s+/g, ' ').trim()
      return text.length > 80 ? text.slice(0, 15000) : null
    }

    const html = buf.toString('utf8')
    const text = stripTags(html)
    return text.length > 80 ? text.slice(0, 15000) : null
  } catch {
    return null
  }
}
