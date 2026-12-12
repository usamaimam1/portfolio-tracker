import { describe, expect, it } from 'vitest'
import { buildTradeFlow, monthLabel } from './trade-flow'
import type { Transaction } from '../types'

function tx(partial: Partial<Transaction>): Transaction {
  return {
    id: partial.id ?? 't1',
    user_id: 'u1',
    symbol: 'FFC',
    type: 'buy',
    quantity: 100,
    price_per_share: 500,
    fees: 0,
    trade_date: '2026-06-10',
    notes: null,
    created_at: '2026-06-10T10:00:00Z',
    ...partial,
  }
}

describe('buildTradeFlow', () => {
  it('sums buys and sells per month', () => {
    const { points } = buildTradeFlow([
      tx({ id: 'a', trade_date: '2026-06-10', quantity: 100, price_per_share: 500 }),
      tx({ id: 'b', trade_date: '2026-06-20', quantity: 50, price_per_share: 520 }),
      tx({ id: 'c', trade_date: '2026-07-05', type: 'sell', quantity: 40, price_per_share: 600 }),
    ])

    expect(points.map((point) => point.month)).toEqual(['2026-06', '2026-07'])
    expect(points[0]).toMatchObject({ bought: 150, sold: 0, netInvested: 76_000 })
    expect(points[1]).toMatchObject({ bought: 0, sold: 40, netInvested: -24_000 })
  })

  it('keeps quiet months as gaps', () => {
    const { points, summary } = buildTradeFlow([
      tx({ trade_date: '2026-01-05' }),
      tx({ id: 'b', trade_date: '2026-04-05' }),
    ])

    expect(points.map((point) => point.month)).toEqual(['2026-01', '2026-02', '2026-03', '2026-04'])
    expect(summary.months).toBe(4)
    expect(points[1]).toMatchObject({ bought: 0, sold: 0 })
  })

  it('includes fees in the invested amount and the average buy price', () => {
    const { summary } = buildTradeFlow([
      tx({ quantity: 100, price_per_share: 500, fees: 200 }),
    ])

    expect(summary.invested).toBe(50_200)
    expect(summary.avgBuyPrice).toBe(502)
  })

  it('reports net quantity after sells', () => {
    const { summary } = buildTradeFlow([
      tx({ id: 'a', quantity: 100 }),
      tx({ id: 'b', trade_date: '2026-07-01', type: 'sell', quantity: 40 }),
    ])

    expect(summary.boughtQty).toBe(100)
    expect(summary.soldQty).toBe(40)
    expect(summary.netQty).toBe(60)
  })

  it('returns an empty series when there is nothing to show', () => {
    const { points, summary } = buildTradeFlow([])
    expect(points).toEqual([])
    expect(summary).toMatchObject({ boughtQty: 0, soldQty: 0, months: 0, avgBuyPrice: null })
  })

  it('crosses a year boundary', () => {
    const { points } = buildTradeFlow([
      tx({ trade_date: '2025-11-05' }),
      tx({ id: 'b', trade_date: '2026-02-05' }),
    ])
    expect(points.map((point) => point.month)).toEqual([
      '2025-11',
      '2025-12',
      '2026-01',
      '2026-02',
    ])
  })
})

describe('monthLabel', () => {
  it('formats as a short month with a two-digit year', () => {
    expect(monthLabel('2026-07')).toBe('Jul 26')
  })
})
