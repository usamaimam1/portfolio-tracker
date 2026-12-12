export type BenchmarkIndex = 'KMI30' | 'KSE100'
export type ListingIndex = 'ALLSHR' | 'KMIALLSHR'
export type IndexCode = BenchmarkIndex | ListingIndex

export type SyncMode = 'benchmark' | 'listings' | 'full'

export type TransactionType = 'buy' | 'sell'

export interface Broker {
  id: string
  user_id: string
  name: string
  account_number: string | null
  notes: string | null
  is_active: boolean
  created_at: string
}

export interface PortfolioOwner {
  id: string
  user_id: string
  name: string
  relationship: string | null
  notes: string | null
  is_active: boolean
  created_at: string
}

export interface HoldingAllocation {
  id: string
  user_id: string
  symbol: string
  broker_id: string
  portfolio_owner_id: string
  quantity: number
  created_at: string
  updated_at: string
}

export interface HoldingSector {
  user_id: string
  symbol: string
  sector: string
  updated_at: string
}

export type WatchlistPriority = 'high' | 'medium' | 'low'

export interface WatchlistItem {
  user_id: string
  symbol: string
  notes: string | null
  target_price: number | null
  priority: WatchlistPriority
  include_in_planning: boolean
  created_at: string
  updated_at: string
}

export interface Dividend {
  id: string
  user_id: string
  symbol: string
  payment_date: string
  /** Net dividend amount (PKR). */
  amount: number
  dividend_per_share: number | null
  shares_eligible: number | null
  broker_id: string | null
  portfolio_owner_id: string | null
  notes: string | null
  created_at: string
  /** Broker/CDC event id — unique per user when present. */
  event_id: string | null
  security_name: string | null
  financial_year: string | null
  gross_amount: number | null
  status: string | null
}

export interface PartySummaryRow {
  id: string | null
  name: string
  buyQty: number
  sellQty: number
  netQty: number
  buyValue: number
  sellValue: number
  tradeCount: number
}

export interface Transaction {
  id: string
  user_id: string
  symbol: string
  type: TransactionType
  quantity: number
  price_per_share: number
  fees: number
  trade_date: string
  notes: string | null
  created_at: string
  broker_id?: string | null
  portfolio_owner_id?: string | null
  market?: string | null
  house_account?: string | null
  commission_amount?: number
  cvt_wht?: number
  secp_laga?: number
  psx_laga?: number
  sales_tax?: number
  nccpl?: number
  advance_tax?: number
  cdc_charges?: number
  gross_amount?: number | null
  source?: 'manual' | 'csv'
  import_batch_id?: string | null
  row_fingerprint?: string | null
}

export interface StockPrice {
  symbol: string
  name: string | null
  price: number
  prev_close: number | null
  shariah_compliant: boolean
  updated_at: string
}

export interface IndexConstituent {
  id: string
  sync_id: string
  symbol: string
  name: string
  weight_pct: number
  price: number
  prev_close: number | null
  volume: number | null
  market_cap_m: number | null
}

export interface IndexSync {
  id: string
  index_code: IndexCode | string
  synced_at: string
}

export interface Holding {
  symbol: string
  quantity: number
  avgCost: number
  currentPrice: number | null
  marketValue: number
  costBasis: number
  unrealizedPnl: number
  portfolioWeight: number
  dayChangePct: number | null
  shariahCompliant: boolean
}

export type WeightMode = 'actual' | 'preferred'

export interface ComparisonRow {
  symbol: string
  name: string
  /** Active reference weight (set via withWeightMode). */
  indexWeight: number
  /** Raw PSX index weight. */
  actualIndexWeight: number
  /** Target weight from Settings (top-N concentration). */
  preferredIndexWeight: number
  portfolioWeight: number
  drift: number
  actualDrift: number
  preferredDrift: number
  quantity: number
  marketValue: number
  indexPrice: number
  owned: boolean
  shariahCompliant: boolean
  inTopN: boolean
  inCustomBucket: boolean
}

export interface PortfolioSummary {
  totalValue: number
  totalCost: number
  unrealizedPnl: number
  holdings: Holding[]
}

export interface ComplianceSummary {
  compliantValue: number
  nonCompliantValue: number
  compliantWeight: number
  nonCompliantWeight: number
  compliantCount: number
  nonCompliantCount: number
}

export type ComplianceFilter = 'all' | 'shariah' | 'non-shariah'

export interface ShareBuySuggestion {
  symbol: string
  name: string
  shares: number
  pricePerShare: number
  totalCost: number
  driftBefore: number
  driftAfter: number
  indexWeight: number
  remainingGap: number
}

export interface ShareBuyPlan {
  budget: number
  totalSpend: number
  leftover: number
  suggestions: ShareBuySuggestion[]
  message?: string
  topNMetrics?: {
    topNCount: number
    topNBudgetPct: number
    indexTopNWeightPct: number
    portfolioTopNWeightPct: number
    plannedTopNSpendPct: number
  }
  customMetrics?: {
    restBudgetPct: number
    symbolCount: number
    plannedCustomSpendPct: number
    includeCustomHoldings: boolean
    includeWatchlist: boolean
  }
}

export interface PortfolioDailySnapshot {
  id: string
  user_id: string
  snapshot_date: string
  session: 'open' | 'close'
  total_value: number
  total_cost: number
  unrealized_pnl: number
  holdings: unknown[]
  index_metrics: Record<string, unknown>
  preferred_metrics: Record<string, unknown>
  created_at: string
}

export interface UserReportSettings {
  user_id: string
  email_reports_enabled: boolean
  email_address: string | null
  updated_at: string
}

export interface SyncRun {
  id: string
  triggered_by: string
  session: 'open' | 'close' | 'manual' | null
  mode: string
  status: string
  counts: Record<string, number> | null
  error: string | null
  started_at: string
  finished_at: string | null
}

export interface ParsedConstituent {
  symbol: string
  name: string
  weight_pct: number
  price: number
  prev_close: number | null
  volume: number | null
  market_cap_m: number | null
}
