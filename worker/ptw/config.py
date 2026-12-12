"""Configuration for the research worker.

Every value comes from the environment so the same code runs against the local
Supabase stack and the hosted project.
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path


def _load_dotenv(path: Path) -> None:
    """Minimal .env loader: this worker should not need python-dotenv."""
    if not path.is_file():
        return
    for raw in path.read_text().splitlines():
        line = raw.strip()
        if not line or line.startswith('#') or '=' not in line:
            continue
        key, _, value = line.partition('=')
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        os.environ.setdefault(key, value)


def _float(name: str, default: float) -> float:
    raw = os.environ.get(name)
    if not raw:
        return default
    try:
        return float(raw)
    except ValueError:
        return default


def _int(name: str, default: int) -> int:
    raw = os.environ.get(name)
    if not raw:
        return default
    try:
        return int(raw)
    except ValueError:
        return default


@dataclass(frozen=True)
class Settings:
    supabase_url: str
    service_key: str
    bucket: str = 'filings'
    worker_id: str = 'ptw-local'
    concurrency: int = 3
    # Downloads: PSX trickles bytes and then parks the socket, so we stop on an
    # idle gap rather than waiting for the stream to end.
    connect_timeout_s: int = 20
    # PSX stalls for tens of seconds mid-transfer; a short idle window turns a
    # slow download into a truncated one and the retry starts from zero.
    idle_timeout_s: int = 90
    download_deadline_s: int = 1800
    max_download_bytes: int = 20 * 1024 * 1024
    # PSX closes a connection at ~6 MB / ~11 min; above this a file cannot arrive.
    max_transport_bytes: int = 7_000_000
    max_pages: int = 800
    # OCR runs only when the tesseract binary is present.
    ocr_enabled: bool = True
    ocr_max_pages: int = 60
    ocr_psm: int = 6
    poll_seconds: int = 5
    # Facts are user-scoped; jobs without a requester fall back to this account.
    facts_owner_user_id: str | None = None
    # YouTube ingest
    youtube_handle: str = '@AbdulRehmanNajamOfficial'
    youtube_channel_id: str | None = None
    youtube_api_key: str | None = None
    youtube_limit: int = 15
    # DeepSeek
    deepseek_api_key: str | None = None
    deepseek_base_url: str = 'https://api.deepseek.com'
    deepseek_model: str = 'deepseek-chat'
    llm_input_usd_per_mtok: float = 0.27
    llm_output_usd_per_mtok: float = 1.10
    # Valuation assumptions the investor controls, not the model.
    valuation_required_return: float = 0.16
    valuation_dividend_growth: float = 0.05
    valuation_target_pb: float = 1.2

    @property
    def rest_url(self) -> str:
        return f'{self.supabase_url}/rest/v1'

    @property
    def storage_url(self) -> str:
        return f'{self.supabase_url}/storage/v1'


def load_settings(env_file: str | Path | None = None) -> Settings:
    if env_file:
        _load_dotenv(Path(env_file))
    else:
        _load_dotenv(Path.cwd() / '.env.local')

    url = os.environ.get('SUPABASE_URL') or os.environ.get('VITE_SUPABASE_URL')
    key = os.environ.get('SUPABASE_SERVICE_ROLE_KEY')
    if not url or not key:
        raise SystemExit(
            'Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (worker/.env.example).'
        )

    return Settings(
        supabase_url=url.rstrip('/'),
        service_key=key,
        bucket=os.environ.get('FILINGS_BUCKET', 'filings'),
        worker_id=os.environ.get('WORKER_ID', f'ptw-{os.getpid()}'),
        concurrency=_int('WORKER_CONCURRENCY', 3),
        connect_timeout_s=_int('PSX_CONNECT_TIMEOUT_S', 20),
        idle_timeout_s=_int('PSX_IDLE_TIMEOUT_S', 90),
        download_deadline_s=_int('PSX_DOWNLOAD_DEADLINE_S', 1800),
        max_download_bytes=_int('PSX_MAX_DOWNLOAD_BYTES', 20 * 1024 * 1024),
        max_transport_bytes=_int('PSX_MAX_TRANSPORT_BYTES', 7_000_000),
        max_pages=_int('WORKER_MAX_PAGES', 800),
        ocr_enabled=os.environ.get('OCR_ENABLED', 'true').lower() not in ('0', 'false', 'no'),
        ocr_max_pages=_int('OCR_MAX_PAGES', 60),
        ocr_psm=_int('OCR_PSM', 6),
        poll_seconds=_int('WORKER_POLL_SECONDS', 5),
        facts_owner_user_id=os.environ.get('FACTS_OWNER_USER_ID') or None,
        youtube_handle=os.environ.get('YOUTUBE_HANDLE', '@AbdulRehmanNajamOfficial'),
        youtube_channel_id=os.environ.get('YOUTUBE_CHANNEL_ID') or None,
        youtube_api_key=os.environ.get('YOUTUBE_API_KEY') or None,
        youtube_limit=_int('YOUTUBE_LIMIT', 15),
        deepseek_api_key=os.environ.get('DEEPSEEK_API_KEY') or None,
        deepseek_base_url=os.environ.get('DEEPSEEK_BASE_URL', 'https://api.deepseek.com').rstrip('/'),
        deepseek_model=os.environ.get('DEEPSEEK_MODEL', 'deepseek-chat'),
        llm_input_usd_per_mtok=_float('LLM_INPUT_USD_PER_MTOK', 0.27),
        llm_output_usd_per_mtok=_float('LLM_OUTPUT_USD_PER_MTOK', 1.10),
        valuation_required_return=_float('VALUATION_REQUIRED_RETURN', 0.16),
        valuation_dividend_growth=_float('VALUATION_DIVIDEND_GROWTH', 0.05),
        valuation_target_pb=_float('VALUATION_TARGET_PB', 1.2),
    )
