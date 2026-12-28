import { supabase } from './supabase'
import type { CompanyFigures } from './ranking'

export type CompanyReference = Pick<CompanyFigures, 'symbol' | 'shares' | 'annual'>

/** What PSX's company pages say, as stored by the worker's `ptw stance`. */
export async function loadCompanyReferences(): Promise<{
  rows: CompanyReference[]
  error: string | null
}> {
  const { data, error } = await supabase
    .from('company_reference')
    .select('symbol, shares, annual')
    .order('symbol')
  if (error) return { rows: [], error: error.message }
  return {
    rows: data.map((row) => ({
      symbol: row.symbol,
      shares: row.shares === null ? null : Number(row.shares),
      annual: row.annual ?? {},
    })),
    error: null,
  }
}
