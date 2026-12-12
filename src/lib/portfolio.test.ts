import { describe, expect, it } from 'vitest'
import {
  computeHoldings,
  findOversells,
  normalizeSymbol,
  parseNum,
  userTransactionFees,
} from './portfolio'
import type { StockPrice, Transaction } from '../types'

let seq = 0

function makeTx(
  overrides: Partial<Transaction> & Pick<Transaction, 'type' | 'quantity' | 'price_per_share'>,
): Transaction {
  seq += 1
  return {
    id: `tx-${String(seq).padStart(3, '0')}`,
    user_id: 'user-1',
    symbol: 'FFC',
    trade_date: '2025-01-02',
    created_at: '2025-01-02T10:00:00.000Z',
    fees: 0,
    notes: null,
    ...overrides,
  }
}

function priceMap(entries: Array<[string, number]>, shariahCompliant = false): Map<string, StockPrice> {
  return new Map(
    entries.map(([symbol, price]) => [
      symbol,
      {
        symbol,
        name: symbol,
        price,
        prev_close: null,
        shariah_compliant: shariahCompliant,
        updated_at: '2025-01-02T00:00:00.000Z',
      },
    ]),
  )
}

describe('parseNum', () => {
  it('parses Postgres numerics returned as strings', () => {
    expect(parseNum('12.5')).toBe(12.5)
    expect(parseNum('1,234.50')).toBe(1234.5)
  })

  it('never returns NaN', () => {
    expect(parseNum('')).toBe(0)
    expect(parseNum('   ')).toBe(0)
    expect(parseNum('abc')).toBe(0)
    expect(parseNum(Number.NaN)).toBe(0)
    expect(parseNum(Infinity)).toBe(0)
    expect(parseNum(null)).toBe(0)
    expect(parseNum(undefined)).toBe(0)
  })
})

describe('normalizeSymbol', () => {
  it('trims before stripping the ex-dividend marker', () => {
    expect(normalizeSymbol(' ffc ')).toBe('FFC')
    expect(normalizeSymbol('XYZ XD ')).toBe('XYZ')
    expect(normalizeSymbol('XYZ XD')).toBe('XYZ')
    expect(normalizeSymbol('FFC (XD)')).toBe('FFC')
  })

  it('does not return a bare marker', () => {
    expect(normalizeSymbol('XD')).toBe('')
  })
})

describe('userTransactionFees', () => {
  it('uses the itemised broker breakdown when present', () => {
    const fees = userTransactionFees(
      makeTx({
        type: 'buy',
        quantity: 100,
        price_per_share: 10,
        fees: 0,
        commission_amount: 250,
        cvt_wht: 10,
        secp_laga: 5,
        psx_laga: 5,
        sales_tax: 20,
        nccpl: 2,
        advance_tax: 8,
        cdc_charges: 3,
      }),
    )

    expect(fees).toBe(303)
  })

  it('prefers the breakdown over a stale fees total', () => {
    const fees = userTransactionFees(
      makeTx({
        type: 'buy',
        quantity: 1,
        price_per_share: 1,
        fees: 100,
        commission_amount: 250,
        cvt_wht: 10,
      }),
    )

    expect(fees).toBe(260)
  })

  it('falls back to fees for manual entries with no breakdown', () => {
    expect(userTransactionFees(makeTx({ type: 'buy', quantity: 1, price_per_share: 1, fees: 99.5 }))).toBe(99.5)
  })

  it('returns 0 when nothing is recorded', () => {
    expect(userTransactionFees(makeTx({ type: 'buy', quantity: 1, price_per_share: 1 }))).toBe(0)
  })
})

describe('computeHoldings', () => {
  it('adds buy fees to the cost basis', () => {
    const [holding] = computeHoldings(
      [makeTx({ type: 'buy', quantity: 100, price_per_share: 10, fees: 50 })],
      priceMap([['FFC', 12]]),
    )

    expect(holding.quantity).toBe(100)
    expect(holding.costBasis).toBe(1050)
    expect(holding.avgCost).toBe(10.5)
    expect(holding.marketValue).toBe(1200)
    expect(holding.unrealizedPnl).toBe(150)
    expect(holding.portfolioWeight).toBe(100)
  })

  it('keeps the average cost intact through a partial sell', () => {
    const [holding] = computeHoldings(
      [
        makeTx({ type: 'buy', quantity: 100, price_per_share: 10, trade_date: '2025-01-02' }),
        makeTx({ type: 'sell', quantity: 40, price_per_share: 15, trade_date: '2025-02-02' }),
      ],
      priceMap([['FFC', 12]]),
    )

    expect(holding.quantity).toBe(60)
    expect(holding.costBasis).toBe(600)
    expect(holding.avgCost).toBe(10)
  })

  it('clamps a sell that exceeds the quantity held instead of going negative', () => {
    const transactions = [
      makeTx({ type: 'buy', quantity: 100, price_per_share: 10, trade_date: '2025-01-02' }),
      makeTx({ type: 'sell', quantity: 150, price_per_share: 12, trade_date: '2025-02-02' }),
    ]

    const holdings = computeHoldings(transactions, priceMap([['FFC', 12]]))

    expect(holdings).toHaveLength(0)
    expect(findOversells(transactions)).toEqual([
      { symbol: 'FFC', tradeDate: '2025-02-02', requested: 150, available: 100 },
    ])
  })

  it('treats a sell with no prior buy as a no-op and reports it', () => {
    const transactions = [makeTx({ type: 'sell', quantity: 10, price_per_share: 12 })]

    expect(computeHoldings(transactions, priceMap([['FFC', 12]]))).toHaveLength(0)
    expect(findOversells(transactions)).toHaveLength(1)
    expect(findOversells(transactions)[0].available).toBe(0)
  })

  it('applies a same-day buy before a same-day sell regardless of insertion order', () => {
    const transactions = [
      // Created first, but the buy must be replayed first.
      makeTx({ type: 'sell', quantity: 40, price_per_share: 15 }),
      makeTx({ type: 'buy', quantity: 100, price_per_share: 10 }),
    ]

    const holdings = computeHoldings(transactions, priceMap([['FFC', 12]]))

    expect(holdings).toHaveLength(1)
    expect(holdings[0].quantity).toBe(60)
    expect(findOversells(transactions)).toHaveLength(0)
  })

  it('skips rows with non-positive quantities', () => {
    const holdings = computeHoldings(
      [makeTx({ type: 'buy', quantity: Number.NaN, price_per_share: 10 })],
      priceMap([['FFC', 12]]),
    )

    expect(holdings).toHaveLength(0)
  })

  it('does not propagate NaN from a malformed price', () => {
    const [holding] = computeHoldings(
      [makeTx({ type: 'buy', quantity: 10, price_per_share: Number.NaN, fees: 5 })],
      priceMap([['FFC', 12]]),
    )

    expect(holding.costBasis).toBe(5)
    expect(Number.isFinite(holding.avgCost)).toBe(true)
    expect(Number.isFinite(holding.portfolioWeight)).toBe(true)
  })

  it('falls back to the price compliance flag when no shariah list is loaded', () => {
    const [holding] = computeHoldings(
      [makeTx({ type: 'buy', quantity: 10, price_per_share: 10 })],
      priceMap([['FFC', 12]], true),
      new Set(),
    )

    expect(holding.shariahCompliant).toBe(true)
  })
})
