import { describe, expect, it } from 'vitest'
import {
  cannotStart,
  evaluateTest,
  type CurrentQuote,
  type ForwardTest,
  type TestEntry,
} from './forward-test'

const START = '2026-12-28'

const entry = (rank: number | null, extra: Partial<TestEntry> = {}): TestEntry => ({
  symbol: `S${rank}`,
  rank,
  score: 50,
  price: 100,
  shares: 1000,
  stance: 'watch',
  confidence: null,
  fairValue: null,
  ...extra,
})

/** 25 companies; the better the rank, the bigger the gain: +25% down to +1%. */
const test: ForwardTest = {
  startedOn: START,
  method: 'ranking-v1',
  entries: Array.from({ length: 25 }, (_, i) => entry(i + 1)),
}

const quotesOn = (date: string, change: Record<string, Partial<CurrentQuote>> = {}) =>
  new Map<string, CurrentQuote>(
    test.entries.map((row) => [
      row.symbol,
      { price: 126 - row.rank!, date, shares: 1000, ...change[row.symbol] },
    ]),
  )

describe('evaluateTest', () => {
  it('compares equal amounts in the top ten with every ranked company', () => {
    const result = evaluateTest(test, quotesOn('2027-12-28'), [
      { date: START, close: 200 },
      { date: '2027-12-27', close: 220 },
    ])
    expect(result.top?.returnPct).toBeCloseTo(20.5)
    expect(result.all?.returnPct).toBeCloseTo(13)
    expect(result.bottom?.returnPct).toBeCloseTo(5.5)
    expect(result.lead).toBeCloseTo(7.5)
    expect(result.index?.returnPct).toBeCloseTo(10)
    expect([result.days, result.finished]).toEqual([365, true])
    expect(result.stale.concat(result.check)).toEqual([])
  })

  it('counts the extra shares after a split and asks for a check', () => {
    const quotes = quotesOn('2027-03-01', { S1: { price: 62.5, shares: 2000 } })
    const result = evaluateTest(test, quotes, [])
    expect(result.bySymbol[0].returnPct).toBeCloseTo(25)
    expect(result.check).toEqual(['S1'])
  })

  it('flags a fall that may be a split whose share count is not updated yet', () => {
    const quotes = quotesOn('2027-03-01', { S1: { price: 62.5 / 1.25 } })
    expect(evaluateTest(test, quotes, []).check).toEqual(['S1'])
  })

  it('keeps a company that stopped trading, at its last price', () => {
    const quotes = quotesOn('2027-06-01', { S2: { price: 40, date: '2027-01-10' } })
    quotes.delete('S3')
    const result = evaluateTest(test, quotes, [])
    expect(result.stale).toEqual(['S2', 'S3'])
    expect(result.bySymbol[1].returnPct).toBeCloseTo(-60)
    expect(result.top?.symbols).toContain('S2')
    expect(result.all?.symbols).toHaveLength(25)
  })

  it('groups stances, including companies that could not be ranked', () => {
    const entries = [...test.entries, entry(null, { symbol: 'X', stance: 'sell' })]
    const quotes = quotesOn('2027-03-01').set('X', { price: 90, date: '2027-03-01', shares: 1000 })
    const result = evaluateTest({ ...test, entries }, quotes, [])
    expect(result.stances).toEqual([
      { label: 'Stance: sell', symbols: ['X'], returnPct: expect.closeTo(-10) },
    ])
    expect(result.all?.symbols).not.toContain('X')
  })

  it('shows no index return when a level is missing or old', () => {
    const quotes = quotesOn('2027-03-01')
    expect(evaluateTest(test, quotes, [{ date: START, close: 200 }]).index).toBeNull()
    expect(evaluateTest(test, quotes, [{ date: '2027-03-01', close: 200 }]).index).toBeNull()
  })
})

describe('cannotStart', () => {
  const quotes = quotesOn(START)

  it('allows a first test on fresh prices from one day', () => {
    expect(cannotStart(test.entries, quotes, [], '2026-12-29')).toBeNull()
  })

  it('refuses old or mixed prices, a small group, and a near-copy', () => {
    expect(cannotStart(test.entries, quotes, [], '2027-01-05')).toMatch('Prices are from')
    const mixed = quotesOn(START, { S4: { date: '2026-12-11' } })
    expect(cannotStart(test.entries, mixed, [], '2026-12-29')).toMatch('different days')
    expect(cannotStart(test.entries.slice(0, 19), quotes, [], '2026-12-29')).toMatch('At least 20')
    const earlier = { ...test, startedOn: '2026-12-01' }
    expect(cannotStart(test.entries, quotes, [earlier], '2026-12-29')).toMatch('in 63 days')
  })
})
