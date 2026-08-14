/** Common PSX / Pakistan equity sector labels for portfolio tagging. */
export const INVESTMENT_SECTORS = [
  'Commercial Banks',
  'Fertilizer',
  'Oil & Gas Exploration',
  'Oil & Gas Marketing',
  'Power Generation & Distribution',
  'Cement',
  'Technology & Communication',
  'Automobile Assembler',
  'Automobile Parts & Accessories',
  'Pharmaceuticals',
  'Chemicals',
  'Textile Composite',
  'Textile Spinning',
  'Textile Weaving',
  'Food & Personal Care',
  'Insurance',
  'Inv. Banks / Inv. Cos. / Securities Cos.',
  'Engineering',
  'Glass & Ceramics',
  'Paper & Board',
  'Cable & Electrical Goods',
  'Leather & Tanneries',
  'Miscellaneous',
  'Refinery',
  'Sugar & Allied Industries',
  'Transport',
  'Vanaspati & Allied Industries',
  'Woollen',
  'Real Estate Investment Trust',
  'Modarabas',
  'Close - End Mutual Fund',
] as const

export type InvestmentSector = (typeof INVESTMENT_SECTORS)[number] | string

export const UNASSIGNED_SECTOR = 'Unassigned'
