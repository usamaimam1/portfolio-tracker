import { supabase } from './supabase'
import type { IndexLevel } from './index-levels'

// PostgREST returns at most 1,000 rows however many are asked for.
const PAGE = 1000

export async function loadIndexLevels(
  indexCode: string,
): Promise<{ levels: IndexLevel[]; error: string | null }> {
  const levels: IndexLevel[] = []
  for (;;) {
    const { data, error } = await supabase
      .from('index_levels')
      .select('level_date, close_level')
      .eq('index_code', indexCode)
      .order('level_date')
      .range(levels.length, levels.length + PAGE - 1)
    if (error) return { levels: [], error: error.message }
    levels.push(...data.map((row) => ({ date: row.level_date, close: Number(row.close_level) })))
    if (data.length < PAGE) return { levels, error: null }
  }
}

/** Adds levels, replacing any already stored for the same days. */
export async function saveIndexLevels(
  userId: string,
  indexCode: string,
  levels: IndexLevel[],
): Promise<string | null> {
  for (let i = 0; i < levels.length; i += PAGE) {
    const { error } = await supabase.from('index_levels').upsert(
      levels.slice(i, i + PAGE).map((level) => ({
        user_id: userId,
        index_code: indexCode,
        level_date: level.date,
        close_level: level.close,
      })),
      { onConflict: 'user_id,index_code,level_date' },
    )
    if (error) return error.message
  }
  return null
}
