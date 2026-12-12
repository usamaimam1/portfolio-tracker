"""The thesis guardrail: prose may not introduce a number the model never saw."""

from __future__ import annotations

from ptw.thesis import (
    allowed_numbers,
    build_thesis_input,
    find_unknown_numbers,
    render_markdown,
)

INPUT = build_thesis_input(
    symbol='FFC',
    company_name='Fauji Fertilizer Company Limited',
    as_of='2025-12-31',
    facts=[
        {'line_item': 'revenue', 'value': 432410443.0, 'unit': 'PKR_000',
         'period_end': '2025-12-31'},
        {'line_item': 'profit_after_tax', 'value': 73564267.0, 'unit': 'PKR_000',
         'period_end': '2025-12-31'},
    ],
    checks=[{'check_name': 'gross_profit_identity', 'status': 'pass', 'actual': 130610714.0}],
    valuations=[{'method': 'composite', 'fair_low': 114.3, 'fair_base': 302.9, 'fair_high': 471.3}],
    claims=[{'company_symbol': 'FFC', 'claim': 'FFC pays well', 'stance': 'bullish',
             'start_seconds': 254}],
    price=576.35,
)


def test_allowed_numbers_cover_facts_checks_and_valuations():
    allowed = allowed_numbers(INPUT)
    assert '432,410,443' in allowed
    assert '73,564,267' in allowed
    assert '130,610,714' in allowed
    assert '302.90' in allowed or '302.9' in allowed
    assert '576.35' in allowed


def test_prose_using_only_input_numbers_passes():
    text = (
        'Revenue was 432,410,443 while profit reached 73,564,267. '
        'Base case 302.90 against 576.35.'
    )
    assert find_unknown_numbers(text, allowed_numbers(INPUT)) == []


def test_invented_number_is_flagged():
    text = 'Revenue was 432,410,443, but margin expanded to 18.4% and the stock should reach 900.'
    unknown = find_unknown_numbers(text, allowed_numbers(INPUT))
    assert '18.4' in unknown
    assert '900' in unknown


def test_years_and_small_counts_are_not_flagged():
    text = 'In 2025 the company reported 3 risks and 2 catalysts.'
    assert find_unknown_numbers(text, allowed_numbers(INPUT)) == []


def test_render_markdown_builds_sections_and_lists():
    markdown = render_markdown(
        {
            'summary': 'FFC is cheap on earnings.',
            'sections': [{'title': 'Financials', 'body': 'Revenue grew.'}],
            'risks': ['Gas curtailment'],
            'catalysts': ['Dividend hike'],
        }
    )
    assert markdown.startswith('FFC is cheap on earnings.')
    assert '## Financials' in markdown
    assert '- Gas curtailment' in markdown
    assert '- Dividend hike' in markdown


def test_render_markdown_skips_empty_sections():
    markdown = render_markdown(
        {'summary': 'Only a summary.', 'sections': [{'title': 'X', 'body': ''}]}
    )
    assert markdown == 'Only a summary.'


def test_claim_timestamps_are_allowed_numbers():
    assert '254' in allowed_numbers(INPUT)
