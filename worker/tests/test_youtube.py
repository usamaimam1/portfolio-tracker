"""YouTube listing and transcript parsing, without touching the network."""

from __future__ import annotations

from ptw import youtube

RSS = """<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015">
  <entry>
    <yt:videoId>_SQqrUZnxSc</yt:videoId>
    <title>FFC dividend analysis</title>
    <published>2026-01-02T10:00:00+00:00</published>
    <media:description>What FFC pays out</media:description>
  </entry>
  <entry>
    <yt:videoId>h_PCMfuxNpc</yt:videoId>
    <title>MEBL or UBL?</title>
    <published>2025-12-20T09:00:00+00:00</published>
    <media:description></media:description>
  </entry>
</feed>"""

TIMEDTEXT = """<?xml version="1.0" encoding="utf-8" ?><timedtext format="3">
<head><ws id="0"/></head>
<body>
<w t="0" id="1" wp="1" ws="1"/>
<p t="3380" d="4520" w="1"><s>क्या</s><s t="200"> सोच</s><s t="480"> रहे</s><s t="640"> हो?</s></p>
<p t="5050" d="2850" w="1" a="1"></p>
<p t="93000" d="2000"><s>FFC</s><s t="300"> का</s><s t="500"> منافع</s></p>
</body></timedtext>"""

LEGACY_TIMEDTEXT = """<?xml version="1.0" encoding="utf-8" ?><transcript>
<text start="3.38" dur="4.52">FFC pays a &amp;amp; good dividend</text>
<text start="30.0" dur="2.0">MEBL is cheap</text>
</transcript>"""

VTT = """WEBVTT

00:00:03.380 --> 00:00:07.900
क्या सोच रहे हो?

00:01:33.000 --> 00:01:35.000
FFC का मुनाफ़ा
"""

JSON3 = """{"events":[
  {"tStartMs":3380,"segs":[{"utf8":"FFC "},{"utf8":"is "},{"utf8":"cheap"}]},
  {"tStartMs":93000,"segs":[{"utf8":"line two"}]}
]}"""


# ---------------------------------------------------------------- channel
def test_parse_rss_reads_video_metadata():
    videos = youtube.parse_rss(RSS)
    assert [video.video_id for video in videos] == ['_SQqrUZnxSc', 'h_PCMfuxNpc']
    assert videos[0].title == 'FFC dividend analysis'
    assert videos[0].url == 'https://www.youtube.com/watch?v=_SQqrUZnxSc'
    assert videos[1].published_at == '2025-12-20T09:00:00+00:00'


def test_video_id_from_url_handles_common_shapes():
    assert youtube.video_id_from_url('https://www.youtube.com/watch?v=_SQqrUZnxSc') == '_SQqrUZnxSc'
    assert youtube.video_id_from_url('https://youtu.be/h_PCMfuxNpc') == 'h_PCMfuxNpc'
    assert youtube.video_id_from_url('https://example.com/nothing') is None


# -------------------------------------------------------------- transcripts
def test_parse_timedtext_format_3_keeps_timestamps():
    lines = youtube.parse_timedtext(TIMEDTEXT)
    assert [(line.start_seconds, line.text) for line in lines] == [
        (3, 'क्या सोच रहे हो?'),
        (93, 'FFC का منافع'),
    ]


def test_parse_timedtext_legacy_text_nodes():
    lines = youtube.parse_timedtext(LEGACY_TIMEDTEXT)
    assert lines[0].start_seconds == 3
    assert 'FFC pays a & good dividend' in lines[0].text


def test_parse_timedtext_webvtt():
    lines = youtube.parse_timedtext(VTT)
    assert [line.start_seconds for line in lines] == [3, 93]
    assert lines[1].text == 'FFC का मुनाफ़ा'


def test_parse_timedtext_json3():
    lines = youtube.parse_timedtext(JSON3)
    assert [(line.start_seconds, line.text) for line in lines] == [
        (3, 'FFC is cheap'),
        (93, 'line two'),
    ]


def test_parse_timedtext_on_garbage_returns_nothing():
    assert youtube.parse_timedtext('not xml at all') == []
    assert youtube.parse_timedtext('') == []


def test_pick_track_prefers_human_english_then_first():
    tracks = [
        {'languageCode': 'hi', 'kind': 'asr', 'baseUrl': 'a'},
        {'languageCode': 'en', 'kind': 'asr', 'baseUrl': 'b'},
        {'languageCode': 'en', 'kind': '', 'baseUrl': 'c'},
    ]
    assert youtube.pick_track(tracks)['baseUrl'] == 'c'
    assert youtube.pick_track([{'languageCode': 'hi', 'baseUrl': 'a'}])['baseUrl'] == 'a'
    assert youtube.pick_track([]) is None


# ------------------------------------------------------------------ shaping
def test_render_lines_prefixes_a_timestamp():
    lines = [youtube.TranscriptLine(3, 'hello'), youtube.TranscriptLine(93, 'world')]
    assert youtube.render_lines(lines) == '[00:03] hello\n[01:33] world'


def test_chunk_transcript_keeps_markers_with_their_text():
    text = '\n'.join(
        f'[{index // 60:02d}:{index % 60:02d}] line {index} ' + 'x' * 80 for index in range(12)
    )
    chunks = youtube.chunk_transcript(text, max_chars=250)

    assert len(chunks) > 1
    assert all(len(chunk) <= 250 for chunk in chunks)
    assert all(line.startswith('[') for chunk in chunks for line in chunk.splitlines())
    assert '\n'.join(chunks) == text


def test_format_timestamp_is_zero_padded_minutes():
    assert youtube.format_timestamp(3) == '00:03'
    assert youtube.format_timestamp(3661) == '61:01'
