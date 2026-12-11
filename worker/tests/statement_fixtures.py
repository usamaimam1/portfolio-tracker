"""Real page text from FFC filings, trimmed to the statements.

Pages 308-312 are the 2025 annual report; pages 12-14 are the Q1 2026
condensed interim accounts, which use a different heading style
("CONDENSED INTERIM ...") and a different unit spelling ("Rupees ‘000").

The first paragraph is the original annual-report note.

Captured from `document_pages` so the tests run against the exact text
pdfplumber produced, not a hand-written approximation.
"""

from __future__ import annotations

# page 308
SFP_EQUITY = """Statement of Financial Position
As at December 31, 2025
Note 2025 2024
Rs ‘000 Rs ‘000
EQUITY AND LIABILITIES
EQUITY AND RESERVES
Share capital 5 14,231,086 14,231,086
Capital reserves 6 28,000,080 28,000,080
Revenue reserves
General reserves 8,802,360 8,802,360
Unappropriated profit 84,496,584 80,749,891
93,298,944 89,552,251
Surplus on remeasurement of investments
to fair value - net 53,415 96,700
135,583,525 131,880,117
NON - CURRENT LIABILITIES
Long term borrowings - secured 7 50,250,000 31,300,000
Deferred taxation 8 7,911,767 7,452,030
Compensated leave absences 9 3,044,643 2,614,823
61,206,410 41,366,853
CURRENT LIABILITIES
Current portion of long term borrowings - secured 7 11,050,000 6,900,000
Trade and other payables 10 194,053,067 186,051,998
Mark-up and profit accrued 11 940,275 923,406
Short term borrowings - secured 12 18,594,647 31,278,908
Unclaimed dividend 850,812 662,885
Provision for taxation 15,206,397 17,887,555
240,695,198 243,704,752
TOTAL LIABILITIES 301,901,608 285,071,605
TOTAL EQUITY AND LIABILITIES 437,485,133 416,951,722
CONTINGENCIES AND COMMITMENTS 13
The annexed notes 1 to 46 form an integral part of these financial statements.
306"""

# page 309
SFP_ASSETS = """Note 2025 2024
Rs ‘000 Rs ‘000
ASSETS
NON – CURRENT ASSETS
Property, plant and equipment 14 76,550,175 58,210,729
Intangible assets 15 1,591,378 1,571,651
Long term investments 16 79,070,285 76,780,298
Long term loans and advances – secured 17 4,529,993 1,785,266
Long term deposits and prepayments 18 91,021 91,874
161,832,852 138,439,818
CURRENT ASSETS
Stores, spares and loose tools 19 15,566,472 14,027,639
Stock in trade 20 38,229,377 23,744,157
Trade debts 21 20,153,212 943,632
Loans and advances – secured 22 5,682,181 4,617,195
Deposits and prepayments 23 1,058,747 1,058,628
Other receivables 24 5,163,143 17,746,496
Short term investments 25 181,455,741 203,982,113
Cash and bank balances 26 8,343,408 12,392,044
275,652,281 278,511,904
TOTAL ASSETS 437,485,133 416,951,722
Chairman Chief Executive Director Chief Financial Officer
307
tnemetatS
laicnaniF
5202
tropeR
detargetnI
launnA
CFF"""

# page 310
PROFIT_OR_LOSS = """Statement of Profit or Loss
For the year ended December 31, 2025
Note 2025 2024
Rs ‘000 Rs ‘000
Turnover – net 27 432,410,443 373,536,920
Cost of sales 28 (301,799,729) (246,364,351)
GROSS PROFIT 130,610,714 127,172,569
Distribution cost 29 (32,338,831) (29,363,654)
98,271,883 97,808,915
Finance costs 30 (6,517,974) (6,523,895)
Other losses
– Unwinding of GIDC liability – (212,406)
– Loss allowance on subsidy receivable from GoP – (1,203,000)
– Impairment loss on investment in a subsidiary 16.12.1 – (4,000,000)
– (5,415,406)
Other expenses 31 (10,733,568) (9,988,622)
Other income 32 39,843,744 35,231,337
PROFIT BEFORE INCOME TAX AND FINAL TAX 120,864,085 111,112,329
Final taxes – levies 33 (8,405) (2,028,474)
PROFIT BEFORE INCOME TAX 120,855,680 109,083,855
Provision for taxation 34 (47,291,413) (44,352,416)
PROFIT FOR THE YEAR 73,564,267 64,731,439
Earnings per share – basic and diluted (Rupees) 35 51.69 45.49
The annexed notes 1 to 46 form an integral part of these financial statements.
Chairman Chief Executive Director Chief Financial Officer
308"""

# page 312
CASH_FLOWS = """Statement of Cash Flows
For the year ended December 31, 2025
Note 2025 2024
Rs ‘000 Rs ‘000
CASH FLOWS FROM OPERATING ACTIVITIES
Cash generated from operations 38 93,364,120 159,563,509
Finance cost paid (6,501,105) (7,441,365)
Income taxes paid (49,885,586) (44,508,737)
Levies paid (6,346) (1,208,555)
(56,393,037) (53,158,657)
Net cash generated from operating activities 36,971,083 106,404,852
CASH FLOWS FROM INVESTING ACTIVITIES
Fixed capital expenditure (23,579,289) (12,136,171)
Proceeds from disposal of property, plant and equipment 73,598 62,341
Proceeds from disposal of investment property – 855,958
Investment in Fauji Fresh n Freeze Limited – (5,000,000)
Investment in Agritech Limited (3,858,798) (10,992,049)
Loan to Agritech Limited (1,318,294) –
Investment in OLIVE Technical Services (Private) Limited – (80,000)
Other investments – net 2,178,248 2,145,801
Interest and profit received 1,658,708 3,283,618
Dividend received 22,417,021 10,828,748
Net cash (used in) / generated from investing activities (2,428,806) (11,031,754)
CASH FLOWS FROM FINANCING ACTIVITIES
Long term financing:
Draw–downs 30,000,000 20,000,000
Repayments (6,900,000) (19,178,333)
Repayment of lease liabilities – (18,147)
Dividend paid (70,255,954) (24,927,681)
Net cash (used in) financing activities (47,155,954) (24,124,161)
Net (decrease) / increase in cash and cash equivalents (12,613,677) 71,248,937
Cash and cash equivalents at beginning of the year 176,715,058 79,766,068
Effect of exchange rate changes (792,384) (249,807)
Acquisition of cash and cash equivalents pursuant to merger 1.2 – 25,949,860
Cash and cash equivalents at end of the year 26.6 163,308,997 176,715,058
The annexed notes 1 to 46 form an integral part of these financial statements.
Chairman Chief Executive Director Chief Financial Officer
310"""

# page 12 (FFC Q1 2026)
Q1_SFP_EQUITY = """CONDENSED INTERIM STATEMENT OF FINANCIAL POSITION
As at March 31, 2026
Un-audited Audited
March 31, December 31,
Note 2026 2025
(Rupees ‘000)
EQUITY AND LIABILITIES
EQUITY AND RESERVES
Share capital 4 14,390,232 14,231,086
Capital reserves 28,000,080 28,000,080
Revenue reserves
General reserves 8,802,360 8,802,360
Unappropriated profit 89,876,986 84,496,584
98,679,346 93,298,944
Surplus on remeasurement of investments
to fair value - net 43,993 53,415
141,113,651 135,583,525
NON - CURRENT LIABILITIES
Long term borrowings - secured 5 50,000,000 50,250,000
Deferred liabilities
- Deferred taxation 8,682,818 7,911,767
- Compensated leave absences 1,108,284 3,044,643
59,791,102 61,206,410
CURRENT LIABILITIES
Current portion of long term borrowings - secured 5 9,650,000 11,050,000
Trade and other payables 6 193,936,091 194,053,067
Mark-up and profit accrued 2,397,792 940,275
Short term borrowings - secured 7 20,463,141 18,594,647
Unclaimed dividend 739,770 850,812
Taxation 9,668,355 15,206,397
236,855,149 240,695,198
TOTAL LIABILITIES 296,646,251 301,901,608
TOTAL EQUITY AND LIABILITIES 437,759,902 437,485,133
CONTINGENCIES AND COMMITMENTS 8
The annexed notes 1 to 19 form an integral part of these condensed interim financial statements.
10"""

# page 13 (FFC Q1 2026)
Q1_SFP_ASSETS = """Quarterly Financial Statements 2026
CONDENSED INTERIM STATEMENT OF FINANCIAL POSITION
As at March 31, 2026
Un-audited Audited
March 31, December 31,
Note 2026 2025
(Rupees ‘000)
ASSETS
NON - CURRENT ASSETS
Property, plant and equipment 9 91,446,592 76,550,175
Intangible assets 1,606,468 1,591,378
Long term investments 10 79,449,935 79,070,285
Long term loans and advances - secured 4,968,527 4,529,993
Long term deposits and prepayments 91,021 91,021
177,562,543 161,832,852
CURRENT ASSETS
Stores, spares and loose tools 15,629,340 15,566,472
Stock in trade 45,168,986 38,229,377
Trade debts 3,639,533 20,153,212
Loans and advances - secured 8,455,071 5,682,181
Deposits and prepayments 1,052,092 1,058,747
Other receivables 11 5,196,123 5,163,143
Short term investments 12 175,368,886 181,455,741
Cash and bank balances 5,687,328 8,343,408
260,197,359 275,652,281
TOTAL ASSETS 437,759,902 437,485,133
Chairman Chief Executive Officer Director Chief Financial Officer
11"""

# page 14 (FFC Q1 2026)
Q1_PROFIT_OR_LOSS = """CONDENSED INTERIM STATEMENT OF PROFIT OR LOSS (UN-AUDITED)
For the three month period ended March 31, 2026
March 31, March 31,
Note 2026 2025
(Rupees ‘000)
Turnover - net 13 95,293,909 63,636,854
Cost of sales (66,166,432) (40,988,198)
GROSS PROFIT 29,127,477 22,648,656
Distribution cost (7,753,335) (6,097,876)
21,374,142 16,550,780
Finance cost (2,171,281) (1,699,091)
Other expenses (2,116,426) (1,893,093)
Other income 10,669,420 7,445,295
PROFIT BEFORE INCOME TAX AND FINAL TAX 27,755,855 20,403,891
Final taxes - levies (131) (6,935)
PROFIT BEFORE INCOME TAX 27,755,724 20,396,956
Provision for taxation (10,278,898) (7,119,134)
PROFIT FOR THE PERIOD 17,476,826 13,277,822
Earnings per share - basic and diluted (Rupees) 12.14 9.33
The annexed notes 1 to 19 form an integral part of these condensed interim financial statements.
Chairman Chief Executive Officer Director Chief Financial Officer
12"""

