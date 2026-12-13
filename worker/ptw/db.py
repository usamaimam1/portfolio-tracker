"""Thin Supabase client for the worker.

PostgREST and the Storage API are enough for what the worker does (claim a job,
read a row, upload an object), so this avoids pulling in a Postgres driver and
works the same against the local stack and the hosted project.
"""

from __future__ import annotations

import threading
from collections.abc import Iterable
from typing import Any

import requests

from .config import Settings


class DbError(Exception):
    pass


class Db:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self._local = threading.local()

    # ------------------------------------------------------------------ http
    def _session(self) -> requests.Session:
        session = getattr(self._local, 'session', None)
        if session is None:
            session = requests.Session()
            self._local.session = session
        return session

    def _headers(
        self, prefer: str | None = None, extra: dict[str, str] | None = None
    ) -> dict[str, str]:
        headers = {
            'apikey': self.settings.service_key,
            'Authorization': f'Bearer {self.settings.service_key}',
        }
        if prefer:
            headers['Prefer'] = prefer
        if extra:
            headers.update(extra)
        return headers

    def _check(self, response: requests.Response, what: str) -> None:
        if response.status_code >= 300:
            raise DbError(f'{what} failed ({response.status_code}): {response.text[:300]}')

    # ------------------------------------------------------------------- rpc
    def rpc(self, function: str, params: dict[str, Any]) -> Any:
        response = self._session().post(
            f'{self.settings.rest_url}/rpc/{function}',
            json=params,
            headers=self._headers('return=representation', {'Content-Type': 'application/json'}),
            timeout=60,
        )
        self._check(response, f'rpc {function}')
        if not response.content:
            return None
        return response.json()

    # ---------------------------------------------------------------- tables
    def select(
        self,
        table: str,
        columns: str = '*',
        *,
        order: str | None = None,
        limit: int | None = None,
        offset: int | None = None,
        **filters: str,
    ) -> list[dict[str, Any]]:
        params: dict[str, Any] = {'select': columns, **filters}
        if order:
            params['order'] = order
        if limit:
            params['limit'] = str(limit)
        if offset:
            params['offset'] = str(offset)
        response = self._session().get(
            f'{self.settings.rest_url}/{table}',
            params=params,
            headers=self._headers(),
            timeout=60,
        )
        self._check(response, f'select {table}')
        return response.json() or []

    def select_all(
        self,
        table: str,
        columns: str = '*',
        *,
        order: str = 'id',
        page: int = 1000,
        **filters: str,
    ) -> list[dict[str, Any]]:
        """Every matching row, paged past PostgREST's 1000-row cap.

        PostgREST silently truncates a bare select, which made `ptw status` count
        979 of 2,032 documents and `review --all` skip the newest facts.
        """
        rows: list[dict[str, Any]] = []
        offset = 0
        while True:
            chunk = self.select(
                table, columns, order=order, limit=page, offset=offset, **filters
            )
            rows.extend(chunk)
            if len(chunk) < page:
                return rows
            offset += page

    def insert(
        self,
        table: str,
        rows: list[dict[str, Any]] | dict[str, Any],
        *,
        on_conflict: str | None = None,
        ignore_duplicates: bool = False,
        merge_duplicates: bool = False,
    ) -> list[dict[str, Any]]:
        params = {}
        if on_conflict:
            params['on_conflict'] = on_conflict
        prefer = ['return=representation']
        if ignore_duplicates:
            prefer.append('resolution=ignore-duplicates')
        elif merge_duplicates:
            prefer.append('resolution=merge-duplicates')
        response = self._session().post(
            f'{self.settings.rest_url}/{table}',
            params=params or None,
            json=rows,
            headers=self._headers(','.join(prefer), {'Content-Type': 'application/json'}),
            timeout=60,
        )
        self._check(response, f'insert {table}')
        return response.json() or []

    def update(
        self, table: str, filters: dict[str, str], values: dict[str, Any]
    ) -> list[dict[str, Any]]:
        response = self._session().patch(
            f'{self.settings.rest_url}/{table}',
            params=filters,
            json=values,
            headers=self._headers('return=representation', {'Content-Type': 'application/json'}),
            timeout=60,
        )
        self._check(response, f'update {table}')
        return response.json() or []

    def delete(self, table: str, filters: dict[str, str]) -> None:
        response = self._session().delete(
            f'{self.settings.rest_url}/{table}',
            params=filters,
            headers=self._headers(),
            timeout=60,
        )
        self._check(response, f'delete {table}')

    # --------------------------------------------------------------- storage
    def upload_object(self, path: str, body: bytes, content_type: str) -> None:
        response = self._session().post(
            f'{self.settings.storage_url}/object/{self.settings.bucket}/{path}',
            data=body,
            headers=self._headers(None, {'Content-Type': content_type, 'x-upsert': 'true'}),
            timeout=300,
        )
        self._check(response, f'upload {path}')

    def download_object(self, path: str) -> bytes:
        response = self._session().get(
            f'{self.settings.storage_url}/object/{self.settings.bucket}/{path}',
            headers=self._headers(),
            timeout=300,
        )
        self._check(response, f'download {path}')
        return response.content


def in_filter(values: Iterable[str]) -> str:
    """PostgREST `in.(a,b,c)` filter value."""
    return 'in.(' + ','.join(values) + ')'


def chunks(items: list[Any], size: int) -> Iterable[list[Any]]:
    for start in range(0, len(items), size):
        yield items[start : start + size]
