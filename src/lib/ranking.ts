/**
 * Companies ranked against each other on value, profitability and growth.
 *
 * Beating KMI-30 depends on owning better shares than the ones left out, so each
 * measure is a position among the companies compared, not a target price. Total
 * profit and market value are used instead of per-share figures, because splits
 * break per-share history. The three parts count equally; that was fixed before
 * looking at any result and should only change on the evidence of a historical test.
 */

export interface CompanyFigures {
  symbol: string
  name: string
  sector: string | null
  price: number | null
  shares: number | null
  shariahCompliant: boolean
  /** By fiscal year; sales and profit in thousands of rupees. */
  annual: Record<string, { sales?: number; profit?: number }>
}

export type Part = 'value' | 'profitability' | 'growth'

export interface RankedCompany {
  symbol: string
  name: string
  sector: string | null
  rank: number
  /** Best and worst rank when one part at a time counts double. */
  bestRank: number
  worstRank: number
  /** 0-100, the average of the parts; each part is a position among the companies. */
  score: number
  parts: Record<Part, number | null>
  latestYear: number
  priceToEarnings: number | null
  margin: number | null
}

export interface Ranking {
  ranked: RankedCompany[]
  unranked: Array<{ symbol: string; reason: string }>
}

/** Stored with each forward test. Change it whenever a change here can move a rank. */
export const RANKING_METHOD = 'ranking-v1'

const MIN_YEARS = 3
/** Holding companies: PSX shows their own results, which can leave out subsidiaries. */
const HOLDING_COMPANY_SECTOR = /^inv\. banks/i
// Sector labels exist only for shares the user has tagged, so check the name as well.
const HOLDING_COMPANY_NAME = /\bholdings?\b/i
const PARTS: Part[] = ['value', 'profitability', 'growth']

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length

/**
 * Change from the first two years to the last two, from -1 to 1. Dividing by both
 * sizes keeps it meaningful when a year is a loss, where a growth rate is not.
 */
function change(oldestFirst: number[]): number | null {
  if (oldestFirst.length < MIN_YEARS) return null
  const before = mean(oldestFirst.slice(0, 2))
  const after = mean(oldestFirst.slice(-2))
  const size = Math.abs(before) + Math.abs(after)
  return size > 0 ? (after - before) / size : 0
}

/** Each value's position from 0 (lowest) to 100 (highest); ties share the middle. */
export function positions(values: Array<number | null>): Array<number | null> {
  const known = values.filter((value) => value !== null)
  return values.map((value) => {
    if (value === null || known.length < 2) return null
    const below = known.filter((other) => other < value).length
    const equal = known.filter((other) => other === value).length - 1
    return ((below + equal / 2) / (known.length - 1)) * 100
  })
}

function measure(company: CompanyFigures) {
  const years = Object.keys(company.annual).sort()
  const profits = years.flatMap((year) => company.annual[year].profit ?? [])
  // With a year missing, the change would compare different spans or a different business.
  const allSales = years.map((year) => company.annual[year].sales)
  const sales = allSales.every((value) => value !== undefined) ? allSales : []
  if (
    HOLDING_COMPANY_SECTOR.test(company.sector ?? '') ||
    HOLDING_COMPANY_NAME.test(company.name)
  ) {
    return 'a holding company, and PSX may leave out what its subsidiaries earn'
  }
  if (profits.length < MIN_YEARS) return `fewer than ${MIN_YEARS} years of profit on PSX`
  if (!company.price || !company.shares) return 'no price or share count'

  const marketValue = (company.price * company.shares) / 1000
  const latestYear = years[years.length - 1]
  const latestProfit = company.annual[latestYear].profit
  if (latestProfit === undefined) return `no ${latestYear} profit on PSX`

  const margins = years.slice(-MIN_YEARS).flatMap((year) => {
    const { sales: sold, profit } = company.annual[year]
    return sold && profit !== undefined ? profit / sold : []
  })
  // Banks have no sales. A profit above sales comes from owning other companies.
  const hasMargin = margins.length === MIN_YEARS && margins.every((value) => value <= 1)
  return {
    company,
    latestYear: Number(latestYear),
    latestYield: latestProfit / marketValue,
    averageYield: mean(profits) / marketValue,
    margin: hasMargin ? mean(margins) : null,
    profitChange: change(profits),
    salesChange: change(sales),
  }
}

const averageKnown = (values: Array<number | null>) => {
  const known = values.filter((value) => value !== null)
  return known.length > 0 ? mean(known) : null
}

function weightedScore(parts: Record<Part, number | null>, double?: Part): number {
  let total = 0
  let weights = 0
  for (const part of PARTS) {
    const value = parts[part]
    if (value === null) continue
    const weight = part === double ? 2 : 1
    total += value * weight
    weights += weight
  }
  return weights > 0 ? total / weights : 0
}

const rankOf = (scores: number[], score: number) =>
  1 + scores.filter((other) => other > score).length

export function rankCompanies(companies: CompanyFigures[]): Ranking {
  const unranked: Ranking['unranked'] = []
  const measured = companies.flatMap((company) => {
    const result = measure(company)
    if (typeof result !== 'string') return result
    unranked.push({ symbol: company.symbol, reason: result })
    return []
  })

  const latestYield = positions(measured.map((row) => row.latestYield))
  const averageYield = positions(measured.map((row) => row.averageYield))
  const margin = positions(measured.map((row) => row.margin))
  const profitChange = positions(measured.map((row) => row.profitChange))
  const salesChange = positions(measured.map((row) => row.salesChange))
  const parts = measured.map((_row, i) => ({
    value: averageKnown([latestYield[i], averageYield[i]]),
    profitability: margin[i],
    growth: averageKnown([profitChange[i], salesChange[i]]),
  }))

  const scores = parts.map((row) => weightedScore(row))
  const alternatives = PARTS.map((part) => parts.map((row) => weightedScore(row, part)))
  const ranked = measured.map((row, i) => {
    const rank = rankOf(scores, scores[i])
    const ranks = [rank, ...alternatives.map((other) => rankOf(other, other[i]))]
    return {
      symbol: row.company.symbol,
      name: row.company.name,
      sector: row.company.sector,
      rank,
      bestRank: Math.min(...ranks),
      worstRank: Math.max(...ranks),
      score: scores[i],
      parts: parts[i],
      latestYear: row.latestYear,
      priceToEarnings: row.latestYield > 0 ? 1 / row.latestYield : null,
      margin: row.margin,
    }
  })
  return {
    ranked: ranked.sort((a, b) => a.rank - b.rank || a.symbol.localeCompare(b.symbol)),
    unranked: unranked.sort((a, b) => a.symbol.localeCompare(b.symbol)),
  }
}
