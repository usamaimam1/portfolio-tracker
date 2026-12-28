"""Deterministic statement extraction and accounting-identity checks.

No model is involved: every number is a regex match over the page text that
pdfplumber produced, every check is arithmetic a reader can repeat by hand. The
LLM layer (later) only ever describes facts that were already validated here.

The rules below were written against the real FFC 2025 annual report — see
`tests/statement_fixtures.py`, which holds the exact page text.
"""

from __future__ import annotations

import logging
import re
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any

log = logging.getLogger(__name__)

EXTRACTOR_VERSION = 'extract-v6'

# --------------------------------------------------------------- statements
# Headings vary by filer: "Condensed Interim", "Consolidated", "Unconsolidated",
# "Separate", and some older reports still say "Balance Sheet". They also wrap
# onto a second line, so the page head is joined before matching.
_PREFIX = r'^(?:(?:condensed|interim|consolidated|un-?consolidated|separate)\s+)*'
STATEMENT_HEADINGS = (
    ('BS', re.compile(_PREFIX + r'(?:statement of financial position|balance sheet)\b', re.I)),
    # Some banks drop "statement of": "PROFIT AND LOSS ACCOUNT". One of the two has
    # to be there, or commentary such as "Profit or Loss Analysis" reads as a
    # statement and its "Rs million" becomes the unit of the whole report.
    (
        'IS',
        re.compile(
            _PREFIX
            + r'(?:statement of (?:financial )?profit (?:or|and) loss'
            + r'|profit (?:or|and) loss account)\b',
            re.I,
        ),
    ),
    ('CF', re.compile(_PREFIX + r'statement of cash flows?\b', re.I)),
)

UNIT_PATTERNS = (
    ('PKR_000', re.compile(r"(?:rs\.?|rupees)\s*(?:in\s*)?\(?\s*[‘’'`]?\s*000\b", re.I)),
    ('PKR_000', re.compile(r'\b(?:rupees|amounts?)\s+in\s+thousands?\b', re.I)),
    ('PKR_M', re.compile(r'\b(?:rs\.?|rupees)\s*(?:m|mn|million)\b', re.I)),
    ('PKR_M', re.compile(r'\b(?:rupees|amounts?)\s+in\s+millions?\b', re.I)),
)

PERIOD_ENDED = re.compile(
    r'(?:year|periods?|quarter|months?)\s+(?:ended|from[^.]{0,60}?to)\s+([A-Z][a-z]+)\s+(\d{1,2}),?\s+(\d{4})',
    re.I,
)
# Some filers put the day first: "ended 31 December 2025".
PERIOD_DAY_FIRST = re.compile(
    r'(?:(?:year|periods?|quarter|months?)\s+ended|\bas\s+at)\s+(\d{1,2})\s+([A-Z][a-z]+),?\s+(\d{4})',
    re.I,
)
PERIOD_AS_AT = re.compile(r'\b(?:as\s+)?at\s+([A-Z][a-z]+)\s+(\d{1,2}),?\s+(\d{4})', re.I)

# ------------------------------------------------------------------- tokens
NIL_TOKENS = {'-', '–', '—', '−'}
VALUE_PAREN = re.compile(r'^-?\([\d,]+(?:\.\d+)?\)$')
VALUE_GROUPED = re.compile(r'^-?\d{1,3}(?:,\d{3})+(?:\.\d+)?$')
VALUE_DECIMAL = re.compile(r'^-?\d+\.\d+$')
# Statements of financial position / profit or loss carry two numeric columns
# (current year, prior year). Capping here stops a note reference like "26.6"
# being read as a third value.
MAX_COLUMNS = 2
NOTE_REF = re.compile(r'^\d{1,2}(?:\.\d{1,2}){0,3}$')
NUMBER_ROW = re.compile(r'\d')

# ------------------------------------------------------------ line item map
# (key, pattern). First match wins, so the more specific patterns come first.
IS_RULES: tuple[tuple[str, re.Pattern[str]], ...] = tuple(
    (key, re.compile(pattern, re.I))
    for key, pattern in (
        # Revenue is "Turnover - net", "Net sales", or plain "SALES - NET".
        ('revenue', r'^turnover\s*[-–—]\s*net\b'),
        ('revenue', r'^net (sales|turnover|revenue)\b'),
        ('revenue', r'^(sales|turnover)\b'),
        ('revenue', r'^revenue( from (contracts|contracts with customers))?\b'),
        ('cost_of_sales', r'^cost of (sales|goods sold|revenue)\b'),
        ('gross_profit', r'^gross profit\b'),
        (
            'distribution_cost',
            r'^(?:distribution|marketing|selling)(?:\s*(?:and|&)\s*'
            r'(?:distribution|marketing|selling))?\s+(?:cost|costs|expense|expenses)\b',
        ),
        (
            'admin_cost',
            r'^(?:administrative|general)(?:\s*(?:and|&)\s*'
            r'(?:general|administrative))?\s+(?:expenses?|costs?)\b',
        ),
        ('operating_profit', r'^operating profit\b'),
        ('finance_cost', r'^(?:finance|financial)\s+(?:cost|costs|charges?)\b'),
        # Banks and Islamic banks: "Mark-up / return earned", "Profit / return
        # on deposits ... expensed", "Net profit / return", "Fee and commission
        # income". None of the trading-company rules above match these.
        ('markup_earned', r'^(?:profit|mark-?up)\s*/\s*return.*\bearned\b'),
        ('markup_earned', r'^mark-?up\s*/\s*return\s+earned\b'),
        ('markup_expensed', r'^(?:profit|mark-?up)\s*/\s*return.*\bexpensed\b'),
        ('markup_expensed', r'^mark-?up\s*/\s*return\s+expensed\b'),
        ('net_markup_income', r'^net (?:profit|mark-?up)\s*/\s*return\b'),
        ('fee_income', r'^fee[s]?\s*(?:,|and)\s*(?:commission|brokerage)\b'),
        ('fee_income', r'^fee and commission income\b'),
        ('dividend_income', r'^dividend income\b'),
        ('operating_expenses', r'^operating expenses\b'),
        ('other_income', r'^other income\b'),
        ('other_expenses', r'^other (operating )?expenses?\b'),
        ('other_losses', r'^other losses?\b'),
        (
            'profit_before_tax_and_final_tax',
            r'^profit before (income tax(es)?|taxation|tax)( and | & )?'
            r'(final taxes|final tax|levies|levy)\b',
        ),
        (
            'profit_before_tax_and_final_tax',
            r'^profit before (levies|levy|final tax(es)?) and (income tax(es)?|taxation|tax)\b',
        ),
        ('final_taxes', r'^lev(?:y|ies)$'),
        ('final_taxes', r'^(?:(?:taxation|levy)\s*[-–—]\s*)?final taxes?\b'),
        ('profit_before_tax', r'^profit before (income tax(es)?|taxation|tax)\b'),
        (
            'taxation',
            r'^(provision for (income )?taxation|taxation(?! services)|income tax expense)\b',
        ),
        ('taxation', r'^income tax(?: \(?expense\)?)?(?: ?/ ?\(?credit\)?)?$'),
        ('profit_after_tax', r'^(?:profit (after|for the)|net profit for the)\b'),
        ('eps', r'^(?:basic (?:(?:and|&) diluted )?)?(?:earnings?|profit) per share\b'),
    )
)

BS_RULES: tuple[tuple[str, re.Pattern[str]], ...] = tuple(
    (key, re.compile(pattern, re.I))
    for key, pattern in (
        ('total_equity_and_liabilities', r'^total equity and liabilities\b'),
        # Banks show a net-assets subtotal instead of an equity-and-liabilities total.
        ('net_assets', r'^net assets\b'),
        ('total_assets', r'^total assets\b'),
        ('total_liabilities', r'^total liabilities\b'),
        ('share_capital', r'^share capital\b'),
        ('capital_reserves', r'^capital reserves?\b'),
        ('general_reserves', r'^general reserves?\b'),
        ('unappropriated_profit', r'^unappropriated profit\b'),
        ('surplus_on_remeasurement', r'^surplus on (re)?measurement\b'),
        ('current_portion_of_long_term_borrowings', r'^current portion of long term borrowings\b'),
        ('long_term_borrowings', r'^long term borrowings\b'),
        ('deferred_liabilities', r'^deferred liabilities\b'),
        ('deferred_taxation', r'^deferred tax(ation)?\b'),
        ('compensated_leave_absences', r'^compensated (leave )?absences?\b'),
        ('trade_and_other_payables', r'^trade and other payables\b'),
        ('markup_accrued', r'^mark-?up and (profit|interest) accrued\b'),
        ('short_term_borrowings', r'^short term borrowings\b'),
        ('unclaimed_dividend', r'^unclaimed dividend\b'),
        ('provision_for_taxation_liability', r'^(provision for (income )?taxation|taxation)\b'),
        ('property_plant_equipment', r'^property, plant and equipment\b'),
        ('intangible_assets', r'^intangible assets?\b'),
        ('long_term_investments', r'^long term investments?\b'),
        ('long_term_loans', r'^long term loans and advances\b'),
        ('long_term_deposits', r'^long term deposits\b'),
        ('stores_spares', r'^stores,? spares\b'),
        ('stock_in_trade', r'^stock[ -]?in[ -]?trade\b'),
        ('trade_debts', r'^trade debts\b'),
        ('loans_and_advances', r'^loans and advances\b'),
        ('deposits_and_prepayments', r'^deposits and prepayments\b'),
        ('other_receivables', r'^other receivables\b'),
        ('short_term_investments', r'^short term investments?\b'),
        # Trading companies
        ('cash_and_bank', r'^cash and (bank balances|equivalents)\b'),
        # Banks: treasury balances, lendings, deposits, bills
        ('cash_and_bank', r'^cash and balances? with (treasury )?banks\b'),
        ('balances_with_banks', r'^balances with other banks\b'),
        ('lendings_to_fi', r'^lendings to financial institutions\b'),
        ('due_from_fi', r'^due from financial institutions\b'),
        ('due_to_fi', r'^due to financial institutions\b'),
        ('investments', r'^investments\b'),
        ('financing_assets', r'^(?:islamic )?financing and related assets\b'),
        ('advances', r'^advances,?\s*(?:deposits|to|net)'),
        ('bills_payable', r'^bills payable\b'),
        ('deposits', r'^deposits and other accounts\b'),
        ('borrowings', r'^borrowings\b'),
        ('other_assets', r'^other assets\b'),
    )
)

CF_RULES: tuple[tuple[str, re.Pattern[str]], ...] = tuple(
    (key, re.compile(pattern, re.I))
    for key, pattern in (
        ('cash_from_operations', r'^cash generated from operations\b'),
        (
            'net_cash_operations',
            r'^net cash (generated from|provided by|used in) operating activities\b',
        ),
        ('net_cash_investing', r'^net cash .*investing activities\b'),
        ('net_cash_financing', r'^net cash .*financing activities\b'),
        ('capital_expenditure', r'^(fixed )?capital expenditure\b'),
        # Group accounts also list dividends paid to a subsidiary's other owners.
        ('dividends_paid', r'^dividends? paid\b(?!\s+to\s+(?:the\s+)?(?:non|minority))'),
        ('cash_at_beginning', r'^cash and cash equivalents at (the )?beginning\b'),
        ('cash_at_end', r'^cash and cash equivalents at (the )?(end|period end)\b'),
    )
)

STATEMENT_RULES = {'IS': IS_RULES, 'BS': BS_RULES, 'CF': CF_RULES}


# ------------------------------------------------------------------ parsing
def classify_page(text: str) -> str | None:
    lines = [line.strip() for line in (text or '').splitlines()[:5] if line.strip()]
    # A drop capital can come away from its word: "C ondensed Interim".
    lines = [re.sub(r'^([A-Z]) (?=[a-z]{3})', r'\1', line) for line in lines]
    if not lines:
        return None
    joined = re.sub(r'\s+', ' ', ' '.join(lines))
    for statement, pattern in STATEMENT_HEADINGS:
        if pattern.match(joined):
            return statement

    # Some filers print a company strip above the heading. Accept a heading line
    # there only when the page also states a period, which is what separates a
    # statement from the "Statement of Profit or Loss Summary" tables that carry
    # six years of columns.
    if parse_period(joined):
        for statement, pattern in STATEMENT_HEADINGS:
            # The heading can wrap, so match it with the lines that follow.
            if any(pattern.match(' '.join(lines[i:])) for i in range(len(lines))):
                return statement
    return None


def _has_numbers(text: str) -> bool:
    return any(_is_value(token) for line in text.splitlines() for token in line.split()[-3:])


def _is_value(token: str) -> bool:
    if token in NIL_TOKENS:
        return True
    return bool(
        VALUE_PAREN.match(token) or VALUE_GROUPED.match(token) or VALUE_DECIMAL.match(token)
    )


def _to_number(token: str) -> float | None:
    if token in NIL_TOKENS:
        return 0.0
    negative = token.startswith('-') or (token.startswith('(') and token.endswith(')'))
    core = token.strip('()').lstrip('-').replace(',', '')
    try:
        number = float(core)
    except ValueError:
        return None
    return -number if negative else number


def parse_row(line: str) -> tuple[str, list[float]] | None:
    """Split a statement line into its label and the numbers at the right.

    Trailing numeric tokens are values; the small integer before them is the
    note reference, not a number. Returns None when the line carries no value.
    """
    # "Rs. 1.99 Rs. 1.66" and "(49,944,902 )" would otherwise hide the first
    # column, and last year's figure would be stored as this year's.
    line = re.sub(r'\bRs\.?\s*(?=[\d(])', '', line)
    line = re.sub(r'(?<=\d)\s+\)', ')', re.sub(r'\(\s+(?=\d)', '(', line))
    tokens = line.split()
    values: list[float] = []
    while tokens and len(values) < MAX_COLUMNS and _is_value(tokens[-1]):
        number = _to_number(tokens.pop())
        if number is None:
            break
        values.insert(0, number)

    if not values:
        return None

    if tokens and NOTE_REF.match(tokens[-1]):
        tokens.pop()

    return ' '.join(tokens).strip(), values


def statement_segments(pages: Iterable[dict[str, Any]]) -> dict[int, str]:
    """Map page numbers to the statement they belong to.

    A page continues the previous statement when it has no heading of its own
    but does carry statement rows, which is how the balance sheet's assets half
    (page 309) stays attached to its equity half (page 308).
    """
    mapping: dict[int, str] = {}
    previous: str | None = None
    for page in pages:
        text = page.get('text') or ''
        statement = classify_page(text)
        if statement:
            mapping[int(page['page_no'])] = statement
            previous = statement
        elif previous and _has_numbers(text):
            mapping[int(page['page_no'])] = previous
        else:
            previous = None
    return mapping


def detect_unit(pages: Iterable[dict[str, Any]], segments: dict[int, str]) -> str:
    for page in pages:
        if int(page['page_no']) not in segments:
            continue
        text = page.get('text') or ''
        for unit, pattern in UNIT_PATTERNS:
            if pattern.search(text):
                return unit
    return 'PKR'


def quarter_of(period_end: date | None) -> int | None:
    if not period_end:
        return None
    return {3: 1, 6: 2, 9: 3, 12: 4}.get(period_end.month)


MULTI_PERIOD = 'quarter and year-to-date columns could not be told apart'


def classify_period_kind(
    text: str, period_end: date | None
) -> tuple[str, int | None, str | None]:
    """Return (period_kind, quarter, unsupported_reason).

    A six- or nine-month report prints the quarter and the cumulative period side
    by side. The caller has to prove which columns are the quarter, or refuse it.
    """
    lower = (text or '').lower()
    if re.search(r'\b(six|nine|6|9)[- ]months?\b|half[- ]year|year to date', lower):
        return 'Q', None, MULTI_PERIOD
    if re.search(r'\b(three|3)[- ]months?\b|for the quarter|quarter ended', lower):
        return 'Q', quarter_of(period_end), None
    if re.search(r'\binterim\b', lower):
        # Interim accounts are never a full year; storing them as one would value
        # the company on part of its earnings.
        return 'Q', None, 'interim report does not state how many months it covers'
    return 'A', None, None


def parse_period(text: str) -> date | None:
    for pattern in (PERIOD_ENDED, PERIOD_AS_AT):
        match = pattern.search(text or '')
        if not match:
            continue
        month, day, year = match.groups()
        try:
            return datetime.strptime(f'{month} {day} {year}', '%B %d %Y').date()
        except ValueError:
            continue
    match = PERIOD_DAY_FIRST.search(text or '')
    if match:
        try:
            return datetime.strptime(' '.join(match.groups()), '%d %B %Y').date()
        except ValueError:
            pass
    return None


def match_line_item(label: str, statement: str) -> str | None:
    text = re.sub(r'\s+', ' ', label or '').strip().lstrip('-–— ').strip()
    # Some fonts lose the joined letters "ti" and "ft": "taxa\ufffdon", "a\ufffder".
    text = re.sub(r'\ba\ufffder\b', 'after', text).replace('\ufffd', 'ti')
    # "Profit / (loss) for the period" and "(Loss) / profit" are the same line.
    text = re.sub(r'\s*/\s*\(loss\)', '', text, flags=re.I)
    text = re.sub(r'^\(loss\)\s*/\s*', '', text, flags=re.I)
    if not text:
        return None
    for key, pattern in STATEMENT_RULES[statement]:
        if pattern.match(text):
            return key
    return None


def iter_statement_rows(text: str) -> Iterable[tuple[str, list[float]]]:
    """Yield (label, values) rows, joining labels that wrapped onto a new line."""
    pending = ''
    for raw in (text or '').splitlines():
        line = raw.strip()
        if not line:
            continue

        parsed = parse_row(line)
        if parsed is None:
            stripped = line.lstrip('-–— ').strip()
            if stripped and len(stripped) < 80 and not NUMBER_ROW.search(stripped[-4:]):
                pending = f'{pending} {stripped}'.strip()
            continue

        label, values = parsed
        if pending and (label[:1].islower() or re.search(r'\band$', pending, re.I)):
            label = f'{pending} {label}'.strip()
        pending = ''
        yield label, values


LIABILITIES_HEADING = re.compile(r'^(?:non[\s\-–—]*current\s+|current\s+)?liabilities\b', re.I)
# Most filers print equity as a bare number under the reserves, without a label.
SUBTOTAL = re.compile(
    r"^(?:total (?:shareholders['’]? )?equity|"
    r'total (?:non[\s\-–—]*current |current )?liabilities|total equity and liabilities)?$',
    re.I,
)
# A company's profit and its balance sheet are a page or two apart. The group's
# statements sit much further away and must not supply its equity.
MAX_STATEMENT_GAP = 6
# One statement covers at most this many pages after its first.
MAX_STATEMENT_PAGES = 2


def proven_equity(text: str) -> float | None:
    """Total equity, only when it and the liabilities add up to the balance total.

    The last subtotal above the liabilities heading should be equity. Adding the one
    or two subtotals below it must give the next one, or it is not accepted.
    """
    equity: float | None = None
    below: list[float] | None = None
    for raw in (text or '').splitlines():
        line = raw.strip()
        if below is None and equity is not None and LIABILITIES_HEADING.match(line):
            below = []
            continue
        parsed = parse_row(line)
        if parsed is None or not SUBTOTAL.match(parsed[0]):
            continue
        value = parsed[1][0]
        if below is None:
            equity = value
            continue
        # Each printed figure may be rounded by one.
        if any(abs(equity + sum(below[-n:]) - value) <= 2 for n in (1, 2) if len(below) >= n):
            return equity
        below.append(value)
    return None


QUARTER_WORDS = re.compile(r'\b(?:three[- ]months?|3[- ]months?|quarter)\b', re.I)
CUMULATIVE_WORDS = re.compile(r'\b(?:(?:six|nine|6|9)[- ]months?|half[- ]year)\b', re.I)
MONTH_NUMBERS = {
    name: number
    for number, name in enumerate(
        ('jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'), 1
    )
}
# Digits the PDF split apart: "( 1,234)", "( 1 4,427,396)", "4 ,006,241", "399, 315,017".
SPLIT_IN_BRACKETS = re.compile(r'\((\d{1,2}) (\d{1,3},\d{3})')
SPLIT_AT_POINT = re.compile(r'(\d) (\.\d\d)\b')
SPLIT_AT_COMMA = re.compile(r'(\d) ?(,) ?(\d{3})(?!\d)')

# A lone number between two values is the front of the second one.
SPLIT_DIGITS = re.compile(r'\d{3}\)? \d{1,2} \d{1,3},\d{3}|\(\d{1,2} \d')


def quarter_values(
    line: str, *, digits_split: bool = False, printed: frozenset[str] = frozenset()
) -> tuple[str, list[float]] | None:
    """The label and exactly four values of a quarter-and-cumulative row, or None.

    A lone one or two digit number between two values is never a value itself: it is
    the front of the next one ("661,190,414 7 13,608,154"). Before the first value it
    could also be a note number; `digits_split` says the page has split numbers, and
    then a row that can be read both ways is left out, unless only the joined number is
    among `printed`, the numbers found whole elsewhere in the report.
    """
    text = re.sub(r'\bRs\.?\s*(?=[\d(])', '', line)
    text = re.sub(r'\(\s+', '(', text)
    text = re.sub(r'(?<=\d)\s+\)', ')', text)
    text = SPLIT_IN_BRACKETS.sub(r'(\1\2', text)
    text = SPLIT_AT_COMMA.sub(r'\1\2\3', text)
    text = SPLIT_AT_POINT.sub(r'\1\2', text)

    tokens = text.split()
    values: list[float] = []
    while tokens and len(values) < 4 and _is_value(tokens[-1]):
        token = tokens.pop()
        before = tokens[-1] if tokens else ''
        if token[0].isdigit() and re.fullmatch(r'\d{1,2}', before):
            # With a value or a note number further left, this is a split number.
            further = tokens[-2] if len(tokens) > 1 else ''
            if _is_value(further) or (len(values) == 3 and NOTE_REF.match(further)):
                token = tokens.pop() + token
                if not _is_value(token):
                    return None
            elif digits_split and _is_value(before + token):
                if before + token not in printed or token in printed:
                    return None
                token = tokens.pop() + token
        number = _to_number(token)
        if number is None:
            return None
        values.insert(0, number)
    # What is left must be words: "15,1 54,130" would leave half a number behind.
    if len(values) != 4 or (tokens and re.search(r'\d,\d|^\(?\d+\.\d{2,}', tokens[-1])):
        return None
    if tokens and NOTE_REF.match(tokens[-1]):
        tokens.pop()
    return ' '.join(tokens).strip(), values


def quarter_columns(text: str) -> tuple[int, int, int, int] | None:
    """Columns of (quarter, year to date, last year's quarter, last year to date).

    Read from the column headings alone; the caller checks it against the figures.
    """
    head: list[str] = []
    for line in (text or '').splitlines():
        if quarter_values(line) and ',' in line and not re.search(r'\b20\d\d\b', line):
            break
        # The title names both periods too, in an order of its own.
        if not re.match(r'\s*(?:un-?audited\s+)?for\s', line, re.I):
            head.append(line)
    years = [re.findall(r'\b20\d\d\b', line) for line in head]

    if any(len(row) == 4 and row[:2] == row[2:] and row[0] > row[1] for row in years):
        for line in head:
            quarter = QUARTER_WORDS.search(line)
            # Some print just "Period ended" over the year to date.
            cumulative = CUMULATIVE_WORDS.search(line) or re.search(r'\bperiod ended\b', line, re.I)
            if quarter and cumulative:
                return (0, 2, 1, 3) if quarter.start() < cumulative.start() else (2, 0, 3, 1)
        return None

    # "July to / October to / July to / October to" under one heading per year.
    if any(len(row) == 2 and row[0] > row[1] for row in years):
        for line in head:
            names = re.findall(r'\b([A-Z][a-z]{2})[a-z]* to\b', line, re.I)
            starts = [MONTH_NUMBERS.get(name.lower()) for name in names]
            if len(starts) == 4 and None not in starts and starts[:2] == starts[2:]:
                ends = [
                    MONTH_NUMBERS.get(name[:3].lower())
                    for name in head[head.index(line) + 1].split()
                ] if head.index(line) + 1 < len(head) else []
                if len(ends) != 4 or None in ends:
                    return None
                months = [(end - start) % 12 + 1 for start, end in zip(starts, ends, strict=True)]
                if months[0] == 3 and months[1] in (6, 9):
                    return 0, 1, 2, 3
                if months[1] == 3 and months[0] in (6, 9):
                    return 1, 0, 3, 2
    return None


def quarter_rows(
    text: str, printed: frozenset[str] = frozenset()
) -> list[tuple[str, str, float, float, float]] | None:
    """(line item, label, quarter, year to date, last year to date), or None if unproven.

    The headings and the revenue figures must agree on which columns are the
    quarter: a year to date is always larger than the quarter inside it. Cost of sales
    does the same job when sales are only listed in parts.
    """
    columns = quarter_columns(text)
    if columns is None:
        return None
    rows: dict[str, tuple[str, list[float]]] = {}
    digits_split = bool(SPLIT_DIGITS.search(text))
    net_unreadable = False
    previous = ''
    for raw in text.splitlines():
        line = raw.strip()
        parsed = quarter_values(line, digits_split=digits_split, printed=printed)
        if parsed is None:
            if ',' in line and is_net_revenue('revenue', line):
                net_unreadable = True
            # Keep a heading for the row below it, without its note number.
            heading = re.sub(r'\s+\d{1,2}$', '', line)
            previous = '' if NUMBER_ROW.search(heading) else heading
            continue
        label, values = parsed
        # A label that starts mid-phrase belongs to the line above it.
        if previous and (
            (label and not label[0].isupper()) or re.search(r'\bper$', previous, re.I)
        ):
            label = f'{previous} {label}'.strip()
        previous = ''
        key = match_line_item(label, 'IS')
        if key and (key not in rows or is_net_revenue(key, label)):
            rows[key] = (label, values)

    sales = rows.get('revenue') or rows.get('markup_earned') or rows.get('cost_of_sales')
    if not sales or 'profit_after_tax' not in rows:
        return None
    quarter, to_date, last_quarter, last_to_date = columns
    values = [abs(value) for value in sales[1]]
    if not (0 < values[quarter] < values[to_date]):
        return None
    if not (0 < values[last_quarter] < values[last_to_date]):
        return None
    if net_unreadable:
        rows.pop('revenue', None)  # only the gross figure was read
    return [
        (key, label, numbers[quarter], numbers[to_date], numbers[last_to_date])
        for key, (label, numbers) in rows.items()
    ]


def is_net_revenue(key: str, label: str) -> bool:
    """Filers may print gross sales, then adjustments, then the net figure we want."""
    net = r'net (?:sales|turnover|revenue)\b|revenue and tariff adjustment\b'
    return key == 'revenue' and bool(re.match(net, label, re.I))


YEAR_TO_DATE_ITEMS = ('profit_after_tax', 'revenue', 'markup_earned', 'eps')
UNIT_SCALE = {'PKR': 1.0, 'PKR_000': 1_000.0, 'PKR_M': 1_000_000.0}


def months_covered(text: str) -> int | None:
    """6 or 9, from the title and column headings of a quarter-and-cumulative page."""
    head = '\n'.join((text or '').splitlines()[:14])
    nine = re.search(r'\b(?:nine|9)[- ]months?\b', head, re.I)
    six = re.search(r'\b(?:six|6)[- ]months?\b|\bhalf[- ]year\b', head, re.I)
    if bool(nine) == bool(six):
        return None
    return 9 if nine else 6


def two_columns(text: str, statement: str) -> dict[str, tuple[float, float]]:
    """This year's and last year's value of each line, where exactly two are printed."""
    if SPLIT_DIGITS.search(text or ''):
        return {}  # a split number could pass for a smaller one
    found: dict[str, tuple[float, float]] = {}
    for label, values in iter_statement_rows(text):
        key = match_line_item(label, statement)
        third = label.split()[-1:] and _is_value(label.split()[-1])
        if key and key not in found and len(values) == 2 and not third:
            found[key] = (values[0], values[1])
    return found


def nearby_equity(
    pages: list[dict[str, Any]], segments: dict[int, str], page_no: int
) -> tuple[float, int] | None:
    """Total equity from the balance sheet closest to a profit statement, and its page."""
    balance_sheets = sorted(
        (page for page in pages if segments.get(int(page['page_no'])) == 'BS'),
        key=lambda page: abs(int(page['page_no']) - page_no),
    )
    for page in balance_sheets:
        number = int(page['page_no'])
        if abs(number - page_no) > MAX_STATEMENT_GAP:
            break
        equity = proven_equity(page.get('text') or '')
        if equity is not None:
            return equity, number
    return None


def year_to_date(
    pages: list[dict[str, Any]],
    segments: dict[int, str],
    profit_page: dict[str, Any],
    printed: dict[str, tuple[float, float]],
    unit: str,
    months: int | None,
) -> dict[str, Any] | None:
    """What a last-12-months valuation needs from an interim report, in rupees."""
    if not months or 'profit_after_tax' not in printed:
        return None
    page_no, scale = int(profit_page['page_no']), UNIT_SCALE[unit]
    figures: dict[str, dict[str, float | int]] = {}
    for key in YEAR_TO_DATE_ITEMS:
        if key in printed:
            by = 1.0 if key == 'eps' else scale
            current, prior = printed[key]
            figures[key] = {'current': current * by, 'prior': prior * by, 'page_no': page_no}

    # A cash flow statement always covers the year to date, never the quarter alone.
    for page in pages:
        number = int(page['page_no'])
        if segments.get(number) != 'CF' or not 0 < number - page_no <= MAX_STATEMENT_GAP:
            continue
        paid = two_columns(page.get('text') or '', 'CF').get('dividends_paid')
        if paid:
            figures['dividends_paid'] = {
                'current': paid[0] * scale, 'prior': paid[1] * scale, 'page_no': number,
            }
            break

    equity = nearby_equity(pages, segments, page_no)
    if equity:
        figures['total_equity'] = {'current': equity[0] * scale, 'page_no': equity[1]}
    return {'months': months, 'figures': figures}


@dataclass
class ExtractResult:
    facts: list[dict[str, Any]]
    unit: str
    period_end: date | None
    warnings: list[str]
    # Set when the report was read but covers a period this reader cannot store.
    unsupported: str | None = None
    # {'months': 3 | 6 | 9, 'figures': {...}}, for interim reports only.
    year_to_date: dict[str, Any] | None = None


def extract_statement_facts(
    pages: Iterable[dict[str, Any]], *, symbol: str, document_id: str
) -> ExtractResult:
    pages = list(pages)
    segments = statement_segments(pages)
    unit = detect_unit(pages, segments)

    # Annual statements say "for the year ended"; quarterly ones say "for the
    # three month period ended", which only the profit or loss page states, so
    # read the headers of every statement page together. Look as deep as
    # classify_page does: a company strip can push the period down a line or two.
    heading_text = '\n'.join(
        '\n'.join([line for line in (page.get('text') or '').splitlines() if line.strip()][:5])
        for page in pages
        if int(page['page_no']) in segments
    )
    period_end: date | None = None
    for page in pages:
        if int(page['page_no']) in segments:
            period_end = parse_period(page.get('text') or '')
            if period_end:
                break

    warnings: list[str] = []
    if not segments:
        warnings.append('no statement pages found')
    if not period_end:
        warnings.append('statement period not found in the page text')

    period_kind, quarter, unsupported = classify_period_kind(heading_text, period_end)
    if unsupported == MULTI_PERIOD and period_end:
        # Only the profit statement: the cash flow covers the year to date, not the
        # quarter. The first one is the company's own; the group's comes later.
        for page in pages:
            page_no = int(page['page_no'])
            if segments.get(page_no) != 'IS':
                continue
            printed = frozenset(
                token.strip('()')
                for other in pages
                if other is not page and int(other['page_no']) in segments
                for token in (other.get('text') or '').split()
            )
            rows = quarter_rows(page.get('text') or '', printed)
            if not rows:
                continue
            facts = [
                {
                    'company_symbol': symbol,
                    'period_end': period_end.isoformat(),
                    'period_kind': 'Q',
                    'fiscal_year': period_end.year,
                    'quarter': quarter_of(period_end),
                    'statement': 'IS',
                    'line_item': key,
                    'value': value,
                    'unit': 'PKR' if key == 'eps' else unit,
                    'source_document_id': document_id,
                    'page_no': page_no,
                    'label_raw': label[:300],
                    'confidence': 0.5,
                    'verification': 'auto',
                    'extractor_version': EXTRACTOR_VERSION,
                }
                for key, label, value, _to_date, _last_to_date in rows
            ]
            to_dates = {key: (to_date, last) for key, _, _, to_date, last in rows}
            return ExtractResult(
                facts=facts,
                unit=unit,
                period_end=period_end,
                warnings=warnings,
                year_to_date=year_to_date(
                    pages, segments, page, to_dates, unit, months_covered(page.get('text') or '')
                ),
            )

    if unsupported:
        warnings.append(unsupported)
        return ExtractResult(
            facts=[],
            unit=unit,
            period_end=period_end,
            warnings=warnings,
            unsupported=unsupported,
        )

    facts: list[dict[str, Any]] = []
    seen: set[tuple[str, str]] = set()
    first_page: dict[str, int] = {}

    for page in pages:
        page_no = int(page['page_no'])
        statement = segments.get(page_no)
        if not statement:
            continue

        for label, values in iter_statement_rows(page.get('text') or ''):
            key = match_line_item(label, statement)
            if not key:
                continue
            if (statement, key) in seen:
                continue
            # Later pages are notes or the group's accounts. A line the company's own
            # statement lacks must stay missing, not be filled in from those.
            if page_no - first_page.setdefault(statement, page_no) > MAX_STATEMENT_PAGES:
                continue
            seen.add((statement, key))

            # Earnings per share is rupees per share, not thousands of rupees.
            fact_unit = 'PKR' if key == 'eps' else unit

            facts.append(
                {
                    'company_symbol': symbol,
                    'period_end': period_end.isoformat() if period_end else None,
                    'period_kind': period_kind,
                    'fiscal_year': period_end.year if period_end else None,
                    'quarter': quarter,
                    'statement': statement,
                    'line_item': key,
                    'value': float(values[0]),
                    'unit': fact_unit,
                    'source_document_id': document_id,
                    'page_no': page_no,
                    'label_raw': label[:300],
                    'confidence': 0.5,
                    'verification': 'auto',
                    'extractor_version': EXTRACTOR_VERSION,
                }
            )

    profit = next((fact for fact in facts if fact['line_item'] == 'profit_after_tax'), None)
    if profit:
        equity = nearby_equity(pages, segments, profit['page_no'])
        if equity:
            facts.append(
                {
                    **profit,
                    'statement': 'BS',
                    'line_item': 'total_equity',
                    'value': equity[0],
                    'page_no': equity[1],
                    'label_raw': 'Total equity (proven against the balance sheet total)',
                }
            )

    to_date = None
    if profit and period_kind == 'Q':
        profit_page = next(page for page in pages if int(page['page_no']) == profit['page_no'])
        printed = two_columns(profit_page.get('text') or '', 'IS')
        to_date = year_to_date(pages, segments, profit_page, printed, unit, 3)

    return ExtractResult(
        facts=facts,
        unit=unit,
        period_end=period_end,
        warnings=warnings,
        year_to_date=to_date,
    )


# ---------------------------------------------------------------- validation
TOLERANCE_RATIO = 1e-6

# Filers are inconsistent: one statement prints cost of sales in parentheses and
# the very next line as a positive number. When the plain sum misses, retry with
# every expense treated as a deduction before calling the check a failure.
EXPENSE_ITEMS = {
    'markup_expensed',
    'cost_of_sales',
    'distribution_cost',
    'admin_cost',
    'finance_cost',
    'other_expenses',
    'other_losses',
    'taxation',
    'final_taxes',
}

# (name, [(line_item, required)], target, description)
SIMPLE_CHECKS: tuple[tuple[str, list[tuple[str, bool]], str, str], ...] = (
    (
        'gross_profit_identity',
        [('revenue', True), ('cost_of_sales', True)],
        'gross_profit',
        'revenue less cost of sales = gross profit',
    ),
    (
        'operating_profit_identity',
        [
            ('gross_profit', True),
            ('distribution_cost', False),
            ('admin_cost', False),
            ('finance_cost', False),
            ('other_income', False),
            ('other_expenses', False),
            ('other_losses', False),
        ],
        'profit_before_tax_and_final_tax',
        'gross profit less operating costs plus other income = profit before tax and final tax',
    ),
    (
        'final_tax_identity',
        [('profit_before_tax_and_final_tax', True), ('final_taxes', True)],
        'profit_before_tax',
        'profit before tax and final tax less final taxes = profit before tax',
    ),
    (
        'net_profit_identity',
        [('profit_before_tax', True), ('taxation', True)],
        'profit_after_tax',
        'profit before tax less taxation = profit for the year',
    ),
    (
        'net_markup_identity',
        [('markup_earned', True), ('markup_expensed', True)],
        'net_markup_income',
        'mark-up/return earned less expensed = net mark-up/return income',
    ),
    (
        'bank_balance_identity',
        [('total_liabilities', True), ('net_assets', True)],
        'total_assets',
        'total liabilities plus net assets = total assets',
    ),
    (
        'balance_sheet_identity',
        [('total_assets', True)],
        'total_equity_and_liabilities',
        'total assets = total equity and liabilities',
    ),
    (
        'total_equity_identity',
        [('total_equity', True), ('total_liabilities', True)],
        'total_equity_and_liabilities',
        'total equity plus total liabilities = total equity and liabilities',
    ),
)

EQUITY_COMPONENTS: list[tuple[str, bool]] = [
    ('share_capital', True),
    ('capital_reserves', False),
    ('general_reserves', False),
    ('unappropriated_profit', False),
    ('surplus_on_remeasurement', False),
]


def _compare(
    name: str, expected: float, actual: float, uses: list[str], detail: str
) -> dict[str, Any]:
    difference = actual - expected
    tolerance = max(1.0, abs(actual) * TOLERANCE_RATIO)
    status = 'pass' if abs(difference) <= tolerance else 'fail'
    return {
        'check_name': name,
        'status': status,
        'expected': expected,
        'actual': actual,
        'difference': difference,
        'detail': detail,
        'uses': uses,
    }


def _skipped(name: str, missing: list[str], detail: str) -> dict[str, Any]:
    return {
        'check_name': name,
        'status': 'skipped',
        'expected': None,
        'actual': None,
        'difference': None,
        'detail': f'{detail} (missing: {", ".join(missing)})',
        'uses': [],
    }


def _sum_flipping_expenses(
    values: dict[str, float], items: list[tuple[str, bool]]
) -> tuple[float | None, list[str]]:
    total = 0.0
    missing: list[str] = []
    for item, required in items:
        if item in values:
            value = values[item]
            total += -abs(value) if item in EXPENSE_ITEMS else value
        elif required:
            missing.append(item)
    return (None if missing else total), missing


def _sum_of(
    values: dict[str, float], items: list[tuple[str, bool]]
) -> tuple[float | None, list[str]]:
    """Add the items, treating optional ones as zero. Returns (total, missing)."""
    total = 0.0
    missing: list[str] = []
    for item, required in items:
        if item in values:
            total += values[item]
        elif required:
            missing.append(item)
    return (None if missing else total), missing


def run_checks(values: dict[str, float]) -> list[dict[str, Any]]:
    checks: list[dict[str, Any]] = []

    for name, components, target, detail in SIMPLE_CHECKS:
        expected, missing = _sum_of(values, components)
        actual = values.get(target)
        if expected is None or actual is None:
            checks.append(_skipped(name, missing or [target], detail))
            continue

        check = _compare(
            name,
            expected,
            actual,
            [item for item, _ in components] + [target],
            detail,
        )
        if check['status'] == 'fail':
            flipped, flipped_missing = _sum_flipping_expenses(values, components)
            if flipped is not None and not flipped_missing:
                retry = _compare(
                    name,
                    flipped,
                    actual,
                    [item for item, _ in components] + [target],
                    detail + ' (expenses read as deductions)',
                )
                if retry['status'] == 'pass':
                    check = retry
        checks.append(check)

    # Equity is rarely labelled as a total in these statements, so derive it from
    # the balance and test the components against that instead.
    components_total, missing = _sum_of(values, EQUITY_COMPONENTS)
    total = values.get('total_equity_and_liabilities')
    liabilities = values.get('total_liabilities')
    detail = 'share capital plus reserves = total equity and liabilities less total liabilities'
    if components_total is None or total is None or liabilities is None:
        pairs = (
            ('total_equity_and_liabilities', total),
            ('total_liabilities', liabilities),
        )
        missing += [name for name, value in pairs if value is None]
        checks.append(_skipped('equity_composition', missing, detail))
    else:
        checks.append(
            _compare(
                'equity_composition',
                total - liabilities,
                components_total,
                [item for item, _ in EQUITY_COMPONENTS]
                + ['total_equity_and_liabilities', 'total_liabilities'],
                detail,
            )
        )

    return checks


def apply_confidence(facts: list[dict[str, Any]], checks: list[dict[str, Any]]) -> None:
    """Facts that a check used inherit its verdict."""
    by_item = {fact['line_item']: fact for fact in facts}
    for check in checks:
        if check['status'] == 'skipped':
            continue
        for item in check['uses']:
            fact = by_item.get(item)
            if not fact:
                continue
            if check['status'] == 'pass':
                fact['confidence'] = max(fact['confidence'], 0.9)
            else:
                fact['confidence'] = min(fact['confidence'], 0.2)
                fact['verification'] = 'needs_review'
