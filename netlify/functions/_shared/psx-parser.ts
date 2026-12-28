export interface ParsedRow {
  symbol: string
  name: string
  weight_pct: number
  price: number
  prev_close: number | null
  volume: number | null
  market_cap_m: number | null
}

export function normalizeSymbol(symbol: string): string {
  return symbol.replace(/XD$/i, '').trim().toUpperCase()
}

/** PSX WAF blocks datacenter bots — mimic a real browser request. */
export const PSX_FETCH_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
  Referer: 'https://dps.psx.com.pk/',
  'Cache-Control': 'no-cache',
  Pragma: 'no-cache',
}

function stripHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
}

function attrDataOrder(attrs: string): string | null {
  return attrs.match(/data-order="([^"]+)"/)?.[1] ?? null
}

export function parsePsxIndexHtml(html: string): ParsedRow[] {
  const tbody = html.match(/<tbody class="tbl__body">([\s\S]*?)<\/tbody>/)
  if (!tbody) return []

  const rows: ParsedRow[] = []
  const trMatches = tbody[1].matchAll(/<tr>([\s\S]*?)<\/tr>/g)

  for (const tr of trMatches) {
    const rowHtml = tr[1]
    if (!rowHtml.includes('tbl__symbol')) continue

    const cells = [...rowHtml.matchAll(/<td([^>]*)>([\s\S]*?)<\/td>/g)]
    if (cells.length < 11) continue

    const symbol =
      cells[0][2].match(/<strong>([^<]+)<\/strong>/)?.[1]?.trim() ||
      attrDataOrder(cells[0][1]) ||
      ''

    const name = stripHtml(cells[1][2])
    const prevCloseRaw = attrDataOrder(cells[2][1])
    const priceRaw = attrDataOrder(cells[3][1])
    const weightRaw = stripHtml(cells[6][2]).replace('%', '')
    const volumeRaw = attrDataOrder(cells[8][1])
    const marketCapRaw = attrDataOrder(cells[10][1])

    if (!symbol || !weightRaw) continue

    const weight_pct = parseFloat(weightRaw)
    const price = priceRaw ? parseFloat(priceRaw) : NaN
    if (!Number.isFinite(weight_pct) || !Number.isFinite(price)) continue

    rows.push({
      symbol: normalizeSymbol(symbol),
      name,
      weight_pct,
      price,
      prev_close: prevCloseRaw ? parseFloat(prevCloseRaw) : null,
      volume: volumeRaw ? parseInt(volumeRaw, 10) : null,
      market_cap_m: marketCapRaw ? parseFloat(marketCapRaw) / 1_000_000 : null,
    })
  }

  return rows
}

export async function fetchIndexRows(url: string): Promise<ParsedRow[]> {
  const res = await fetch(url, { headers: PSX_FETCH_HEADERS })
  if (!res.ok) {
    throw new Error(`Failed to fetch ${url}: ${res.status}`)
  }
  const html = await res.text()
  const rows = parsePsxIndexHtml(html)
  if (rows.length === 0) throw new Error(`No constituents parsed from ${url}`)
  return rows
}

export interface SymbolQuote {
  symbol: string
  price: number
  prev_close: number | null
  volume: number | null
  /** Recent EOD closes, oldest → newest (for history upsert). */
  eodHistory: Array<{ price_date: string; close_price: number }>
}

type TimeseriesPayload = {
  status?: number
  data?: Array<Array<number | string>>
}

function karachiDateFromEpoch(epochSeconds: number): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Karachi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(epochSeconds * 1000))
  const value = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${value.year}-${value.month}-${value.day}`
}

async function fetchTimeseries(kind: 'int' | 'eod', symbol: string): Promise<TimeseriesPayload> {
  const url = `https://dps.psx.com.pk/timeseries/${kind}/${encodeURIComponent(symbol)}`
  const res = await fetch(url, {
    headers: {
      ...PSX_FETCH_HEADERS,
      Accept: 'application/json,text/plain,*/*',
    },
  })
  if (!res.ok) {
    throw new Error(`Failed to fetch ${kind} timeseries for ${symbol}: ${res.status}`)
  }
  return (await res.json()) as TimeseriesPayload
}

/** Latest quote from PSX intraday ticks, with EOD fallback + recent history. */
export async function fetchSymbolQuote(
  symbol: string,
  historyDays = 45,
): Promise<SymbolQuote | null> {
  const normalized = normalizeSymbol(symbol)
  if (!normalized) return null

  const [intResult, eodResult] = await Promise.allSettled([
    fetchTimeseries('int', normalized),
    fetchTimeseries('eod', normalized),
  ])

  const intData =
    intResult.status === 'fulfilled' && Array.isArray(intResult.value.data)
      ? intResult.value.data
      : []
  const eodData =
    eodResult.status === 'fulfilled' && Array.isArray(eodResult.value.data)
      ? eodResult.value.data
      : []

  const latestInt = intData[0]
  const latestEod = eodData[0]
  const priorEod = eodData[1]

  const price =
    latestInt && Number.isFinite(Number(latestInt[1]))
      ? Number(latestInt[1])
      : latestEod && Number.isFinite(Number(latestEod[1]))
        ? Number(latestEod[1])
        : NaN

  if (!Number.isFinite(price)) return null

  const prev_close =
    priorEod && Number.isFinite(Number(priorEod[1]))
      ? Number(priorEod[1])
      : latestEod && Number.isFinite(Number(latestEod[1])) && latestInt
        ? Number(latestEod[1])
        : null

  const volume =
    latestInt && Number.isFinite(Number(latestInt[2]))
      ? Number(latestInt[2])
      : latestEod && Number.isFinite(Number(latestEod[2]))
        ? Number(latestEod[2])
        : null

  // EOD is newest-first; take recent days and reverse to oldest→newest.
  const eodHistory = eodData
    .slice(0, Math.max(1, historyDays))
    .map((row) => {
      const epoch = Number(row[0])
      const close = Number(row[1])
      if (!Number.isFinite(epoch) || !Number.isFinite(close)) return null
      return { price_date: karachiDateFromEpoch(epoch), close_price: close }
    })
    .filter((row): row is { price_date: string; close_price: number } => row != null)
    .reverse()

  return {
    symbol: normalized,
    price,
    prev_close,
    volume,
    eodHistory,
  }
}

export async function fetchSymbolQuotes(
  symbols: string[],
  options?: { concurrency?: number; historyDays?: number },
): Promise<SymbolQuote[]> {
  const unique = [...new Set(symbols.map(normalizeSymbol).filter(Boolean))]
  const concurrency = Math.max(1, Math.min(options?.concurrency ?? 6, 10))
  const historyDays = options?.historyDays ?? 45
  const quotes: SymbolQuote[] = []

  for (let i = 0; i < unique.length; i += concurrency) {
    const batch = unique.slice(i, i + concurrency)
    const settled = await Promise.allSettled(
      batch.map((symbol) => fetchSymbolQuote(symbol, historyDays)),
    )
    for (const result of settled) {
      if (result.status === 'fulfilled' && result.value) quotes.push(result.value)
    }
  }

  return quotes
}
