"""OCR for pages with no text layer.

Scanned filings arrive as images: pdfplumber returns nothing and the document
lands in `needs_review` with no facts. The page images themselves are usually
clean, so an OCR pass recovers them.

Tesseract is an external binary, not a Python package, so this module is written
to disappear quietly when it is not installed: `available()` is checked before
any work, and every other function raises `OcrUnavailable` if called anyway.
"""

from __future__ import annotations

import io
import logging
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Any

log = logging.getLogger(__name__)

DEFAULT_SCALE = 2.5  # ≈180 dpi, enough for 8pt statement text
MIN_TEXT_CHARS = 40


class OcrUnavailable(RuntimeError):
    """Raised when tesseract is not on PATH."""


def tesseract_path() -> str | None:
    return shutil.which('tesseract')


def available() -> bool:
    return tesseract_path() is not None


def _render_png(pdf_bytes: bytes, page_index: int, scale: float) -> bytes:
    import pypdfium2 as pdfium

    document = pdfium.PdfDocument(io.BytesIO(pdf_bytes))
    bitmap = document[page_index].render(scale=scale)
    image = bitmap.to_pil()
    buffer = io.BytesIO()
    image.save(buffer, format='PNG')
    return buffer.getvalue()


def ocr_page(
    pdf_bytes: bytes,
    page_index: int,
    *,
    scale: float = DEFAULT_SCALE,
    psm: int = 6,
    timeout: int = 60,
) -> str:
    """OCR one page (zero-based index) and return its text."""
    executable = tesseract_path()
    if not executable:
        raise OcrUnavailable('tesseract is not installed')

    png = _render_png(pdf_bytes, page_index, scale)
    with tempfile.TemporaryDirectory() as directory:
        image_path = Path(directory) / 'page.png'
        image_path.write_bytes(png)
        result = subprocess.run(
            [executable, str(image_path), 'stdout', '--psm', str(psm), '-l', 'eng'],
            capture_output=True,
            text=True,
            timeout=timeout,
        )
    if result.returncode != 0:
        raise OcrUnavailable(f'tesseract failed ({result.returncode}): {result.stderr[:200]}')
    return clean_text(result.stdout)


def clean_text(text: str) -> str:
    """Drop OCR noise but keep line structure, which the row parser relies on."""
    lines = []
    for raw in (text or '').splitlines():
        line = raw.rstrip()
        if not line.strip():
            continue
        letters = sum(1 for character in line if character.isalnum())
        if letters < 3:
            continue
        lines.append(line)
    return '\n'.join(lines)


def needs_ocr(page: dict[str, Any]) -> bool:
    return len((page.get('text') or '').strip()) < MIN_TEXT_CHARS


def fill_scanned_pages(
    pages: list[dict[str, Any]],
    pdf_bytes: bytes,
    *,
    max_pages: int = 60,
    scale: float = DEFAULT_SCALE,
    psm: int = 6,
) -> tuple[list[dict[str, Any]], int]:
    """OCR pages that have no text layer, in place.

    Returns the pages and how many were recovered. Documents that are partly
    scanned keep their text pages untouched.
    """
    if not available():
        return pages, 0

    candidates = [page for page in pages if needs_ocr(page)][:max_pages]
    recovered = 0
    for page in candidates:
        index = int(page['page_no']) - 1
        try:
            text = ocr_page(pdf_bytes, index, scale=scale, psm=psm)
        except (OcrUnavailable, subprocess.TimeoutExpired, Exception) as exc:  # noqa: BLE001
            log.warning('OCR failed on page %s: %s', page.get('page_no'), exc)
            continue
        if len(text) >= MIN_TEXT_CHARS:
            page['text'] = text
            page['is_scanned'] = False
            recovered += 1

    return pages, recovered
