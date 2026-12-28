/** Written by the research worker (`RULE_MODEL` in worker/ptw/stance.py). */
export const RULE_MODEL = 'rules'

/**
 * Whether a stored stance was calculated from the valuation rather than written
 * by a language model. Rows from before the worker set `model` have it null; the
 * cross-check has always set it.
 */
export function isCalculatedStance(row: { model: string | null } | null | undefined): boolean {
  return Boolean(row) && (row!.model === null || row!.model === RULE_MODEL)
}
