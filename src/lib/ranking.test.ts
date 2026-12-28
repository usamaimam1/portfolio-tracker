import { describe, expect, it } from 'vitest'
import { positions, rankCompanies, type CompanyFigures } from './ranking'

/** Profits and sales are oldest first, ending in 2025. */
function company(
  symbol: string,
  profits: number[],
  extra: Partial<CompanyFigures> & { sales?: number[] } = {},
): CompanyFigures {
  const { sales = profits.map(() => 1000), ...rest } = extra
  const first = 2026 - profits.length
  return {
    symbol,
    name: symbol,
    sector: null,
    price: 10,
    shares: 100_000,
    shariahCompliant: true,
    annual: Object.fromEntries(
      profits.map((profit, i) => [String(first + i), { profit, sales: sales[i] }]),
    ),
    ...rest,
  }
}

const find = (rows: CompanyFigures[], symbol: string) =>
  rankCompanies(rows).ranked.find((row) => row.symbol === symbol)!

describe('positions', () => {
  it('spreads values from 0 to 100, shares ties and skips gaps', () => {
    expect(positions([3, 1, 2])).toEqual([100, 0, 50])
    expect(positions([5, 5, null, 1])).toEqual([75, 75, null, 0])
    expect(positions([7])).toEqual([null])
  })
})

describe('rankCompanies', () => {
  it('prefers the cheaper of two otherwise equal companies', () => {
    const rows = [
      company('DEAR', [100, 100, 100], { price: 20 }),
      company('CHEAP', [100, 100, 100]),
    ]
    expect(rankCompanies(rows).ranked.map((row) => row.symbol)).toEqual(['CHEAP', 'DEAR'])
    expect(find(rows, 'CHEAP').priceToEarnings).toBeCloseTo(10)
  })

  it('is not moved by a share split', () => {
    const others = [company('A', [50, 90, 100]), company('B', [100, 80, 60])]
    const before = find([...others, company('X', [80, 90, 95])], 'X')
    const after = find([...others, company('X', [80, 90, 95], { price: 5, shares: 200_000 })], 'X')
    expect(after).toEqual(before)
  })

  it('ranks a recovery from a loss above a slide into one', () => {
    const rows = [
      company('RECOVERY', [-100, -50, 50, 100]),
      company('SLIDE', [100, 50, -50, -100]),
    ]
    expect(find(rows, 'RECOVERY').parts.growth).toBeGreaterThan(find(rows, 'SLIDE').parts.growth!)
    expect(find(rows, 'SLIDE').priceToEarnings).toBeNull()
  })

  it('scores a bank without a margin on the other two parts', () => {
    const bank = company('BANK', [100, 100, 100])
    for (const year of Object.values(bank.annual)) delete year.sales
    const row = find([bank, company('A', [50, 60, 70]), company('B', [90, 90, 90])], 'BANK')
    expect(row.parts.profitability).toBeNull()
    expect(row.score).toBeCloseTo((row.parts.value! + row.parts.growth!) / 2)
  })

  it('gives no margin when sales are missing or profit comes from elsewhere', () => {
    const others = [company('A', [50, 60, 70]), company('B', [90, 90, 90])]
    // HUBC: no sales in the latest year, and a profit above sales the year before.
    const gap = company('GAP', [300, 340, 190, 240], { sales: [445, 415, 330, 0] })
    delete gap.annual['2025'].sales
    expect(find([gap, ...others], 'GAP').margin).toBeNull()
    const investor = company('INVESTOR', [100, 100, 190], { sales: [445, 415, 132] })
    expect(find([investor, ...others], 'INVESTOR').margin).toBeNull()
  })

  it('shows how far a rank depends on the weights', () => {
    const rows = [
      company('VALUE', [100, 100, 100], { price: 1, sales: [9000, 9000, 9000] }),
      company('MARGIN', [100, 100, 100], { price: 30, sales: [200, 200, 200] }),
      company('MIDDLE', [100, 100, 100], { price: 10 }),
    ]
    const row = find(rows, 'VALUE')
    expect(row.bestRank).toBe(1)
    expect(row.worstRank).toBe(3)
  })

  it('recognises a holding company by name when it has no sector label', () => {
    const { ranked, unranked } = rankCompanies([
      company('ENGROH', [1, 2, 3], { name: 'Engro Holdings Limited' }),
      company('A', [1, 2, 3]),
    ])
    expect(ranked.map((row) => row.symbol)).toEqual(['A'])
    expect(unranked[0].symbol).toBe('ENGROH')
  })

  it('leaves out companies it cannot compare, and says why', () => {
    const { ranked, unranked } = rankCompanies([
      company('SHORT', [1, 2]),
      company('NOPRICE', [1, 2, 3], { price: null }),
      company('HOLDCO', [1, 2, 3], { sector: 'Inv. Banks / Inv. Cos. / Securities Cos.' }),
    ])
    expect(ranked).toEqual([])
    expect(unranked.map((row) => row.symbol)).toEqual(['HOLDCO', 'NOPRICE', 'SHORT'])
    expect(unranked[0].reason).toContain('holding company')
    expect(unranked[2].reason).toContain('3 years')
  })
})
