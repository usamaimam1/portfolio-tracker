import { normalizeSymbol } from './portfolio'
import { INVESTMENT_SECTORS, UNASSIGNED_SECTOR } from './sectors'

export interface PsxSymbolMeta {
  symbol: string
  name: string
  sector: string
  isEtf: boolean
  isDebt: boolean
}

/** Map PSX DPS sectorName values onto our portfolio sector labels where they align. */
const PSX_SECTOR_ALIASES: Record<string, string> = {
  'AUTOMOBILE ASSEMBLER': 'Automobile Assembler',
  'AUTOMOBILE PARTS & ACCESSORIES': 'Automobile Parts & Accessories',
  'CABLE & ELECTRICAL GOODS': 'Cable & Electrical Goods',
  CEMENT: 'Cement',
  CHEMICAL: 'Chemicals',
  'CLOSE - END MUTUAL FUND': 'Close - End Mutual Fund',
  'COMMERCIAL BANKS': 'Commercial Banks',
  ENGINEERING: 'Engineering',
  FERTILIZER: 'Fertilizer',
  'FOOD & PERSONAL CARE PRODUCTS': 'Food & Personal Care',
  'GLASS & CERAMICS': 'Glass & Ceramics',
  INSURANCE: 'Insurance',
  'INV. BANKS / INV. COS. / SECURITIES COS.': 'Inv. Banks / Inv. Cos. / Securities Cos.',
  'LEATHER & TANNERIES': 'Leather & Tanneries',
  MISCELLANEOUS: 'Miscellaneous',
  MODARABAS: 'Modarabas',
  'OIL & GAS EXPLORATION COMPANIES': 'Oil & Gas Exploration',
  'OIL & GAS MARKETING COMPANIES': 'Oil & Gas Marketing',
  'PAPER, BOARD & PACKAGING': 'Paper & Board',
  PHARMACEUTICALS: 'Pharmaceuticals',
  'POWER GENERATION & DISTRIBUTION': 'Power Generation & Distribution',
  'REAL ESTATE INVESTMENT TRUST': 'Real Estate Investment Trust',
  REFINERY: 'Refinery',
  'SUGAR & ALLIED INDUSTRIES': 'Sugar & Allied Industries',
  'TECHNOLOGY & COMMUNICATION': 'Technology & Communication',
  'TEXTILE COMPOSITE': 'Textile Composite',
  'TEXTILE SPINNING': 'Textile Spinning',
  'TEXTILE WEAVING': 'Textile Weaving',
  TRANSPORT: 'Transport',
  'VANASPATI & ALLIED INDUSTRIES': 'Vanaspati & Allied Industries',
  WOOLLEN: 'Woollen',
  UNKNOWN: UNASSIGNED_SECTOR,
}

function titleCaseSector(value: string): string {
  return value
    .toLowerCase()
    .split(' ')
    .map((word) => {
      if (word === '&' || word === '-' || word === '/') return word
      if (word === 'cos.' || word === 'cos') return 'Cos.'
      if (word === 'inv.') return 'Inv.'
      return word.charAt(0).toUpperCase() + word.slice(1)
    })
    .join(' ')
}

export function normalizePsxSector(sectorName: string | null | undefined): string {
  const raw = (sectorName ?? '').trim()
  if (!raw) return UNASSIGNED_SECTOR
  const alias = PSX_SECTOR_ALIASES[raw.toUpperCase()]
  if (alias) return alias
  const titled = titleCaseSector(raw)
  const match = INVESTMENT_SECTORS.find((sector) => sector.toLowerCase() === titled.toLowerCase())
  return match ?? titled
}

let cachedDirectory: Map<string, PsxSymbolMeta> | null = null
let inflight: Promise<Map<string, PsxSymbolMeta>> | null = null

/** Full PSX equity directory with official sector tags (excludes debt). Cached in-memory. */
export async function loadPsxSymbolDirectory(): Promise<Map<string, PsxSymbolMeta>> {
  if (cachedDirectory) return cachedDirectory
  if (inflight) return inflight

  inflight = fetch('https://dps.psx.com.pk/symbols', {
    headers: {
      Accept: 'application/json',
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      Referer: 'https://dps.psx.com.pk/',
    },
  })
    .then(async (response) => {
      if (!response.ok) throw new Error(`PSX symbols fetch failed (${response.status})`)
      const rows = (await response.json()) as Array<{
        symbol: string
        name: string
        sectorName?: string
        isETF?: boolean
        isDebt?: boolean
      }>
      const map = new Map<string, PsxSymbolMeta>()
      for (const row of rows) {
        if (row.isDebt) continue
        const symbol = normalizeSymbol(row.symbol)
        map.set(symbol, {
          symbol,
          name: row.name || symbol,
          sector: normalizePsxSector(row.sectorName),
          isEtf: Boolean(row.isETF),
          isDebt: false,
        })
      }
      cachedDirectory = map
      return map
    })
    .finally(() => {
      inflight = null
    })

  return inflight
}
