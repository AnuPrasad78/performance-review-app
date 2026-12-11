import { describe, expect, it } from 'vitest'
import { summaryBullets } from '../../src/lib/documentSummaries'

describe('summaryBullets', () => {
  it('splits the AI bullet lines into display items', () => {
    expect(summaryBullets('- Delivered the intake rewrite.\n- Earned Azure certification.')).toEqual([
      'Delivered the intake rewrite.',
      'Earned Azure certification.',
    ])
  })

  it('strips the bullet markers the model actually emits', () => {
    expect(summaryBullets('• one\n* two\n- three')).toEqual(['one', 'two', 'three'])
  })

  it('drops blank lines between bullets', () => {
    expect(summaryBullets('- one\n\n\n- two\n')).toEqual(['one', 'two'])
  })

  it('keeps a stray paragraph the model returned without bullets readable', () => {
    expect(summaryBullets('One prose line, no bullets.')).toEqual(['One prose line, no bullets.'])
  })
})
