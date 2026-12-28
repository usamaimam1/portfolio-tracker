"""Six- and nine-month reports: the latest quarter is read, or the report is refused.

The snippets are cut from real filings, broken digits included.
"""

import pytest

from ptw import extract


def read(text: str, *, symbol: str = 'XYZ') -> extract.ExtractResult:
    pages = [{'page_no': 7, 'text': text}]
    return extract.extract_statement_facts(pages, symbol=symbol, document_id='doc-1')


def values_of(result: extract.ExtractResult) -> dict[str, float]:
    return {fact['line_item']: fact['value'] for fact in result.facts}


QUARTER_FIRST = """ATLAS HONDA LIMITED
CONDENSED INTERIM STATEMENT OF PROFIT OR
LOSS AND OTHER COMPREHENSIVE INCOME -
UNAUDITED FOR THE HALF YEAR ENDED
SEPTEMBER 30, 2025
Quarter ended Half year ended
September 30, September 30, September 30, September 30,
2025 2024 2025 2024
Note ---------------- (Rupees in '000) ----------------
Sales - net 63,056,321 45,523,571 125,337,612 92,944,385
Cost of sales 11 (55,015,944) (41,869,630) (109,474,751) (84,684,334)
Gross profit 8,040,377 3,653,941 15,862,861 8,260,051
Minimum tax differential - ( 2,504) (6,763) ( 12,779)
Profit for the period 4,810,466 3,143,463 9,617,732 6,620,835"""

YEAR_TO_DATE_FIRST = """NETSOL TECHNOLOGIES LIMITED
CONDENSED INTERIM UN-CONSOLIDATED STATEMENT OF PROFIT OR LOSS (UN-AUDITED)
FOR THE NINE MONTHS ENDED MARCH 31, 2026
Nine Months Ended Three Months Ended
March 31, March 31, March 31, March 31,
2026 2025 2026 2025
Note Rupees in '000 Rupees in '000
Revenue from contracts with customers - net 14 7 ,882,478 6 ,441,084 3 ,247,132 2 ,287,062
Cost of revenue (4,269,763) (3,995,822) (1,314,204) (1,428,632)
Gross Profit 3 ,612,715 2 ,445,262 1 ,932,928 858,430
Net Profit for the Period 1 ,394,292 346,952 1 ,126,867 177,445"""

INTERLEAVED = """2026 DGKC 3rd QUARTER
Unconsolidated Condensed Interim Statement of Profit or Loss
For the Quarter and Nine-Month Period Ended March 31, 2026 (Un-audited)
2026 2025
July to January to July to January to
March March March March
(Rupees in thousand) (Rupees in thousand)
Revenue 60,586,603 19,996,880 55,116,500 18,125,324
Cost of sales (44,363,052) (14,692,645) (41,949,480) (13,403,767)
Gross profit 16,223,551 5,304,235 13,167,020 4,721,557
Profit for the period 8,355,310 2,500,968 5,518,961 1,995,716
Earnings per share
(basic and diluted - in Rupees) 19.07 5.71 12.60 4.56"""


@pytest.mark.parametrize(
    ('text', 'revenue', 'profit', 'quarter'),
    [
        (QUARTER_FIRST, 63_056_321, 4_810_466, 3),
        (YEAR_TO_DATE_FIRST, 3_247_132, 1_126_867, 1),
        (INTERLEAVED, 19_996_880, 2_500_968, 1),
    ],
)
def test_the_latest_quarter_is_read_whatever_the_column_order(text, revenue, profit, quarter):
    result = read(text)
    values = values_of(result)

    assert result.unsupported is None
    assert values['revenue'] == revenue
    assert values['profit_after_tax'] == profit
    assert {fact['period_kind'] for fact in result.facts} == {'Q'}
    assert {fact['quarter'] for fact in result.facts} == {quarter}
    assert {fact['statement'] for fact in result.facts} == {'IS'}
    assert result.unit == 'PKR_000'


def test_a_label_that_wraps_is_joined_and_eps_is_in_rupees():
    eps = next(fact for fact in read(INTERLEAVED).facts if fact['line_item'] == 'eps')
    assert (eps['value'], eps['unit']) == (5.71, 'PKR')


def test_headings_that_contradict_the_figures_are_refused():
    """The "quarter" cannot be larger than the half year that contains it."""
    swapped = QUARTER_FIRST.replace(
        'Quarter ended Half year ended', 'Half year ended Quarter ended'
    )
    result = read(swapped)
    assert result.facts == []
    assert 'year-to-date' in result.unsupported


def test_the_companys_own_statement_is_preferred_to_the_groups():
    group = YEAR_TO_DATE_FIRST.replace('UN-CONSOLIDATED', 'CONSOLIDATED').replace(
        '3 ,247,132', '3,571,823'
    )
    pages = [{'page_no': 12, 'text': YEAR_TO_DATE_FIRST}, {'page_no': 27, 'text': group}]
    result = extract.extract_statement_facts(pages, symbol='NETSOL', document_id='doc-1')
    assert values_of(result)['revenue'] == 3_247_132
    assert {fact['page_no'] for fact in result.facts} == {12}


@pytest.mark.parametrize(
    ('line', 'expected'),
    [
        # Digits split from the front of a number.
        (
            'Revenue from gas sales 16 2 80,824,279 3 02,770,141 942,014,693 1,016,378,295',
            [280824279, 302770141, 942014693, 1016378295],
        ),
        (
            'Cost of sales 15 (1 4,427,396) (13,040,730) (46,052,856) (44,099,993)',
            [-14427396, -13040730, -46052856, -44099993],
        ),
        ('Revenue 15 154,430,308 107,988,069 399, 315,017 293, 599,891',
         [154430308, 107988069, 399315017, 293599891]),
        ('Profit per share Rs. 91.31 Rs. (34.48) Rs. 113.39 Rs. (181.20)',
         [91.31, -34.48, 113.39, -181.20]),
        ('Net impairment (66,070) - 70,303 -', [-66070, 0, 70303, 0]),
    ],
)
def test_split_digits_are_joined(line, expected):
    assert extract.quarter_values(line, digits_split=True)[1] == expected


@pytest.mark.parametrize(
    'line',
    [
        # Half a number is lost to the label: no safe reading.
        'Gross profit / (loss) 15,1 54,130 (1 92,908) 23,497,722 (7,941,302)',
        # A note number, or the front of 11,932,958?
        'Other income 1 1,932 3,465,887 28,789,598 21,578,627',
        'Finance cost (45,003) (27,567)',
    ],
)
def test_unclear_rows_are_left_out(line):
    assert extract.quarter_values(line, digits_split=True) is None


def test_net_sales_after_an_adjustment_replace_the_gross_figure():
    text = QUARTER_FIRST.replace(
        'Cost of sales 11',
        'Revenue and tariff adjustment 62,000,000 45,000,000 124,000,000 92,000,000\n'
        'Cost of sales 11',
    )
    assert values_of(read(text))['revenue'] == 62_000_000

    unclear = text.replace('adjustment 62,', 'adjustment 6 2,')
    unclear = unclear.replace('( 2,504)', '(2 5,504)')
    values = values_of(read(unclear))
    assert 'revenue' not in values
    assert values['profit_after_tax'] == 4_810_466


@pytest.mark.parametrize(
    ('line', 'expected'),
    [
        ('Earnings per share - basic and diluted Rs. 1.99 Rs. 1.66', [1.99, 1.66]),
        ('Mark-up expensed 28 (49,944,902 ) (59,325,588)', [-49944902, -59325588]),
    ],
)
def test_this_years_column_is_not_lost_to_spacing(line, expected):
    assert extract.parse_row(line)[1] == expected


@pytest.mark.parametrize(
    'text', ['Statement as at 30 September 2025', 'For the half year ended 30 September 2025']
)
def test_dates_with_the_day_first_are_read(text):
    assert extract.parse_period(text).isoformat() == '2025-09-30'


def test_a_capital_letter_label_that_wraps_after_and_is_joined():
    text = 'EARNINGS PER SHARE - BASIC AND\nDILUTED (RUPEES) 38 17.10 18.11'
    [(label, values)] = extract.iter_statement_rows(text)
    assert extract.match_line_item(label, 'IS') == 'eps'
    assert values == [17.10, 18.11]


def test_later_notes_and_group_pages_do_not_fill_gaps():
    own = (
        'STATEMENT OF PROFIT OR LOSS\nFor the year ended June 30, 2025\n(Rupees in thousand)\n'
        'Revenue 1,000,000 900,000\nProfit for the year 100,000 90,000'
    )
    group = own.replace('STATEMENT', 'CONSOLIDATED STATEMENT')
    group += '\nCost of sales (700,000) (600,000)'
    pages = [{'page_no': 10, 'text': own}, {'page_no': 90, 'text': group}]
    result = extract.extract_statement_facts(pages, symbol='XYZ', document_id='doc-1')
    values = values_of(result)
    assert values['revenue'] == 1_000_000
    assert 'cost_of_sales' not in values


def test_period_ended_over_the_year_to_date_columns_is_understood():
    text = """Unconsolidated Condensed Interim Statement of Profit or Loss
For the nine months ended 31 March 2026 (Un-audited)
Period ended Quarter ended
31 March 31 March 31 March 31 March
2026 2025 2026 2025
Note (Rupees in thousand)
REVENUE 8 133,341,843 134,676,293 46,415,802 45,259,769
PROFIT AFTER TAXATION 3,892,233 4,839,224 545,416 695,873"""
    result = read(text)
    assert values_of(result)['profit_after_tax'] == 545_416
    assert result.year_to_date['months'] == 9
    assert result.year_to_date['figures']['profit_after_tax']['current'] == 3_892_233_000


def test_a_split_number_is_joined_when_another_page_prints_it_whole():
    line = 'Profit after income tax 2 75,415,168 220,375,175 883,440,226 678,842,776'

    def value(*printed: str):
        return extract.quarter_values(line, digits_split=True, printed=frozenset(printed))

    assert value() is None
    assert value('275,415,168')[1][0] == 275_415_168
    # Both readings appear in the report, so neither is proven.
    assert value('275,415,168', '75,415,168') is None
