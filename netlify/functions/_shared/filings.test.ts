import { describe, expect, it } from 'vitest'
import {
  MAX_FILING_BYTES,
  classifyPeriod,
  extractExternalId,
  filingStoragePath,
  filingToDocumentRow,
  parseFilingIndex,
  quarterFromDate,
  readResponseBody,
  sha256Hex,
  sniffContentType,
} from './filings.ts'

/** Two real rows from PSX `annQtrStmts.php` for FFC, plus one unlinkable row. */
const FFC_INDEX = [
  {
    Reports: '<a target="_blank" href="lib/DownloadPDF.php?id=FFC-Q1-2013">Quarterly</a>',
    period_ended: '2013-03-31',
    posting_date: '2018-12-27',
  },
  {
    Reports: '<a target="_blank" href="lib/DownloadPDF.php?id=276333">Quarterly</a>',
    period_ended: '2026-03-31',
    posting_date: '2026-04-30',
  },
  {
    Reports: '<a target="_blank" href="lib/DownloadPDF.php?id=270829">Annual</a>',
    period_ended: '2025',
    posting_date: '2026-02-23',
  },
  {
    Reports: '<a target="_blank">Notes</a>',
    period_ended: '2025-09-30',
    posting_date: '2025-10-31',
  },
]

describe('extractExternalId', () => {
  it('reads the id from the financials download link', () => {
    expect(extractExternalId('<a href="lib/DownloadPDF.php?id=276333">Quarterly</a>')).toBe('276333')
  })

  it('reads the legacy symbol-quarter id', () => {
    expect(extractExternalId('<a href="lib/DownloadPDF.php?id=FFC-Q1-2013">Quarterly</a>')).toBe(
      'FFC-Q1-2013',
    )
  })

  it('reads the DPS document path', () => {
    expect(
      extractExternalId('<a href="https://dps.psx.com.pk/download/document/258110.pdf">Q2</a>'),
    ).toBe('258110')
  })

  it('returns null when the row has no document link', () => {
    expect(extractExternalId('<span>Nothing here</span>')).toBeNull()
  })
})

describe('classifyPeriod', () => {
  it('maps a quarter-end date to the calendar quarter', () => {
    expect(classifyPeriod('2026-03-31', 'Quarterly')).toEqual({
      docKind: 'q1',
      periodEnd: '2026-03-31',
      fiscalYear: 2026,
      quarter: 1,
    })
  })

  it('keeps fiscalYear null for a year-only annual filing', () => {
    expect(classifyPeriod('2025', 'Annual')).toEqual({
      docKind: 'annual',
      periodEnd: null,
      fiscalYear: 2025,
      quarter: null,
    })
  })

  it('falls back to "other" for a period end that is not a quarter boundary', () => {
    expect(classifyPeriod('2024-05-31', 'Quarterly')).toMatchObject({
      docKind: 'other',
      periodEnd: '2024-05-31',
      quarter: null,
    })
  })

  it('prefers the annual label over the date shape', () => {
    expect(classifyPeriod('2024-12-31', 'Annual')).toMatchObject({
      docKind: 'annual',
      quarter: null,
    })
  })

  it('quantises months 3/6/9/12 only', () => {
    expect(quarterFromDate('2025-06-30')).toBe(2)
    expect(quarterFromDate('2025-09-30')).toBe(3)
    expect(quarterFromDate('2025-12-31')).toBe(4)
    expect(quarterFromDate('2025-01-31')).toBeNull()
  })
})

describe('parseFilingIndex', () => {
  it('parses, classifies, and skips unlinkable rows', () => {
    const parsed = parseFilingIndex(FFC_INDEX, 'FFC')
    expect(parsed.filings).toHaveLength(3)
    expect(parsed.skipped).toBe(1)

    const [q1, latest, annual] = parsed.filings
    expect(q1).toMatchObject({ externalId: 'FFC-Q1-2013', docKind: 'q1', periodEnd: '2013-03-31' })
    expect(latest).toMatchObject({
      externalId: '276333',
      docKind: 'q1',
      publishedAt: '2026-04-30T00:00:00.000Z',
    })
    expect(annual).toMatchObject({ docKind: 'annual', fiscalYear: 2025, periodEnd: null })
  })

  it('builds an absolute source url for every filing', () => {
    const parsed = parseFilingIndex(FFC_INDEX, 'FFC')
    expect(parsed.filings[1].sourceUrl).toBe(
      'https://financials.psx.com.pk/lib/DownloadPDF.php?id=276333',
    )
  })

  it('builds a human title from symbol, label, and period', () => {
    const parsed = parseFilingIndex(FFC_INDEX, 'FFC')
    expect(parsed.filings[1].title).toBe('FFC Quarterly 2026-03-31')
    expect(parsed.filings[2].title).toBe('FFC Annual 2025')
  })

  it('rejects a non-array payload instead of silently registering nothing', () => {
    expect(() => parseFilingIndex({ error: 'nope' }, 'FFC')).toThrow(/expected an array/)
    expect(() => parseFilingIndex('<html>blocked</html>', 'FFC')).toThrow(/expected an array/)
  })
})

describe('filingToDocumentRow', () => {
  it('produces a registered psx_financials row', () => {
    const [filing] = parseFilingIndex(FFC_INDEX, 'FFC').filings
    expect(filingToDocumentRow(filing, 'FFC')).toEqual({
      symbol: 'FFC',
      doc_kind: 'q1',
      title: 'FFC Quarterly 2013-03-31',
      source_system: 'psx_financials',
      external_id: 'FFC-Q1-2013',
      source_url: 'https://financials.psx.com.pk/lib/DownloadPDF.php?id=FFC-Q1-2013',
      period_end: '2013-03-31',
      fiscal_year: 2013,
      quarter: 1,
      consolidated: null,
      published_at: '2018-12-27T00:00:00.000Z',
      parse_state: 'registered',
    })
  })
})

describe('filingStoragePath', () => {
  const filing = { externalId: '276333', fiscalYear: 2026, publishedAt: '2026-04-30T00:00:00.000Z' }

  it('is deterministic for the same bytes', () => {
    const path = filingStoragePath('FFC', filing, 'abcdef1234567890')
    expect(path).toBe('FFC/2026/276333-abcdef1234.pdf')
    expect(filingStoragePath('FFC', filing, 'abcdef1234567890')).toBe(path)
  })

  it('changes when the checksum changes so re-published filings do not overwrite', () => {
    expect(filingStoragePath('FFC', filing, '1111111111111')).not.toBe(
      filingStoragePath('FFC', filing, '2222222222222'),
    )
  })

  it('sanitises ids and falls back to an unknown year', () => {
    expect(
      filingStoragePath('FFC', { externalId: '../etc/passwd', fiscalYear: null, publishedAt: null }, 'cafe'),
    ).toBe('FFC/unknown/.._etc_passwd-cafe.pdf')
  })

  it('honours the extension for non-PDF filings', () => {
    expect(filingStoragePath('FFC', filing, 'abcdef1234567890', 'html')).toMatch(/\.html$/)
  })
})

describe('sniffContentType', () => {
  const enc = (s: string) => new TextEncoder().encode(s)

  it('detects a PDF from its magic bytes', () => {
    expect(sniffContentType(enc('%PDF-1.7\n...'))).toBe('application/pdf')
  })

  it('detects HTML', () => {
    expect(sniffContentType(enc('<!DOCTYPE html><html><body>x</body></html>'))).toBe('text/html')
  })

  it('treats NUL-free text as plain text', () => {
    expect(sniffContentType(enc('name,value\nFFC,1'))).toBe('text/plain')
  })

  it('rejects binary that is neither PDF nor text', () => {
    expect(sniffContentType(new Uint8Array([0x00, 0x01, 0x02, 0x03]))).toBeNull()
  })

  it('rejects an empty body', () => {
    expect(sniffContentType(new Uint8Array([]))).toBeNull()
  })
})

describe('sha256Hex', () => {
  it('matches the known vector for "abc"', () => {
    expect(sha256Hex(new TextEncoder().encode('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    )
  })
})

describe('readResponseBody', () => {
  const pdfBytes = (body: string) => new TextEncoder().encode(body)

  it('returns a complete PDF when the stream ends', async () => {
    const body = '%PDF-1.7\n1 0 obj\n<<>>\nendobj\ntrailer\n%%EOF\n'
    const bytes = await readResponseBody(new Response(pdfBytes(body)))
    expect(Buffer.from(bytes).toString('latin1')).toBe(body)
  })

  it('rejects a PDF without its %%EOF trailer instead of storing a truncated file', async () => {
    const res = new Response(pdfBytes('%PDF-1.7\n1 0 obj\n<<>>\n'))
    await expect(readResponseBody(res)).rejects.toThrow(/truncated/)
  })

  it('accepts HTML that carries no PDF trailer', async () => {
    const res = new Response(pdfBytes('<html><body>ok</body></html>'))
    await expect(readResponseBody(res)).resolves.toBeInstanceOf(Uint8Array)
  })

  it('rejects an empty body', async () => {
    await expect(readResponseBody(new Response(new Uint8Array([])))).rejects.toThrow(/empty body/)
  })

  it('rejects a declared size over the bucket limit before downloading', async () => {
    const res = new Response(pdfBytes('%PDF-1.7\n%%EOF'), {
      headers: { 'content-length': String(MAX_FILING_BYTES + 1) },
    })
    await expect(readResponseBody(res)).rejects.toThrow(/over the .* byte limit/)
  })

  it('stops at the declared content-length instead of waiting for a stalled stream', async () => {
    const enc = new TextEncoder()
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(enc.encode('%PDF-1.7\n%%EOF\n'))
        controller.enqueue(enc.encode('TRAILING-JUNK'))
        // Deliberately never closes: PSX leaves the chunked connection parked.
      },
    })
    const res = new Response(stream, { headers: { 'content-length': '14' } })
    const bytes = await readResponseBody(res)
    expect(Buffer.from(bytes).toString('latin1')).toBe('%PDF-1.7\n%%EOF\n')
  })
})
