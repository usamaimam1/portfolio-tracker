"""Extraction and accounting-identity checks against the real FFC statements.

The page text comes from `statement_fixtures.py`, captured from the parsed
annual report, so these tests fail when the rules stop matching real filings.
"""

from __future__ import annotations

from datetime import date

import pytest

from ptw import extract

from .statement_fixtures import (
    CASH_FLOWS,
    PROFIT_OR_LOSS,
    Q1_PROFIT_OR_LOSS,
    Q1_SFP_ASSETS,
    Q1_SFP_EQUITY,
    SFP_ASSETS,
    SFP_EQUITY,
)

PAGES = [
    {'page_no': 308, 'text': SFP_EQUITY},
    {'page_no': 309, 'text': SFP_ASSETS},
    {'page_no': 310, 'text': PROFIT_OR_LOSS},
    {'page_no': 312, 'text': CASH_FLOWS},
]

Q1_PAGES = [
    {'page_no': 12, 'text': Q1_SFP_EQUITY},
    {'page_no': 13, 'text': Q1_SFP_ASSETS},
    {'page_no': 14, 'text': Q1_PROFIT_OR_LOSS},
]


def facts_by_item() -> dict[str, float]:
    result = extract.extract_statement_facts(PAGES, symbol='FFC', document_id='doc-1')
    return {fact['line_item']: fact['value'] for fact in result.facts}


# --------------------------------------------------------------- page level
def test_classify_page_recognises_each_statement():
    assert extract.classify_page(SFP_EQUITY) == 'BS'
    assert extract.classify_page(PROFIT_OR_LOSS) == 'IS'
    assert extract.classify_page(CASH_FLOWS) == 'CF'
    assert extract.classify_page('Notes to the financial statements\n1. Legal status') is None


def test_statement_segments_attach_the_assets_half_to_the_balance_sheet():
    segments = extract.statement_segments(PAGES)
    assert segments == {308: 'BS', 309: 'BS', 310: 'IS', 312: 'CF'}


def test_detect_unit_reads_rupees_in_thousands():
    segments = extract.statement_segments(PAGES)
    assert extract.detect_unit(PAGES, segments) == 'PKR_000'


def test_parse_period_from_statement_header():
    assert extract.parse_period(PROFIT_OR_LOSS) == date(2025, 12, 31)
    assert extract.parse_period(SFP_EQUITY) == date(2025, 12, 31)
    assert extract.parse_period('Note 1 Legal status') is None


# ---------------------------------------------------------------- line level
def test_parse_row_drops_the_note_reference():
    label, values = extract.parse_row('Turnover – net 27 432,410,443 373,536,920')
    assert label == 'Turnover – net'
    assert values == [432410443.0, 373536920.0]


def test_parse_row_reads_parentheses_as_negative():
    label, values = extract.parse_row('Cost of sales 28 (301,799,729) (246,364,351)')
    assert label == 'Cost of sales'
    assert values == [-301799729.0, -246364351.0]


def test_parse_row_keeps_decimal_values():
    line = 'Earnings per share – basic and diluted (Rupees) 35 51.69 45.49'
    label, values = extract.parse_row(line)
    assert label == 'Earnings per share – basic and diluted (Rupees)'
    assert values == [51.69, 45.49]


def test_parse_row_does_not_mistake_a_decimal_note_reference_for_a_column():
    label, values = extract.parse_row(
        'Cash and cash equivalents at end of the year 26.6 163,308,997 176,715,058'
    )
    assert label == 'Cash and cash equivalents at end of the year'
    assert values == [163308997.0, 176715058.0]


def test_parse_row_has_no_values_on_a_heading_line():
    assert extract.parse_row('CASH FLOWS FROM OPERATING ACTIVITIES') is None


def test_iter_statement_rows_joins_a_wrapped_label():
    labels = [label for label, _ in extract.iter_statement_rows(SFP_EQUITY)]
    assert 'Surplus on remeasurement of investments to fair value - net' in labels


def test_match_line_item_ignores_case_and_leading_dashes():
    assert extract.match_line_item('GROSS PROFIT', 'IS') == 'gross_profit'
    assert extract.match_line_item('– Other income', 'IS') == 'other_income'
    assert extract.match_line_item('Note 4', 'IS') is None


# ------------------------------------------------------------------ extraction
def test_extracts_the_headline_numbers():
    values = facts_by_item()
    assert values['revenue'] == 432410443.0
    assert values['cost_of_sales'] == -301799729.0
    assert values['gross_profit'] == 130610714.0
    assert values['profit_before_tax'] == 120855680.0
    assert values['profit_after_tax'] == 73564267.0
    assert values['eps'] == 51.69
    assert values['total_assets'] == 437485133.0
    assert values['total_equity_and_liabilities'] == 437485133.0
    assert values['share_capital'] == 14231086.0
    assert values['surplus_on_remeasurement'] == 53415.0


def test_facts_carry_period_unit_and_provenance():
    result = extract.extract_statement_facts(PAGES, symbol='FFC', document_id='doc-1')
    by_item = {fact['line_item']: fact for fact in result.facts}

    revenue = by_item['revenue']
    assert revenue['period_end'] == '2025-12-31'
    assert revenue['period_kind'] == 'A'
    assert revenue['fiscal_year'] == 2025
    assert revenue['statement'] == 'IS'
    assert revenue['unit'] == 'PKR_000'
    assert revenue['page_no'] == 310
    assert revenue['label_raw'] == 'Turnover – net'
    assert revenue['extractor_version'] == extract.EXTRACTOR_VERSION

    # Earnings per share is rupees, every other line is thousands of rupees.
    assert by_item['eps']['unit'] == 'PKR'
    assert by_item['total_assets']['statement'] == 'BS'
    assert by_item['total_assets']['page_no'] == 309


def test_cash_flow_rows_are_extracted():
    values = facts_by_item()
    assert values['net_cash_operations'] == 36971083.0
    assert values['net_cash_investing'] == -2428806.0
    assert values['dividends_paid'] == -70255954.0
    assert values['cash_at_end'] == 163308997.0


def test_no_statements_means_no_facts_and_a_warning():
    result = extract.extract_statement_facts(
        [{'page_no': 1, 'text': 'Chairman’s message\nA good year.'}],
        symbol='FFC',
        document_id='doc-1',
    )
    assert result.facts == []
    assert result.warnings


# ----------------------------------------------------------------- validation
def test_every_identity_passes_on_the_real_statements():
    checks = extract.run_checks(facts_by_item())
    assert [check['check_name'] for check in checks] == [
        'gross_profit_identity',
        'operating_profit_identity',
        'final_tax_identity',
        'net_profit_identity',
        'net_markup_identity',
        'bank_balance_identity',
        'balance_sheet_identity',
        'total_equity_identity',
        'equity_composition',
    ]
    statuses = {check['check_name']: check['status'] for check in checks}
    # A trading company has no mark-up income and no net-assets subtotal.
    assert statuses.pop('net_markup_identity') == 'skipped'
    assert statuses.pop('bank_balance_identity') == 'skipped'
    assert set(statuses.values()) == {'pass'}, checks


def test_bank_markup_identity():
    values = {
        'markup_earned': 105_830_947.0,
        'markup_expensed': 44_404_157.0,
        'net_markup_income': 61_426_790.0,
    }
    checks = {check['check_name']: check for check in extract.run_checks(values)}
    assert checks['net_markup_identity']['status'] == 'pass'


def test_bank_balance_identity():
    values = {
        'total_assets': 4_788_399_587.0,
        'total_liabilities': 4_452_816_062.0,
        'net_assets': 335_583_525.0,
    }
    checks = {check['check_name']: check for check in extract.run_checks(values)}
    assert checks['bank_balance_identity']['status'] == 'pass'
    # The trading-company identity has no equity total to compare against.
    assert checks['balance_sheet_identity']['status'] == 'skipped'


def test_bank_labels_map_to_canonical_items():
    cases = {
        'Profit / return earned on Islamic financing and related assets': 'markup_earned',
        'Mark-up / return earned': 'markup_earned',
        'Profit / return on deposits and other dues expensed': 'markup_expensed',
        'Net profit / return': 'net_markup_income',
        'Fee and Commission Income': 'fee_income',
        'Dividend income': 'dividend_income',
        'Operating expenses': 'operating_expenses',
    }
    for label, expected in cases.items():
        assert extract.match_line_item(label, 'IS') == expected, label


def test_bank_balance_sheet_labels():
    cases = {
        'Cash and balances with treasury banks': 'cash_and_bank',
        'Balances with other banks': 'balances_with_banks',
        'Lendings to financial institutions': 'lendings_to_fi',
        'Due from financial institutions': 'due_from_fi',
        'Due to financial institutions': 'due_to_fi',
        'Investments': 'investments',
        'Islamic financing and related assets': 'financing_assets',
        'Bills payable': 'bills_payable',
        'Deposits and other accounts': 'deposits',
        'Borrowings': 'borrowings',
        'Other assets': 'other_assets',
        'Total Assets': 'total_assets',
    }
    for label, expected in cases.items():
        assert extract.match_line_item(label, 'BS') == expected, label


def test_bank_profit_and_loss_heading():
    assert extract.classify_page(
        'CONDENSED INTERIM UNCONSOLIDATED\nSTATEMENT OF PROFIT AND LOSS ACCOUNT (UNAUDITED)\n'
        'FOR THE QUARTER ENDED MARCH 31, 2026'
    ) == 'IS'
    # UBL drops "statement of" entirely.
    assert extract.classify_page(
        'UNCONSOLIDATED CONDENSED INTERIM PROFIT AND LOSS ACCOUNT\n(UN-AUDITED)\n'
        'FOR THE THREE MONTHS ENDED MARCH 31, 2026'
    ) == 'IS'


def test_balance_sheet_identity_catches_a_broken_total():
    values = facts_by_item()
    values['total_assets'] += 1_000_000
    checks = {check['check_name']: check for check in extract.run_checks(values)}

    balance = checks['balance_sheet_identity']
    assert balance['status'] == 'fail'
    # difference is actual (the line item) minus expected (computed), so an
    # inflated assets total shows up as negative.
    assert balance['difference'] == -1_000_000.0


def test_gross_profit_identity_catches_a_missing_cost():
    values = facts_by_item()
    values.pop('cost_of_sales')
    checks = {check['check_name']: check for check in extract.run_checks(values)}

    assert checks['gross_profit_identity']['status'] == 'skipped'
    assert 'cost_of_sales' in checks['gross_profit_identity']['detail']


def test_equity_composition_needs_the_wrapped_surplus_line():
    values = facts_by_item()
    del values['surplus_on_remeasurement']
    checks = {check['check_name']: check for check in extract.run_checks(values)}

    # 53,415 of the balance is unaccounted for, so the check must fail loudly.
    assert checks['equity_composition']['status'] == 'fail'
    assert checks['equity_composition']['difference'] == -53415.0


def test_confidence_follows_the_checks():
    result = extract.extract_statement_facts(PAGES, symbol='FFC', document_id='doc-1')
    values = {fact['line_item']: fact['value'] for fact in result.facts}
    checks = extract.run_checks(values)
    extract.apply_confidence(result.facts, checks)

    by_item = {fact['line_item']: fact for fact in result.facts}
    assert by_item['revenue']['confidence'] == 0.9
    assert by_item['revenue']['verification'] == 'auto'
    # Never part of any check, so it keeps the default confidence.
    assert by_item['dividends_paid']['confidence'] == 0.5


def test_a_failing_check_marks_its_facts_for_review():
    result = extract.extract_statement_facts(PAGES, symbol='FFC', document_id='doc-1')
    values = {fact['line_item']: fact['value'] for fact in result.facts}
    values['revenue'] += 1000
    extract.apply_confidence(result.facts, extract.run_checks(values))

    by_item = {fact['line_item']: fact for fact in result.facts}
    assert by_item['revenue']['verification'] == 'needs_review'
    assert by_item['revenue']['confidence'] == 0.2
    assert by_item['gross_profit']['verification'] == 'needs_review'


# ---------------------------------------------------------- layout variants
def test_headings_that_wrap_or_carry_a_prefix_are_recognised():
    assert extract.classify_page(
        'STATEMENT OF\nFINANCIAL POSITION\nAs at June 30, 2025\nNote June 30, 2025'
    ) == 'BS'
    assert extract.classify_page(
        'Unconsolidated Statement of Profit or\nLoss and Other Comprehensive Income\n'
        'For the year ended June 30, 2025'
    ) == 'IS'
    assert extract.classify_page('CONSOLIDATED STATEMENT OF CASH FLOWS\nFor the year ended') == 'CF'


def test_a_summary_table_is_not_mistaken_for_a_statement():
    assert extract.classify_page(
        'Six Years at a Glance\n2025 2024 2023 2022 2021 2020\n'
        'Statement of Profit or Loss Summary\nRevenue 52,108,997'
    ) is None


def test_commentary_is_not_mistaken_for_a_statement():
    """FFC 2025, page 62: its "(Rs million)" used to set the unit of the report."""
    assert extract.classify_page(
        'Profit or Loss Analysis\nTurnover\nProfit or Loss Waterfall\n'
        '2025 | 432.41 bn 2024 | 373.54 bn\n(Rs million)'
    ) is None
    assert extract.classify_page('profit or loss. The Group\u2019s financial liabilities') is None


def test_singular_cash_flow_heading_is_recognised():
    """MTL 2025, page 112."""
    assert extract.classify_page(
        'Unconsolidated Statement\nof Cash Flow\nFor the year ended June 30, 2025'
    ) == 'CF'


def test_dividends_to_minority_owners_are_not_the_dividend():
    def item(label: str) -> str | None:
        return extract.match_line_item(label, 'CF')

    assert item('Dividends paid to non\u2013controlling interests') is None
    assert item('Dividends paid to owners of the Holding Company') == 'dividends_paid'
    assert item('Dividend paid') == 'dividends_paid'


def test_period_written_as_at_or_as_a_range():
    assert extract.parse_period(
        'UNCONSOLIDATED STATEMENT\nAt December 31, 2024'
    ) == date(2024, 12, 31)
    assert extract.parse_period(
        'For the period from March 21, 2024 to December 31, 2024'
    ) == date(2024, 12, 31)


def test_company_style_profit_or_loss_labels_map_to_canonical_items():
    cases = {
        'SALES - NET': 'revenue',
        'Revenue from contracts with customers': 'revenue',
        'Administrative and general expenses': 'admin_cost',
        'Marketing and distribution expenses': 'distribution_cost',
        'Distribution and marketing expenses': 'distribution_cost',
        'OPERATING PROFIT': 'operating_profit',
        'Financial Charges': 'finance_cost',
        'PROFIT BEFORE INCOME TAXES AND FINAL TAXES': 'profit_before_tax_and_final_tax',
        'Profit before income taxes and levies': 'profit_before_tax_and_final_tax',
        'Taxation - Final taxes': 'final_taxes',
        'Levy – final taxes': 'final_taxes',
        'Taxation - Income tax': 'taxation',
        'Profit after income tax': 'profit_after_tax',
        'Profit after tax for the year': 'profit_after_tax',
    }
    for label, expected in cases.items():
        assert extract.match_line_item(label, 'IS') == expected, label


def test_operating_identity_accepts_expenses_printed_without_parentheses():
    values = {
        'revenue': 13_153_521_857.0,
        'cost_of_sales': -11_135_913_539.0,
        'gross_profit': 2_017_608_318.0,
        'distribution_cost': 191_248_622.0,
        'admin_cost': 222_111_434.0,
        'finance_cost': -329_672_942.0,
        'other_income': 198_270_120.0,
        'other_expenses': -118_335_610.0,
        'profit_before_tax_and_final_tax': 1_354_509_830.0,
    }
    checks = {check['check_name']: check for check in extract.run_checks(values)}
    assert checks['operating_profit_identity']['status'] == 'pass'


# ------------------------------------------------------------------ quarterly
def q1_facts() -> dict[str, float]:
    result = extract.extract_statement_facts(Q1_PAGES, symbol='FFC', document_id='doc-q1')
    return {fact['line_item']: fact['value'] for fact in result.facts}


def test_condensed_interim_headings_are_recognised():
    assert extract.classify_page(Q1_SFP_EQUITY) == 'BS'
    assert extract.classify_page(Q1_PROFIT_OR_LOSS) == 'IS'
    assert extract.detect_unit(Q1_PAGES, extract.statement_segments(Q1_PAGES)) == 'PKR_000'


def test_quarterly_facts_are_tagged_as_a_quarter():
    result = extract.extract_statement_facts(Q1_PAGES, symbol='FFC', document_id='doc-q1')
    revenue = next(fact for fact in result.facts if fact['line_item'] == 'revenue')

    assert revenue['period_kind'] == 'Q'
    assert revenue['quarter'] == 1
    assert revenue['period_end'] == '2026-03-31'
    assert revenue['fiscal_year'] == 2026
    assert revenue['value'] == 95293909.0


def test_quarterly_identities_pass():
    checks = extract.run_checks(q1_facts())
    statuses = {check['check_name']: check['status'] for check in checks}
    assert statuses['gross_profit_identity'] == 'pass'
    assert statuses['net_profit_identity'] == 'pass'
    assert statuses['balance_sheet_identity'] == 'pass'
    assert statuses['equity_composition'] == 'pass'


def test_bare_taxation_label_is_read_as_a_current_liability():
    values = q1_facts()
    assert values['provision_for_taxation_liability'] == 9668355.0


def test_six_month_reports_without_column_headings_are_refused():
    half_year = [
        {
            'page_no': 1,
            'text': (
                'CONDENSED INTERIM STATEMENT OF PROFIT OR LOSS (UN-AUDITED)\n'
                'For the six month period ended June 30, 2026\n'
                'Turnover - net 1,000 900 500 450'
            ),
        }
    ]
    result = extract.extract_statement_facts(half_year, symbol='FFC', document_id='doc-h1')
    assert result.facts == []
    assert any('year-to-date' in warning for warning in result.warnings)


@pytest.mark.parametrize(
    ('header', 'kind'),
    [
        ('For the year ended June 30, 2026', 'A'),
        ('For the three months ended March 31, 2026', 'Q'),
        ('For the three months period ended March 31, 2026', 'Q'),
        ('For the quarter ended March 31, 2026', 'Q'),
        ('For the six months ended December 31, 2025', None),
        ('For the nine months ended March 31, 2026', None),
        ('For the nine months period ended March 31, 2026', None),
        ('For the quarter and nine months ended March 31, 2026', None),
        ('For the half year ended December 31, 2025', None),
        ('For the period ended March 31, 2026', None),
    ],
)
@pytest.mark.parametrize('strip', ['', 'XYZ Limited\n'])
def test_part_year_reports_are_never_stored_as_a_full_year(header, kind, strip):
    interim = '' if kind == 'A' else 'Condensed Interim '
    page = (
        f'{strip}{interim}Statement of Profit or Loss\n{header}\n'
        'Profit after taxation 500,000 400,000'
    )
    result = extract.extract_statement_facts(
        [{'page_no': 1, 'text': page}], symbol='XYZ', document_id='doc-1'
    )
    if kind is None:
        assert result.facts == []
        assert result.unsupported
    else:
        assert {row['period_kind'] for row in result.facts} == {kind}


# MTL 2025, page 108: equity and both liability totals are printed without labels.
UNLABELLED_BS = """Unconsolidated Statement of Financial Position
As at June 30, 2025
Note 2025 2024
EQUITY AND LIABILITIES
Issued, subscribed and paid up capital 5 1,995,160 1,917,983
Reserves 6 6,081,140 9,035,169
8,076,300 10,953,152
LIABILITIES
NON–CURRENT LIABILITIES
Deferred tax liabilities – net 11 1,579,605 2,160,981
1,579,605 2,160,981
CURRENT LIABILITIES
Trade and other payables 12 23,332,686 19,759,295
23,332,686 19,759,295
32,988,591 32,873,428"""

# SEARL 2025, page 96: assets first, everything labelled.
LABELLED_BS = """Statement of Financial Position
21,497,681 20,960,333
Total assets 44,675,620 50,471,882
EQUITY AND LIABILITIES
Total equity 30,239,683 29,094,929
LIABILITIES
Non-current liabilities
161,961 3,894,822
Current liabilities
14,273,976 17,482,131
Total liabilities 14,435,937 21,376,953
Total equity and liabilities 44,675,620 50,471,882"""


def test_equity_is_read_with_or_without_a_label():
    assert extract.proven_equity(UNLABELLED_BS) == 8_076_300
    assert extract.proven_equity(LABELLED_BS) == 30_239_683
    assert extract.proven_equity(SFP_EQUITY) == 135_583_525


def test_equity_that_does_not_add_up_is_not_accepted():
    assert extract.proven_equity(UNLABELLED_BS.replace('8,076,300', '8,076,400')) is None
    assert extract.proven_equity(UNLABELLED_BS.rsplit('\n', 1)[0]) is None


def _equity_facts(balance_sheet_page: int) -> list[dict]:
    pages = [
        {'page_no': 110, 'text': 'Statement of Profit or Loss\nFor the year ended June 30, 2025\n'
                                 'Profit for the year 6,372,928 9,000,000'},
        {'page_no': balance_sheet_page, 'text': UNLABELLED_BS},
    ]
    result = extract.extract_statement_facts(pages, symbol='MTL', document_id='d')
    return [fact for fact in result.facts if fact['line_item'] == 'total_equity']


def test_equity_comes_from_the_statement_next_to_the_profit():
    (fact,) = _equity_facts(108)
    assert (fact['value'], fact['statement'], fact['page_no']) == (8_076_300, 'BS', 108)
    # Eighty pages on is the group's balance sheet, not this company's.
    assert _equity_facts(194) == []
