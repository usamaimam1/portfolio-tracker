import { describe, expect, it } from 'vitest'
import {
  flaggedCount,
  formatFactValue,
  groupFacts,
  headlineValuation,
  latestPeriod,
  periodsOf,
  pricePosition,
  statementLabel,
  upsidePct,
  youtubeTimestamp,
  type ResearchFact,
  type ResearchValuation,
} from './research-api'

function fact(partial: Partial<ResearchFact>): ResearchFact {
  return {
    id: partial.id ?? 'f1',
    company_symbol: 'FFC',
    line_item: 'revenue',
    statement: 'IS',
    period_end: '2025-12-31',
    period_kind: 'A',
    unit: 'PKR_000',
    value: 1,
    page_no: 1,
    confidence: 0.9,
    verification: 'auto',
    source_document_id: 'doc-1',
    ...partial,
  }
}

describe('groupFacts', () => {
  it('shows only the latest period by default', () => {
    const groups = groupFacts([
      fact({ id: 'a', period_end: '2025-12-31' }),
      fact({ id: 'b', period_end: '2024-12-31' }),
    ])
    expect(groups.flatMap((group) => group.facts).map((row) => row.id)).toEqual(['a'])
  })

  it('orders profit or loss before balance sheet before cash flows', () => {
    const groups = groupFacts([
      fact({ id: 'cf', statement: 'CF' }),
      fact({ id: 'bs', statement: 'BS' }),
      fact({ id: 'is', statement: 'IS' }),
    ])
    expect(groups.map((group) => group.statement)).toEqual(['IS', 'BS', 'CF'])
    expect(groups[0].label).toBe('Profit or loss')
  })

  it('accepts an explicit period', () => {
    const groups = groupFacts(
      [fact({ id: 'a', period_end: '2025-12-31' }), fact({ id: 'b', period_end: '2024-12-31' })],
      '2024-12-31',
    )
    expect(groups.flatMap((group) => group.facts).map((row) => row.id)).toEqual(['b'])
  })

  it('returns nothing for no facts', () => {
    expect(groupFacts([])).toEqual([])
  })
})

describe('periods', () => {
  it('lists distinct periods newest first', () => {
    expect(
      periodsOf([
        fact({ period_end: '2024-12-31' }),
        fact({ period_end: '2025-12-31' }),
        fact({ period_end: '2024-12-31' }),
      ]),
    ).toEqual(['2025-12-31', '2024-12-31'])
  })

  it('prefers the latest full year over a newer quarter', () => {
    expect(
      latestPeriod([
        fact({ period_end: '2026-03-31', period_kind: 'Q' }),
        fact({ period_end: '2025-12-31', period_kind: 'A' }),
        fact({ period_end: '2024-12-31', period_kind: 'A' }),
      ]),
    ).toBe('2025-12-31')
  })

  it('reports the latest period', () => {
    expect(latestPeriod([fact({ period_end: '2024-06-30' }), fact({ period_end: '2025-06-30' })])).toBe(
      '2025-06-30',
    )
    expect(latestPeriod([])).toBeNull()
  })
})

describe('valuation helpers', () => {
  const valuations: ResearchValuation[] = [
    { method: 'earnings_power', fair_low: 287, fair_base: 323, fair_high: 369, notes: null },
    { method: 'composite', fair_low: 114, fair_base: 303, fair_high: 471, notes: null },
  ]

  it('prefers the composite scenario', () => {
    expect(headlineValuation(valuations)?.method).toBe('composite')
    expect(headlineValuation([])).toBeNull()
  })

  it('computes upside against the price', () => {
    expect(upsidePct(600, 300)).toBeCloseTo(-50, 5)
    expect(upsidePct(null, 300)).toBeNull()
    expect(upsidePct(0, 300)).toBeNull()
  })

  it('places the price inside the range, clamped', () => {
    expect(pricePosition(300, 100, 500)).toBeCloseTo(50, 5)
    expect(pricePosition(50, 100, 500)).toBe(0)
    expect(pricePosition(900, 100, 500)).toBe(100)
    expect(pricePosition(null, 100, 500)).toBeNull()
  })
})

describe('presentation', () => {
  it('formats values with their unit', () => {
    expect(formatFactValue(432410443, 'PKR_000')).toBe("432,410,443 PKR '000")
    expect(formatFactValue(51.69, 'PKR')).toBe('51.69 PKR')
  })

  it('names statements', () => {
    expect(statementLabel('BS')).toBe('Balance sheet')
    expect(statementLabel('ZZ')).toBe('ZZ')
  })

  it('counts flagged suggestions', () => {
    expect(
      flaggedCount({
        'fact:a': { item_type: 'fact', item_id: 'a', verdict: 'suspect', findings: [] },
        'fact:b': { item_type: 'fact', item_id: 'b', verdict: 'ok', findings: [] },
        'claim:c': { item_type: 'claim', item_id: 'c', verdict: 'duplicate', findings: [] },
      }),
    ).toBe(2)
  })

  it('deep-links a claim to its moment in the video', () => {
    expect(youtubeTimestamp('https://youtu.be/x', 90)).toBe('https://youtu.be/x?t=90s')
    expect(youtubeTimestamp(null, 90)).toBeNull()
  })
})
