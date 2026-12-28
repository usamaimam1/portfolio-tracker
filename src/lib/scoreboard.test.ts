import { describe, expect, it } from 'vitest'
import { activeShare, buildScoreboard, levelOn, requiredEdge } from './scoreboard'
import type { Dividend, Holding, IndexConstituent, Transaction } from '../types'

const tx = (partial: Partial<Transaction>) =>
  ({
    symbol: 'FFC',
    type: 'buy',
    quantity: 100,
    price_per_share: 10,
    fees: 0,
    trade_date: '2026-01-01',
    ...partial,
  }) as Transaction

const holding = (symbol: string, marketValue: number, portfolioWeight = 100) =>
  ({ symbol, marketValue, portfolioWeight, currentPrice: 1 }) as Holding

const dividend = (amount: number, payment_date: string) =>
  ({ symbol: 'FFC', amount, payment_date }) as Dividend

const LEVELS = [
  { date: '2026-01-01', close: 100 },
  { date: '2026-01-06', close: 125 },
  { date: '2026-01-11', close: 150 },
]

function board(input: Partial<Parameters<typeof buildScoreboard>[0]>) {
  const result = buildScoreboard({
    transactions: [tx({})],
    dividends: [],
    holdings: [holding('FFC', 1500)],
    levels: LEVELS,
    end: '2026-01-11',
    ...input,
  })
  if (result.status !== 'ready') throw new Error(result.status)
  return result
}

describe('buildScoreboard', () => {
  it('is level when the portfolio moves exactly like the index', () => {
    const { total } = board({})
    expect(total).toMatchObject({ indexValue: 1500, lead: 0, leadPoints: 0 })
    expect(total.returnPct).toBeCloseTo(50)
    expect(total.indexReturnPct).toBeCloseTo(50)
  })

  it('buys the index on the day of each purchase, not at the start', () => {
    const { total } = board({
      transactions: [tx({}), tx({ trade_date: '2026-01-06' })],
      holdings: [holding('FFC', 2700)],
    })
    expect(total.indexValue).toBeCloseTo(1500 + 1200)
    expect(total.lead).toBeCloseTo(0)
    // Rs 1,000 for ten days and Rs 1,000 for five is Rs 1,500 on average.
    expect(total.returnPct).toBeCloseTo((700 / 1500) * 100)
  })

  it('counts trading costs against the portfolio', () => {
    expect(board({ transactions: [tx({ fees: 20 })] }).total.lead).toBeCloseTo(-30)
  })

  it('counts dividends and sales as money taken out of both sides', () => {
    const paid = board({ dividends: [dividend(125, '2026-01-06')] }).total
    expect(paid.indexValue).toBeCloseTo(1500 - 150)
    expect(paid.lead).toBeCloseTo(150)

    const sold = board({
      transactions: [tx({}), tx({ type: 'sell', trade_date: '2026-01-06', price_per_share: 12.5 })],
      holdings: [],
    }).total
    expect(sold).toMatchObject({ value: 0, returned: 1250 })
    expect(sold.lead).toBeCloseTo(0)
  })

  it('splits the lead by symbol, including ones since sold', () => {
    const result = board({
      transactions: [
        tx({}),
        tx({ symbol: 'MTL' }),
        tx({ symbol: 'MTL', type: 'sell', trade_date: '2026-01-06' }),
      ],
      holdings: [holding('FFC', 1600)],
    })
    expect(result.bySymbol.map((row) => row.symbol)).toEqual(['FFC', 'MTL'])
    const sum = result.bySymbol.reduce((total, row) => total + row.lead, 0)
    expect(sum).toBeCloseTo(result.total.lead)
  })

  it('refuses to score with levels or prices missing', () => {
    const base = { transactions: [tx({})], dividends: [], end: '2026-01-11' }
    expect(
      buildScoreboard({
        ...base,
        transactions: [tx({}), tx({ trade_date: '2026-01-12' })],
        holdings: [holding('FFC', 1)],
        levels: LEVELS,
      }),
    ).toEqual({ status: 'old-prices', priceDate: '2026-01-11', lastFlow: '2026-01-12' })
    expect(
      buildScoreboard({ ...base, holdings: [holding('FFC', 1)], levels: LEVELS.slice(1) }),
    ).toEqual({ status: 'missing-levels', from: '2026-01-01', to: '2026-01-01', days: 1 })
    expect(
      buildScoreboard({
        ...base,
        holdings: [{ ...holding('FFC', 0), currentPrice: null }],
        levels: LEVELS,
      }),
    ).toEqual({ status: 'no-price', symbols: ['FFC'] })
  })
})

describe('levelOn', () => {
  it('uses the last close before a holiday, but not one from weeks ago', () => {
    expect(levelOn(LEVELS, '2026-01-10')?.date).toBe('2026-01-06')
    expect(levelOn(LEVELS, '2025-12-31')).toBeNull()
    expect(levelOn(LEVELS, '2026-01-19')).toBeNull()
  })
})

describe('active share', () => {
  const index = [
    { symbol: 'FFC', weight_pct: 60 },
    { symbol: 'OGDC', weight_pct: 40 },
  ] as IndexConstituent[]

  it('is nothing for the index itself and everything for no overlap', () => {
    expect(activeShare([holding('FFC', 1, 60), holding('OGDC', 1, 40)], index)).toBe(0)
    expect(activeShare([holding('NML', 1, 100)], index)).toBe(100)
    expect(activeShare([holding('FFC', 1, 80), holding('OGDC', 1, 20)], index)).toBe(20)
  })

  it('makes a small difference work harder', () => {
    expect(requiredEdge(20)).toBeCloseTo(25)
    expect(requiredEdge(0)).toBeNull()
  })
})
