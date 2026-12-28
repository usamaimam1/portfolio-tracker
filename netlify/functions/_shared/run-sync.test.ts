import type { SupabaseClient } from '@supabase/supabase-js'
import { expect, it } from 'vitest'
import { upsertPriceHistory } from './run-sync.ts'

it('keeps the day\'s history when one share has no price', async () => {
  const saved: { symbol: string }[] = []
  const db = {
    from: () => ({
      upsert: async (rows: { symbol: string }[]) => {
        saved.push(...rows)
        return { error: null }
      },
    }),
  } as unknown as SupabaseClient

  await upsertPriceHistory(db, [
    { symbol: 'AAL', price: 0 },
    { symbol: 'FFC', price: 575.07 },
  ])
  expect(saved.map((row) => row.symbol)).toEqual(['FFC'])
})
