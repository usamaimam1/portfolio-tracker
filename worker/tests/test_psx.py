"""Unit tests for the PSX parsing rules.

No network: every case below is a rule that has already bitten us against the
live site, captured as data.
"""

from __future__ import annotations

import pytest

from ptw import psx

FFC_INDEX = [
    {
        'Reports': '<a target="_blank" href="lib/DownloadPDF.php?id=FFC-Q1-2013">Quarterly</a>',
        'period_ended': '2013-03-31',
        'posting_date': '2018-12-27',
    },
    {
        'Reports': '<a target="_blank" href="lib/DownloadPDF.php?id=276333">Quarterly</a>',
        'period_ended': '2026-03-31',
        'posting_date': '2026-04-30',
    },
    {
        'Reports': '<a target="_blank" href="lib/DownloadPDF.php?id=270829">Annual</a>',
        'period_ended': '2025',
        'posting_date': '2026-02-23',
    },
    {
        'Reports': '<a target="_blank">Notes</a>',
        'period_ended': '2025-09-30',
        'posting_date': '2025-10-31',
    },
]


def test_extract_external_id_from_download_link():
    assert psx.extract_external_id('<a href="lib/DownloadPDF.php?id=276333">Q</a>') == '276333'


def test_extract_external_id_keeps_legacy_symbol_period_id():
    html = '<a href="lib/DownloadPDF.php?id=FFC-Q1-2013">Quarterly</a>'
    assert psx.extract_external_id(html) == 'FFC-Q1-2013'


def test_extract_external_id_from_dps_path():
    html = '<a href="https://dps.psx.com.pk/download/document/258110.pdf">Q2</a>'
    assert psx.extract_external_id(html) == '258110'


def test_extract_external_id_without_link_is_none():
    assert psx.extract_external_id('<span>nothing</span>') is None


def test_classify_quarter_end_date():
    assert psx.classify_period('2026-03-31', 'Quarterly') == {
        'doc_kind': 'q1',
        'period_end': '2026-03-31',
        'fiscal_year': 2026,
        'quarter': 1,
    }


def test_classify_year_only_annual_has_no_period_end():
    assert psx.classify_period('2025', 'Annual') == {
        'doc_kind': 'annual',
        'period_end': None,
        'fiscal_year': 2025,
        'quarter': None,
    }


def test_classify_non_quarter_month_falls_back_to_other():
    result = psx.classify_period('2024-05-31', 'Quarterly')
    assert result['doc_kind'] == 'other'
    assert result['quarter'] is None


def test_classify_prefers_annual_label():
    assert psx.classify_period('2024-12-31', 'Annual')['doc_kind'] == 'annual'


@pytest.mark.parametrize(
    ('iso_date', 'quarter'),
    [
        ('2025-03-31', 1),
        ('2025-06-30', 2),
        ('2025-09-30', 3),
        ('2025-12-31', 4),
        ('2025-01-31', None),
    ],
)
def test_quarter_from_date(iso_date, quarter):
    assert psx.quarter_from_date(iso_date) == quarter


def test_parse_filing_index_skips_unlinkable_rows():
    index = psx.parse_filing_index(FFC_INDEX, 'FFC')
    assert len(index.filings) == 3
    assert index.skipped == 1
    assert [f.external_id for f in index.filings] == ['FFC-Q1-2013', '276333', '270829']


def test_parse_filing_index_builds_titles_and_urls():
    index = psx.parse_filing_index(FFC_INDEX, 'FFC')
    latest = index.filings[1]
    assert latest.title == 'FFC Quarterly 2026-03-31'
    assert latest.source_url == 'https://financials.psx.com.pk/lib/DownloadPDF.php?id=276333'
    assert latest.published_at == '2026-04-30T00:00:00.000Z'


def test_parse_filing_index_rejects_non_list():
    with pytest.raises(ValueError):
        psx.parse_filing_index({'error': 'blocked'}, 'FFC')


def test_document_row_shape():
    filing = psx.parse_filing_index(FFC_INDEX, 'FFC').filings[0]
    assert psx.filing_to_document_row(filing, 'FFC') == {
        'symbol': 'FFC',
        'doc_kind': 'q1',
        'title': 'FFC Quarterly 2013-03-31',
        'source_system': 'psx_financials',
        'external_id': 'FFC-Q1-2013',
        'source_url': 'https://financials.psx.com.pk/lib/DownloadPDF.php?id=FFC-Q1-2013',
        'period_end': '2013-03-31',
        'fiscal_year': 2013,
        'quarter': 1,
        'consolidated': None,
        'published_at': '2018-12-27T00:00:00.000Z',
        'parse_state': 'registered',
    }


def test_storage_path_matches_the_netlify_writer():
    """Both writers share one bucket, so the key must be identical."""
    assert (
        psx.filing_storage_path('FFC', '276333', 2026, '2026-04-30T00:00:00.000Z', 'b12592249fc5')
        == 'FFC/2026/276333-b12592249f.pdf'
    )


def test_storage_path_changes_with_checksum():
    first = psx.filing_storage_path('FFC', '276333', 2026, None, '1' * 12)
    second = psx.filing_storage_path('FFC', '276333', 2026, None, '2' * 12)
    assert first != second


def test_storage_path_sanitises_and_falls_back():
    assert psx.filing_storage_path('FFC', '../etc/passwd', None, None, 'cafe') == (
        'FFC/unknown/.._etc_passwd-cafe.pdf'
    )


def test_looks_complete_accepts_pdf_with_trailer():
    body = b'%PDF-1.7\n1 0 obj\n<<>>\nendobj\ntrailer\n%%EOF\n'
    assert psx.looks_complete(body) == (True, 'pdf')


def test_looks_complete_rejects_truncated_pdf():
    complete, reason = psx.looks_complete(b'%PDF-1.7\n1 0 obj\n<<>>\n')
    assert complete is False
    assert 'truncated' in reason


def test_sniff_content_type():
    assert psx.sniff_content_type(b'%PDF-1.7 ...') == 'application/pdf'
    assert psx.sniff_content_type(b'<!DOCTYPE html><html></html>') == 'text/html'
    assert psx.sniff_content_type(b'name,value\nFFC,1') == 'text/plain'
    assert psx.sniff_content_type(b'\x00\x01\x02') is None
    assert psx.sniff_content_type(b'') is None
