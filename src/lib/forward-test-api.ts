import type { ForwardTest, TestEntry } from './forward-test'
import { supabase } from './supabase'

export async function loadForwardTests(): Promise<{
  tests: ForwardTest[]
  error: string | null
}> {
  const { data, error } = await supabase
    .from('forward_tests')
    .select('started_on, method, entries')
    .order('started_on', { ascending: false })
  if (error) return { tests: [], error: error.message }
  return {
    tests: data.map((row) => ({
      startedOn: row.started_on,
      method: row.method,
      entries: row.entries as TestEntry[],
    })),
    error: null,
  }
}

export async function saveForwardTest(userId: string, test: ForwardTest): Promise<string | null> {
  const { error } = await supabase.from('forward_tests').insert({
    user_id: userId,
    started_on: test.startedOn,
    method: test.method,
    entries: test.entries,
  })
  return error?.message ?? null
}

export interface RuleStance {
  symbol: string
  stance: string
  confidence: number | null
}

/** Stances the worker calculated. Ones written by a model are a different method. */
export async function loadRuleStances(): Promise<{ rows: RuleStance[]; error: string | null }> {
  const { data, error } = await supabase
    .from('holding_ai_stances')
    .select('symbol, stance, confidence')
    .eq('model', 'rules')
  if (error) return { rows: [], error: error.message }
  return {
    rows: data.map((row) => ({
      symbol: row.symbol,
      stance: row.stance,
      confidence: row.confidence === null ? null : Number(row.confidence),
    })),
    error: null,
  }
}

/** The newest middle fair value per company. */
export async function loadFairValues(): Promise<{
  values: Map<string, number>
  error: string | null
}> {
  const { data, error } = await supabase
    .from('valuations')
    .select('company_symbol, fair_base, as_of')
    .eq('method', 'composite')
    .order('as_of', { ascending: true })
  if (error) return { values: new Map(), error: error.message }
  return {
    values: new Map(data.map((row) => [row.company_symbol, Number(row.fair_base)])),
    error: null,
  }
}
