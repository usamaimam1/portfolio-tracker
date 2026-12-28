import { describe, expect, it } from 'vitest'
import { isCalculatedStance } from './stance'

describe('isCalculatedStance', () => {
  it('protects stances the worker calculated, including older unlabelled ones', () => {
    expect(isCalculatedStance({ model: 'rules' })).toBe(true)
    expect(isCalculatedStance({ model: null })).toBe(true)
  })

  it('lets the cross-check fill a gap or refresh its own stance', () => {
    expect(isCalculatedStance(null)).toBe(false)
    expect(isCalculatedStance({ model: 'deepseek-chat' })).toBe(false)
  })
})
