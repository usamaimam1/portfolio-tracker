"""YouTube channel listing and transcript fetching.

The public watch page hands the browser caption URLs that now return empty
bodies, so the working path is the Android InnerTube player: it returns caption
tracks whose `baseUrl` still serves `timedtext` XML when fetched with an Android
user agent. That is also why the transcript is usually the auto-generated Hindi
track — the channel speaks Urdu — and why claims are asked to quote verbatim,
in whatever language the transcript uses.

Channel listing prefers the Data API when a key is configured (paged, 50 at a
time) and falls back to the RSS feed (the latest 15 videos, no key needed).
"""

from __future__ import annotations

import base64
import logging
import re
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any

import requests

log = logging.getLogger(__name__)

DEFAULT_HANDLE = '@AbdulRehmanNajamOfficial'
DEFAULT_CHANNEL_ID = 'UCU_s2lRotb65VMvAtFVnDuw'

# Public Android client key shipped inside the YouTube app, not a user secret.
INNERTUBE_ANDROID_KEY = 'AIzaSyA8eiZmM1FaDVz_Nhxl2mFm2E7wHTk3D0I'
ANDROID_UA = 'com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip'

WEB_HEADERS = {
    'User-Agent': (
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
        '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
    ),
    'Accept-Language': 'en-US,en;q=0.9',
}

ANDROID_HEADERS = {
    'User-Agent': ANDROID_UA,
    'Accept': '*/*',
    'Accept-Language': 'en-US,en;q=0.9',
    'Referer': 'https://www.youtube.com/',
}


class YoutubeError(Exception):
    def __init__(self, message: str, retryable: bool = True) -> None:
        super().__init__(message)
        self.retryable = retryable


@dataclass
class Video:
    video_id: str
    title: str
    published_at: str | None
    description: str = ''
    channel_id: str | None = None

    @property
    def url(self) -> str:
        return f'https://www.youtube.com/watch?v={self.video_id}'


@dataclass
class TranscriptLine:
    start_seconds: int
    text: str


# ------------------------------------------------------------------ channel
def resolve_channel_id(session: requests.Session, handle: str) -> str:
    handle = handle if handle.startswith('@') else f'@{handle}'
    response = session.get(f'https://www.youtube.com/{handle}', headers=WEB_HEADERS, timeout=30)
    if response.status_code != 200:
        raise YoutubeError(f'Could not open channel {handle} ({response.status_code})')
    html = response.text
    canonical = re.search(
        r'<link rel="canonical" href="https://www\.youtube\.com/channel/([\w-]+)"', html
    )
    if canonical:
        return canonical.group(1)
    fallback = re.search(r'"channelId":"([\w-]+)"', html)
    if fallback:
        return fallback.group(1)
    raise YoutubeError(f'Could not resolve channel id for {handle}', retryable=False)


def parse_rss(xml_text: str) -> list[Video]:
    videos: list[Video] = []
    for block in re.findall(r'<entry>([\s\S]*?)</entry>', xml_text or ''):
        video_id = _first(block, r'<yt:videoId>([^<]+)</yt:videoId>')
        if not video_id:
            continue
        videos.append(
            Video(
                video_id=video_id,
                title=_clean(_first(block, r'<title>([^<]*)</title>') or ''),
                published_at=_first(block, r'<published>([^<]+)</published>'),
                description=_clean(
                    _first(block, r'<media:description>([\s\S]*?)</media:description>') or ''
                ),
            )
        )
    return videos


def parse_search_page(payload: dict[str, Any]) -> list[Video]:
    videos: list[Video] = []
    for item in payload.get('items', []):
        snippet = item.get('snippet') or {}
        video_id = (item.get('id') or {}).get('videoId')
        if not video_id:
            continue
        videos.append(
            Video(
                video_id=video_id,
                title=_clean(snippet.get('title') or ''),
                published_at=snippet.get('publishedAt'),
                description=_clean(snippet.get('description') or ''),
            )
        )
    return videos


def list_channel_videos(
    session: requests.Session,
    channel_id: str,
    *,
    api_key: str | None = None,
    limit: int = 15,
) -> list[Video]:
    if api_key:
        response = session.get(
            'https://www.googleapis.com/youtube/v3/search',
            params={
                'key': api_key,
                'channelId': channel_id,
                'part': 'snippet',
                'order': 'date',
                'type': 'video',
                'maxResults': str(min(max(limit, 1), 50)),
            },
            timeout=30,
        )
        if response.status_code == 200:
            videos = parse_search_page(response.json())
            if videos:
                return videos[:limit]
        else:
            log.warning('YouTube Data API failed (%s), falling back to RSS', response.status_code)

    response = session.get(
        f'https://www.youtube.com/feeds/videos.xml?channel_id={channel_id}',
        headers=WEB_HEADERS,
        timeout=30,
    )
    if response.status_code != 200:
        raise YoutubeError(f'YouTube RSS failed ({response.status_code})')
    return parse_rss(response.text)[:limit]


# ----------------------------------------------------------------- captions
def caption_tracks(session: requests.Session, video_id: str) -> list[dict[str, Any]]:
    response = session.post(
        f'https://www.youtube.com/youtubei/v1/player?key={INNERTUBE_ANDROID_KEY}&prettyPrint=false',
        headers={
            'User-Agent': ANDROID_UA,
            'Content-Type': 'application/json',
            'X-Youtube-Client-Name': '3',
            'X-Youtube-Client-Version': '20.10.38',
        },
        json={
            'context': {
                'client': {
                    'clientName': 'ANDROID',
                    'clientVersion': '20.10.38',
                    'hl': 'en',
                    'gl': 'US',
                }
            },
            'videoId': video_id,
            'contentCheckOk': True,
            'racyCheckOk': True,
        },
        timeout=40,
    )
    if response.status_code != 200:
        raise YoutubeError(f'InnerTube player failed for {video_id} ({response.status_code})')
    payload = response.json()
    status = (payload.get('playabilityStatus') or {}).get('status')
    if status and status != 'OK':
        raise YoutubeError(
            f'Video {video_id} is not playable ({status})',
            retryable=status not in ('ERROR', 'UNPLAYABLE'),
        )
    tracks = (
        (payload.get('captions') or {})
        .get('playerCaptionsTracklistRenderer', {})
        .get('captionTracks')
        or []
    )
    return tracks


def pick_track(tracks: list[dict[str, Any]]) -> dict[str, Any] | None:
    if not tracks:
        return None
    for track in tracks:  # prefer a human English track, then any English, then Urdu, then first
        if (track.get('languageCode') or '').startswith('en') and track.get('kind') != 'asr':
            return track
    for track in tracks:
        if (track.get('languageCode') or '').startswith('en'):
            return track
    for track in tracks:
        if (track.get('languageCode') or '') in ('ur', 'hi'):
            return track
    return tracks[0]


def fetch_caption_xml(session: requests.Session, base_url: str) -> str:
    clean = base_url.replace('\\u0026', '&')
    urls = [clean]
    for fmt in ('srv3', 'json3', 'vtt'):
        if f'fmt={fmt}' not in clean:
            urls.append(f'{clean}&fmt={fmt}')
    for url in urls:
        response = session.get(url, headers=ANDROID_HEADERS, timeout=60)
        if response.status_code == 429:
            raise YoutubeError('YouTube is rate limiting transcripts (429)')
        if response.status_code != 200 or not response.text.strip():
            continue
        return response.text
    return ''


def parse_timedtext(xml_text: str) -> list[TranscriptLine]:
    """Parse timedtext format=3 (`<p t>` + `<s>`), legacy `<text>`, or WebVTT."""
    text = (xml_text or '').strip()
    if not text:
        return []

    if text.startswith('{'):
        return _parse_json3(text)

    if text.startswith('WEBVTT'):
        return _parse_vtt(text)

    try:
        root = ET.fromstring(text)
    except ET.ParseError:
        return []

    lines: list[TranscriptLine] = []
    for paragraph in root.iter('p'):
        start = int(paragraph.get('t') or 0) // 1000
        segments = [''.join(seg.itertext()) for seg in paragraph.iter('s')]
        content = ' '.join(segments) if segments else ''.join(paragraph.itertext())
        content = _clean(content)
        if content:
            lines.append(TranscriptLine(start_seconds=start, text=content))

    if lines:
        return lines

    for node in root.iter('text'):
        start_ms = int(float(node.get('start') or 0) * 1000) if node.get('start') else 0
        content = _clean(''.join(node.itertext()))
        if content:
            lines.append(TranscriptLine(start_seconds=start_ms // 1000, text=content))
    return lines


def _parse_json3(raw: str) -> list[TranscriptLine]:
    import json

    try:
        payload = json.loads(raw)
    except ValueError:
        return []
    lines: list[TranscriptLine] = []
    for event in payload.get('events', []):
        segments = [seg.get('utf8', '') for seg in event.get('segs', [])]
        content = _clean(''.join(segments))
        if content:
            lines.append(
                TranscriptLine(start_seconds=int((event.get('tStartMs') or 0) / 1000), text=content)
            )
    return lines


def _parse_vtt(raw: str) -> list[TranscriptLine]:
    lines: list[TranscriptLine] = []
    current_start = 0
    for block in re.split(r'\n\s*\n', raw):
        rows = [row.strip() for row in block.splitlines() if row.strip()]
        if not rows or rows[0].startswith('WEBVTT'):
            continue
        time_row = next((row for row in rows if '-->' in row), None)
        if time_row:
            current_start = _vtt_seconds(time_row.split('-->')[0].strip())
        content = _clean(' '.join(row for row in rows if '-->' not in row and not row.isdigit()))
        if content:
            lines.append(TranscriptLine(start_seconds=current_start, text=content))
    return lines


def _vtt_seconds(stamp: str) -> int:
    parts = stamp.replace(',', '.').split(':')
    try:
        seconds = float(parts[-1])
        minutes = int(parts[-2]) if len(parts) > 1 else 0
        hours = int(parts[-3]) if len(parts) > 2 else 0
    except (ValueError, IndexError):
        return 0
    return int(hours * 3600 + minutes * 60 + seconds)


def _first(block: str, pattern: str) -> str | None:
    match = re.search(pattern, block)
    return match.group(1) if match else None


def _clean(text: str) -> str:
    text = re.sub(r'<[^>]+>', ' ', text or '')
    text = (
        text.replace('&amp;', '&')
        .replace('&lt;', '<')
        .replace('&gt;', '>')
        .replace('&quot;', '"')
        .replace('&#39;', "'")
        .replace('&nbsp;', ' ')
    )
    return re.sub(r'\s+', ' ', text).strip()


def parse_transcript(xml_text: str) -> list[TranscriptLine]:
    lines = parse_timedtext(xml_text)
    # Auto-captions repeat overlapping fragments; drop exact neighbours.
    deduped: list[TranscriptLine] = []
    for line in lines:
        if deduped and deduped[-1].text == line.text:
            continue
        deduped.append(line)
    return deduped


def fetch_transcript(session: requests.Session, video_id: str) -> list[TranscriptLine]:
    tracks = caption_tracks(session, video_id)
    track = pick_track(tracks)
    if not track or not track.get('baseUrl'):
        raise YoutubeError(f'No captions available for {video_id}', retryable=False)

    xml_text = fetch_caption_xml(session, track['baseUrl'])
    lines = parse_transcript(xml_text)
    if not lines:
        raise YoutubeError(f'Empty transcript for {video_id}')
    return lines


# ------------------------------------------------------------------ shaping
def format_timestamp(seconds: int) -> str:
    seconds = max(0, int(seconds))
    return f'{seconds // 60:02d}:{seconds % 60:02d}'


def render_lines(lines: list[TranscriptLine]) -> str:
    """One timestamped line per caption paragraph, so quotes can be located."""
    return '\n'.join(f'[{format_timestamp(line.start_seconds)}] {line.text}' for line in lines)


def chunk_transcript(text: str, max_chars: int = 3500) -> list[str]:
    """Split on line boundaries so a [mm:ss] marker never separates from its text."""
    chunks: list[str] = []
    current: list[str] = []
    size = 0
    for line in (text or '').splitlines():
        if size + len(line) + 1 > max_chars and current:
            chunks.append('\n'.join(current))
            current, size = [], 0
        current.append(line)
        size += len(line) + 1
    if current:
        chunks.append('\n'.join(current))
    return chunks


def video_id_from_url(url: str) -> str | None:
    match = re.search(r'(?:v=|youtu\.be/|/embed/|/shorts/)([\w-]{11})', url or '')
    return match.group(1) if match else None


def normalize_title(title: str) -> str:
    return re.sub(r'\s+', ' ', title or '').strip()


def published_iso(value: str | None) -> str | None:
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(value.replace('Z', '+00:00'))
    except ValueError:
        return None
    return parsed.astimezone(timezone.utc).isoformat()


def stable_external_id(video_id: str) -> str:
    return f'yt-{video_id}'


def decode_base64(value: str) -> str:
    return base64.b64decode(value).decode('utf-8', 'replace')
