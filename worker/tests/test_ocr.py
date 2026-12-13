"""OCR plumbing, tested without the tesseract binary present."""

from __future__ import annotations

import pytest

from ptw import ocr


def page(page_no: int, text: str) -> dict:
    return {'page_no': page_no, 'text': text, 'is_scanned': len(text.strip()) < 40}


def test_availability_follows_the_binary(monkeypatch):
    monkeypatch.setattr(ocr.shutil, 'which', lambda name: None)
    assert ocr.available() is False
    monkeypatch.setattr(ocr.shutil, 'which', lambda name: '/opt/homebrew/bin/tesseract')
    assert ocr.available() is True


def test_ocr_page_refuses_without_the_binary(monkeypatch):
    monkeypatch.setattr(ocr, 'tesseract_path', lambda: None)
    with pytest.raises(ocr.OcrUnavailable):
        ocr.ocr_page(b'%PDF-1.4', 0)


def test_fill_scanned_pages_is_a_no_op_without_the_binary(monkeypatch):
    monkeypatch.setattr(ocr, 'available', lambda: False)
    pages = [page(1, ''), page(2, 'Trade and other payables 194,053,067')]
    filled, recovered = ocr.fill_scanned_pages(pages, b'%PDF-1.4')
    assert recovered == 0
    assert filled[0]['text'] == ''


def test_fill_scanned_pages_replaces_only_empty_pages(monkeypatch):
    monkeypatch.setattr(ocr, 'available', lambda: True)
    monkeypatch.setattr(
        ocr,
        'ocr_page',
        lambda body, index, **kwargs: (
            f'OCR text for page {index + 1}\nRevenue 1,234,567\nCost of sales (987,654)'
        ),
    )
    pages = [page(1, ''), page(2, 'Trade and other payables 194,053,067 186,051,998')]
    filled, recovered = ocr.fill_scanned_pages(pages, b'%PDF-1.4')

    assert recovered == 1
    assert filled[0]['text'].startswith('OCR text for page 1')
    assert filled[0]['is_scanned'] is False
    assert filled[1]['text'].startswith('Trade and other payables')


def test_fill_scanned_pages_keeps_going_when_one_page_fails(monkeypatch):
    monkeypatch.setattr(ocr, 'available', lambda: True)
    calls = {'n': 0}

    def flaky(body, index, **kwargs):
        calls['n'] += 1
        if index == 0:
            raise ocr.OcrUnavailable('boom')
        return 'Recovered text that is long enough to count as a real page of content.'

    monkeypatch.setattr(ocr, 'ocr_page', flaky)
    pages = [page(1, ''), page(2, '')]
    filled, recovered = ocr.fill_scanned_pages(pages, b'%PDF-1.4')

    assert calls['n'] == 2
    assert recovered == 1
    assert filled[0]['text'] == ''
    assert filled[1]['text'].startswith('Recovered text')


def test_fill_scanned_pages_respects_the_page_cap(monkeypatch):
    monkeypatch.setattr(ocr, 'available', lambda: True)
    seen: list[int] = []
    monkeypatch.setattr(
        ocr, 'ocr_page', lambda body, index, **kwargs: seen.append(index) or 'x' * 50
    )
    pages = [page(number, '') for number in range(1, 6)]
    ocr.fill_scanned_pages(pages, b'%PDF-1.4', max_pages=2)
    assert seen == [0, 1]


def test_clean_text_drops_noise_but_keeps_rows():
    raw = (
        '  \n1\n~\nCash and balances with treasury banks   574,808,391\n\n---\n'
        'OTHER BANKS 65,852,900\n'
    )
    cleaned = ocr.clean_text(raw)
    assert cleaned.splitlines() == [
        'Cash and balances with treasury banks   574,808,391',
        'OTHER BANKS 65,852,900',
    ]


def test_needs_ocr_threshold():
    assert ocr.needs_ocr({'text': ''}) is True
    assert ocr.needs_ocr({'text': 'short'}) is True
    assert ocr.needs_ocr({'text': 'x' * 100}) is False


def test_sanitize_text_drops_control_characters():
    from ptw.documents import sanitize_text

    assert sanitize_text('a\x00b\nc\x0cd\te') == 'ab\ncd\te'
    assert sanitize_text(None) == ''
