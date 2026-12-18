import { beforeEach, describe, expect, it, vi } from 'vitest'

const provider = vi.hoisted(() => ({
  listChangedDocuments: vi.fn(),
  listChangedPhotos: vi.fn(),
  listChangedPhotoSlugs: vi.fn(),
  getHomePage: vi.fn(),
  getAboutPage: vi.fn(),
}))

vi.mock('@/server/providers/sanity', () => ({
  createSanityProvider: () => provider,
  invalidateAllPhotosCache: vi.fn(),
}))
vi.mock('@/server/cache/vercel', () => ({
  invalidateCacheTags: vi.fn(async (tags: string[]) => tags),
}))

const { createPortfolioRepository } = await import('@/server/repository/portfolio')

describe('reconcileSince', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    provider.listChangedPhotos.mockResolvedValue([])
    provider.listChangedPhotoSlugs.mockResolvedValue([])
    provider.getHomePage.mockResolvedValue({ featuredPhotos: [{ slug: 'sea' }] })
    provider.getAboutPage.mockResolvedValue({ photoHighlights: [{ slug: 'leaf' }] })
  })

  it('refreshes Home and Notes when a world changes', async () => {
    provider.listChangedDocuments.mockResolvedValue(['world'])
    const { invalidatedTags } = await createPortfolioRepository().reconcileSince('2026-01-01')
    expect(invalidatedTags).toEqual(expect.arrayContaining(['page:home', 'page:about']))
  })

  it('refreshes pages that feature a changed photo it can no longer show', async () => {
    provider.listChangedDocuments.mockResolvedValue(['photo'])
    provider.listChangedPhotoSlugs.mockResolvedValue(['leaf'])
    const { invalidatedTags } = await createPortfolioRepository().reconcileSince('2026-01-01')
    expect(invalidatedTags).toEqual(expect.arrayContaining(['gallery', 'photo:leaf', 'page:about']))
    expect(invalidatedTags).not.toContain('page:home')
  })
})
