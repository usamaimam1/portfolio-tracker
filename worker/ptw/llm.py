"""DeepSeek chat completions in JSON mode, with usage accounting.

The LLM is only ever asked for prose and labels. Anything numeric that reaches a
database table is computed in Python first; the thesis stage re-checks that no
number appears in the model's output that was not in its input.
"""

from __future__ import annotations

import json
import logging
import time
from dataclasses import dataclass
from typing import Any

import requests

from .config import Settings
from .db import Db

log = logging.getLogger(__name__)

RETRY_STATUS = {408, 429, 500, 502, 503, 504}


class LLMError(Exception):
    def __init__(self, message: str, retryable: bool = True) -> None:
        super().__init__(message)
        self.retryable = retryable


@dataclass
class ChatResult:
    payload: dict[str, Any]
    model: str
    input_tokens: int
    output_tokens: int
    cost_usd: float


class LLM:
    def __init__(self, settings: Settings, db: Db | None = None) -> None:
        self.settings = settings
        self.db = db
        self._session = requests.Session()

    # ------------------------------------------------------------------ call
    def chat_json(
        self,
        system: str,
        user: str,
        *,
        kind: str,
        user_id: str | None = None,
        max_tokens: int = 2000,
        temperature: float = 0.2,
    ) -> ChatResult:
        if not self.settings.deepseek_api_key:
            raise LLMError('DEEPSEEK_API_KEY is not set', retryable=False)

        body = {
            'model': self.settings.deepseek_model,
            'messages': [
                {'role': 'system', 'content': system},
                {'role': 'user', 'content': user},
            ],
            'response_format': {'type': 'json_object'},
            'temperature': temperature,
            'max_tokens': max_tokens,
            'stream': False,
        }

        last_error: Exception | None = None
        for attempt in range(3):
            if attempt:
                time.sleep(2 * attempt)
            try:
                response = self._session.post(
                    f'{self.settings.deepseek_base_url}/chat/completions',
                    headers={
                        'Authorization': f'Bearer {self.settings.deepseek_api_key}',
                        'Content-Type': 'application/json',
                    },
                    json=body,
                    timeout=180,
                )
            except requests.RequestException as exc:
                last_error = LLMError(f'DeepSeek request failed: {exc}')
                continue

            if response.status_code in RETRY_STATUS:
                last_error = LLMError(
                    f'DeepSeek returned {response.status_code}: {response.text[:200]}'
                )
                continue
            if response.status_code != 200:
                raise LLMError(
                    f'DeepSeek rejected the request ({response.status_code}): '
                    f'{response.text[:300]}',
                    retryable=False,
                )

            payload = response.json()
            content = (payload.get('choices') or [{}])[0].get('message', {}).get('content') or ''
            usage = payload.get('usage') or {}
            input_tokens = int(usage.get('prompt_tokens') or 0)
            output_tokens = int(usage.get('completion_tokens') or 0)
            cost = self._cost(input_tokens, output_tokens)

            try:
                parsed = json.loads(content)
            except ValueError as exc:
                raise LLMError(
                    f'Model did not return JSON: {content[:200]}', retryable=False
                ) from exc
            if not isinstance(parsed, dict):
                raise LLMError('Model returned JSON that is not an object', retryable=False)

            self._record_usage(user_id, kind, input_tokens, output_tokens, cost)
            return ChatResult(
                payload=parsed,
                model=self.settings.deepseek_model,
                input_tokens=input_tokens,
                output_tokens=output_tokens,
                cost_usd=cost,
            )

        raise last_error or LLMError('DeepSeek call failed')

    # ------------------------------------------------------------- accounting
    def _cost(self, input_tokens: int, output_tokens: int) -> float:
        return round(
            input_tokens * self.settings.llm_input_usd_per_mtok / 1_000_000
            + output_tokens * self.settings.llm_output_usd_per_mtok / 1_000_000,
            6,
        )

    def _record_usage(
        self, user_id: str | None, kind: str, input_tokens: int, output_tokens: int, cost: float
    ) -> None:
        if not self.db:
            return
        try:
            self.db.insert(
                'llm_usage',
                {
                    'user_id': user_id,
                    'provider': 'deepseek',
                    'model': self.settings.deepseek_model,
                    'kind': kind,
                    'input_tokens': input_tokens,
                    'output_tokens': output_tokens,
                    'cost_usd': cost,
                },
            )
        except Exception as exc:  # accounting must never fail the job
            log.warning('could not record llm usage: %s', exc)
