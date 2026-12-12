import { describe, expect, it } from 'vitest'
import { groupByCompany, youtubeTimestamp, type ReviewQueue } from './review-model'

function queue(partial: Partial<ReviewQueue> = {}): ReviewQueue {
  return { facts: [], claims: [], theses: [], checks: [], documents: {}, suggestions: {}, ...partial }
}

const fact = (id: string, symbol: string | null) =>
  ({
    id,
    company_symbol: symbol,
    line_item: 'revenue',
    statement: 'IS',
    period_end: '2025-12-31',
    unit: 'PKR_000',
    value: 1,
    page_no: 1,
    confidence: 0.9,
    verification: 'auto' as const,
    source_document_id: 'doc-1',
  })

const claim = (id: string, symbol: string | null) =>
  ({
    id,
    company_symbol: symbol,
    claim: 'x',
    quote: 'x',
    stance: 'bullish',
    kind: 'thesis',
    start_seconds: 5,
    confidence: 0.8,
    verification: 'auto' as const,
    source_document_id: 'doc-1',
  })

describe('groupByCompany', () => {
  it('groups facts and claims under the same company', () => {
    const groups = groupByCompany(
      queue({ facts: [fact('f1', 'FFC')], claims: [claim('c1', 'ffc')] }),
    )
    expect(groups).toHaveLength(1)
    expect(groups[0].symbol).toBe('FFC')
    expect(groups[0].total).toBe(2)
  })

  it('puts market-wide items in their own bucket', () => {
    const groups = groupByCompany(queue({ claims: [claim('c1', null)] }))
    expect(groups[0].symbol).toBe('Market-wide')
  })

  it('attributes failed checks through their document', () => {
    const groups = groupByCompany(
      queue({
        documents: { 'doc-1': { id: 'doc-1', title: 'FFC annual', source_url: null, symbol: 'FFC', doc_kind: 'annual' } },
        checks: [
          {
            id: 'k1',
            document_id: 'doc-1',
            check_name: 'gross_profit_identity',
            status: 'fail',
            detail: null,
            expected: 1,
            actual: 2,
            difference: 1,
          },
        ],
      }),
    )
    expect(groups[0].symbol).toBe('FFC')
    expect(groups[0].checks).toHaveLength(1)
  })

  it('sorts the busiest company first', () => {
    const groups = groupByCompany(
      queue({ facts: [fact('f1', 'MEBL'), fact('f2', 'FFC'), fact('f3', 'FFC')] }),
    )
    expect(groups.map((group) => group.symbol)).toEqual(['FFC', 'MEBL'])
  })

  it('returns nothing for an empty queue', () => {
    expect(groupByCompany(queue())).toEqual([])
  })
})

describe('ordering by check verdict', () => {
  const suggestion = (id: string, verdict: 'ok' | 'suspect' | 'duplicate') => ({
    item_type: 'fact' as const,
    item_id: id,
    verdict,
    findings: [],
    checked_at: '2026-12-12T00:00:00Z',
  })

  it('floats suspect facts above unchecked ones', () => {
    const groups = groupByCompany(
      queue({
        facts: [fact('f1', 'FFC'), fact('f2', 'FFC'), fact('f3', 'FFC')],
        suggestions: { 'fact:f3': suggestion('f3', 'suspect') },
      }),
    )
    expect(groups[0].facts.map((row) => row.id)).toEqual(['f3', 'f1', 'f2'])
  })

  it('treats duplicates like suspects and checked items last', () => {
    const groups = groupByCompany(
      queue({
        facts: [fact('f1', 'FFC'), fact('f2', 'FFC'), fact('f3', 'FFC')],
        suggestions: {
          'fact:f1': suggestion('f1', 'ok'),
          'fact:f3': suggestion('f3', 'duplicate'),
        },
      }),
    )
    expect(groups[0].facts.map((row) => row.id)).toEqual(['f3', 'f2', 'f1'])
  })
})

describe('youtubeTimestamp', () => {
  it('appends the offset to a watch url', () => {
    expect(youtubeTimestamp('https://www.youtube.com/watch?v=abc', 254)).toBe(
      'https://www.youtube.com/watch?v=abc&t=254s',
    )
  })

  it('returns the url untouched without a timestamp', () => {
    expect(youtubeTimestamp('https://www.youtube.com/watch?v=abc', null)).toBe(
      'https://www.youtube.com/watch?v=abc',
    )
    expect(youtubeTimestamp(null, 10)).toBeNull()
  })
})
