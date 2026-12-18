import { describe, expect, it } from 'vitest'

import { publicTags } from '@/lib/tags'

describe('publicTags', () => {
  it('drops editorial markers, blanks and duplicates', () => {
    expect(publicTags(['sea', 'Hero', ' horizon ', '', 'sea', 3])).toEqual(['sea', 'horizon'])
  })

  it('treats missing tags as none', () => {
    expect(publicTags(undefined)).toEqual([])
    expect(publicTags(null)).toEqual([])
  })
})
