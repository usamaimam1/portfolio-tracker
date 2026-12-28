import { describe, expect, it } from 'vitest'
import { parseIndexCsv } from './index-levels'

describe('parseIndexCsv', () => {
  it('reads a downloaded history file, newest first with quoted numbers', () => {
    const text =
      '\uFEFF"Date","Price","Open"\n"12/28/2026","244,229.32","245,000.00"\n"12/01/2026","240,000.5","1"\n'
    expect(parseIndexCsv(text)).toEqual({
      error: null,
      levels: [
        { date: '2026-12-01', close: 240000.5 },
        { date: '2026-12-28', close: 244229.32 },
      ],
    })
  })

  it.each([
    ['2026-12-11', '2026-12-11'],
    ['Dec 11, 2026', '2026-12-11'],
    ['11-Dec-2026', '2026-12-11'],
    ['25/12/2026', '2026-12-25'],
  ])('reads %s', (raw, date) => {
    expect(parseIndexCsv(`Date,Close\n"${raw}",100`).levels).toEqual([{ date, close: 100 }])
  })

  it.each([
    ['Date,Close\n03/04/2026,100', 'day from the month'],
    ['Date,Close\n2026-02-31,100', 'Row 2'],
    ['Date,Close\n2026-02-01,n/a', 'Row 2'],
    ['Day,Value\n2026-02-01,1', 'Date column'],
    ['Date,Close\n', 'no rows'],
  ])('refuses %j', (text, message) => {
    const { levels, error } = parseIndexCsv(text)
    expect(levels).toEqual([])
    expect(error).toContain(message)
  })
})
