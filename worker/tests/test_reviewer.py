"""Deterministic review rules, checked against real shapes from the data."""

from __future__ import annotations

from datetime import date

from ptw import reviewer


# ------------------------------------------------------------------ helpers
def test_digits_only_strips_separators():
    assert reviewer.digits_only('(301,799,729)') == '301799729'


def test_page_unit_reads_thousands_and_millions():
    assert reviewer.page_unit("Rs '000\nShare capital 14,231,086") == 'PKR_000'
    assert reviewer.page_unit('(Rupees ‘000)') == 'PKR_000'
    assert reviewer.page_unit('Rs M\nTurnover 432,410') == 'PKR_M'
    assert reviewer.page_unit('Note 4 Amount in rupees') == 'PKR'


def test_value_on_page():
    page = 'Trade and other payables 194,053,067 186,051,998'
    assert reviewer.value_on_page(194053067.0, page) is True
    assert reviewer.value_on_page(-301799729.0, 'Cost of sales (301,799,729)') is True
    assert reviewer.value_on_page(194053067.0, 'something else entirely') is False


def test_short_values_are_not_tested():
    assert reviewer.value_on_page(51.69, 'EPS 51.69 45.49') is None


def test_only_an_explicit_unit_marker_counts_as_evidence():
    assert reviewer.explicit_page_unit('Rupees in thousand\nRevenue 1,000') == 'PKR_000'
    assert reviewer.explicit_page_unit('Amounts in millions') == 'PKR_M'
    assert reviewer.explicit_page_unit('Trade and other payables 194,053,067') is None


def test_continuation_page_without_a_marker_is_not_a_unit_error():
    findings = reviewer.fact_findings(
        {
            'value': 194053067.0,
            'unit': 'PKR_000',
            'page_no': 309,
            'line_item': 'trade_and_other_payables',
        },
        'Trade and other payables 194,053,067 186,051,998',
        None,
        {'trade_and_other_payables'},
    )
    assert not any(finding['rule'] == 'unit_matches_page' for finding in findings)


def test_covered_items_includes_identity_targets():
    covered = reviewer.covered_items()
    assert {'gross_profit', 'profit_after_tax', 'total_assets'} <= covered
    assert 'dividends_paid' not in covered


# ------------------------------------------------------------------ conflicts
def fact(row_id: str, value: float, document: str, line: str = 'revenue') -> dict:
    return {
        'id': row_id,
        'company_symbol': 'FFC',
        'period_end': '2025-12-31',
        'period_kind': 'A',
        'statement': 'IS',
        'line_item': line,
        'value': value,
        'source_document_id': document,
    }


def test_conflicting_documents_are_found():
    rows = [fact('a', 432410443.0, 'doc-1'), fact('b', 430000000.0, 'doc-2')]
    conflicts = reviewer.find_conflicts(rows)
    assert set(conflicts) == {'a', 'b'}
    assert conflicts['a']['documents'] == 2


def test_same_document_is_not_a_conflict():
    assert reviewer.find_conflicts([fact('a', 1.0, 'doc-1'), fact('b', 2.0, 'doc-1')]) == {}


def test_rounding_is_tolerated():
    rows = [fact('a', 1000.0, 'doc-1'), fact('b', 1002.0, 'doc-2')]
    assert reviewer.find_conflicts(rows) == {}


# --------------------------------------------------------------------- claims
def claim(row_id: str, text: str, symbol: str | None = 'FFC') -> dict:
    return {'id': row_id, 'company_symbol': symbol, 'claim': text}


def test_duplicate_claims_are_linked_to_the_earlier_one():
    claims = [
        claim('c1', 'FFC pays a strong dividend every year'),
        claim('c2', 'FFC pays a strong dividend every year indeed'),
        claim('c3', 'MEBL is cheap right now', 'MEBL'),
    ]
    duplicates = reviewer.find_duplicate_claims(claims)
    assert duplicates == {'c2': 'c1'}


def test_unrelated_claims_are_not_duplicates():
    claims = [
        claim('c1', 'FFC pays a strong dividend'),
        claim('c2', 'Gas curtailment hurts volumes'),
    ]
    assert reviewer.find_duplicate_claims(claims) == {}


def test_ticker_mentioned_by_symbol_or_company_name():
    assert reviewer.ticker_mentioned('FFC', None, 'aa FFC ka dividend') is True
    assert (
        reviewer.ticker_mentioned('HINOON', 'Highnoon Laboratories Limited', 'highnoon best pharma')
        is True
    )
    assert (
        reviewer.ticker_mentioned('FFC', 'Fauji Fertilizer Company Limited', 'sirf market ki baat')
        is False
    )


# ------------------------------------------------------------------ dividends
TODAY = date(2026, 12, 12)


def dividend(**overrides: object) -> dict:
    row = {
        'id': 'div-1',
        'symbol': 'FFC',
        'amount': 1000.0,
        'gross_amount': 1200.0,
        'payment_date': '2026-11-17',
        'event_id': 'evt-1',
    }
    row.update(overrides)
    return row


def test_clean_dividend_has_no_suspect_findings():
    findings = reviewer.dividend_findings(dividend(), {'FFC'}, TODAY)
    assert reviewer.verdict_for(findings) == 'ok'


def test_gross_below_net_is_suspect():
    findings = reviewer.dividend_findings(dividend(gross_amount=900.0), {'FFC'}, TODAY)
    assert any(f['rule'] == 'gross_above_net' for f in findings)
    assert reviewer.verdict_for(findings) == 'suspect'


def test_future_payment_date_is_suspect():
    findings = reviewer.dividend_findings(dividend(payment_date='2027-01-01'), {'FFC'}, TODAY)
    assert any(f['rule'] == 'payment_not_future' for f in findings)


def test_unknown_symbol_is_suspect():
    findings = reviewer.dividend_findings(dividend(symbol='NOPE'), {'FFC'}, TODAY)
    assert any(f['rule'] == 'symbol_known' for f in findings)


def test_missing_event_id_is_information_not_a_suspect():
    findings = reviewer.dividend_findings(dividend(event_id=None), {'FFC'}, TODAY)
    assert reviewer.verdict_for(findings) == 'ok'
    assert any(f['level'] == 'info' for f in findings)


# ------------------------------------------------------------------ fact rules
def test_fact_findings_flag_a_value_missing_from_its_page():
    findings = reviewer.fact_findings(
        {
            'value': 194053067.0,
            'unit': 'PKR_000',
            'page_no': 308,
            'line_item': 'trade_and_other_payables',
        },
        'Share capital 14,231,086',
        None,
        {'trade_and_other_payables'},
    )
    assert reviewer.verdict_for(findings) == 'suspect'
    assert any(f['rule'] == 'value_on_page' for f in findings)


def test_fact_findings_flag_a_unit_mismatch():
    findings = reviewer.fact_findings(
        {
            'value': 194053067.0,
            'unit': 'PKR_000',
            'page_no': 308,
            'line_item': 'trade_and_other_payables',
        },
        'Trade and other payables 194,053,067 (Rs M)',
        None,
        {'trade_and_other_payables'},
    )
    assert any(f['rule'] == 'unit_matches_page' for f in findings)


def test_fact_outside_any_identity_is_only_information():
    findings = reviewer.fact_findings(
        {
            'value': 194053067.0,
            'unit': 'PKR_000',
            'page_no': 308,
            'line_item': 'dividends_paid',
        },
        'Dividends paid 194,053,067 (Rs ‘000)',
        None,
        {'gross_profit'},
    )
    assert reviewer.verdict_for(findings) == 'ok'
    assert any(f['rule'] == 'covered_by_identity' for f in findings)
