import { describe, expect, it } from 'vitest'
import { claimClaudeIntro, resetClaudeIntro } from '../src/renderer/src/claudeIntro'

describe('Claude 시작 인트로', () => {
  it('앱을 켠 뒤 한 번만 보여 준다', () => {
    resetClaudeIntro()
    expect(claimClaudeIntro()).toBe(true)
    expect(claimClaudeIntro()).toBe(false)
    expect(claimClaudeIntro()).toBe(false)
  })
})
