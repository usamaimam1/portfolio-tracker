"""Claim shaping: what we keep, what we downgrade, what we throw away."""

from __future__ import annotations

from ptw import memos
from ptw.config import Settings
from ptw.llm import LLM

LINES = [
    {'page_no': 1, 'text': '[00:05] FFC ka dividend bahut acha hai\n[00:30] MEBL is cheap'},
    {'page_no': 2, 'text': '[01:33] System is expensive but growing'},
]


def payload(**overrides: object) -> dict[str, object]:
    claim: dict[str, object] = {
        'company_symbol': 'FFC',
        'claim': 'FFC pays a strong dividend.',
        'quote': 'FFC ka dividend bahut acha hai',
        'stance': 'bullish',
        'kind': 'thesis',
        'confidence': 0.8,
    }
    claim.update(overrides)
    return {'claims': [claim]}


def test_claim_keeps_its_quote_and_timestamp():
    [claim] = memos.parse_claims(payload(), lines=LINES, known_symbols=['FFC', 'MEBL'])
    assert claim['company_symbol'] == 'FFC'
    assert claim['start_seconds'] == 5
    assert claim['verification'] == 'auto'
    assert claim['confidence'] == 0.8


def test_quote_from_a_later_page_is_located():
    [claim] = memos.parse_claims(
        payload(quote='System is expensive'), lines=LINES, known_symbols=[]
    )
    assert claim['start_seconds'] == 93


def test_quote_that_is_not_in_the_transcript_is_flagged():
    [claim] = memos.parse_claims(
        payload(quote='FFC will double next year', confidence=0.9),
        lines=LINES,
        known_symbols=['FFC'],
    )
    assert claim['verification'] == 'needs_review'
    assert claim['confidence'] == 0.3
    assert claim['start_seconds'] is None


def test_unknown_symbol_is_dropped_rather_than_invented():
    [claim] = memos.parse_claims(payload(company_symbol='NOPE'), lines=LINES, known_symbols=['FFC'])
    assert claim['company_symbol'] is None


def test_unknown_stance_and_kind_fall_back():
    [claim] = memos.parse_claims(
        payload(stance='very bullish', kind='rumour'), lines=LINES, known_symbols=[]
    )
    assert claim['stance'] == 'neutral'
    assert claim['kind'] == 'other'


def test_confidence_is_clamped():
    [high] = memos.parse_claims(payload(confidence=3), lines=LINES, known_symbols=[])
    [low] = memos.parse_claims(
        payload(confidence=-1, claim='FFC is risky.'), lines=LINES, known_symbols=[]
    )
    assert high['confidence'] == 1.0
    assert low['confidence'] == 0.0


def test_empty_and_overlong_claims_are_dropped():
    claims = memos.parse_claims(
        {'claims': [{'claim': ''}, {'claim': 'x' * 400}, {'claim': 'ok claim'}]},
        lines=LINES,
        known_symbols=[],
    )
    assert [claim['claim'] for claim in claims] == ['ok claim']


def test_malformed_items_are_skipped():
    claims = memos.parse_claims(
        {'claims': ['not an object', None, {'claim': 'inside'}]},
        lines=LINES,
        known_symbols=[],
    )
    assert len(claims) == 1


def test_duplicate_claims_collapse():
    first = memos.parse_claims(payload(), lines=LINES, known_symbols=['FFC'])
    second = memos.parse_claims(
        payload(claim='FFC PAYS a strong dividend'), lines=LINES, known_symbols=['FFC']
    )
    merged = memos.merge_claims(first + second)
    assert len(merged) == 1


def test_locate_quote_rejects_paraphrase():
    seconds, found = memos.locate_quote(LINES, 'FFC has a very good dividend')
    assert (seconds, found) == (None, False)


def test_locate_quote_matches_across_lines():
    seconds, found = memos.locate_quote(LINES, 'dividend bahut acha hai MEBL is cheap')
    assert found is True
    assert seconds == 5


# ----------------------------------------------------------------------- llm
def test_cost_uses_the_configured_price():
    settings = Settings(supabase_url='http://x', service_key='k')
    llm = LLM(settings)
    # 1M input at 0.27 and 1M output at 1.10
    assert llm._cost(1_000_000, 0) == 0.27
    assert llm._cost(0, 1_000_000) == 1.1
    assert llm._cost(10_000, 2_000) == round(10_000 * 0.27 / 1e6 + 2_000 * 1.10 / 1e6, 6)
