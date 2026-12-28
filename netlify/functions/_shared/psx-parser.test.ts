import { describe, expect, it } from 'vitest'
import { parsePsxIndexHtml } from './psx-parser'

describe('parsePsxIndexHtml', () => {
  it('reads a constituent and shows "&" in its name', () => {
    const empty = '<td></td>'
    const html = `<table><tbody class="tbl__body"><tr>
      <td data-order="OGDC"><a class="tbl__symbol"><strong>OGDC</strong></a></td>
      <td>Oil &amp; Gas Development Company Limited</td>
      <td data-order="300"></td><td data-order="310.5"></td>${empty}${empty}
      <td>7.41%</td>${empty}<td data-order="1000"></td>${empty}<td data-order="5000000"></td>
    </tr></tbody></table>`
    expect(parsePsxIndexHtml(html)).toEqual([
      {
        symbol: 'OGDC',
        name: 'Oil & Gas Development Company Limited',
        weight_pct: 7.41,
        price: 310.5,
        prev_close: 300,
        volume: 1000,
        market_cap_m: 5,
      },
    ])
  })
})
