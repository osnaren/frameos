import type { WorldOverview } from '@/lib/world-overview'
import type {
  AboutView,
  AboutPageContent,
  ContactView,
  ContactPageContent,
  HomeView,
  HomePageContent,
  PageDocumentId,
  SiteSettings,
  World,
} from '@/types/content'
import type { GalleryFeed, Photo, PhotoDetailView, PhotoFilters } from '@/types/photo'

export type SanityDocumentId = PageDocumentId | 'photo' | 'world'

export interface SanityProvider {
  getSiteSettings: () => Promise<SiteSettings | null>
  getHomePage: () => Promise<HomePageContent | null>
  getAboutPage: () => Promise<AboutPageContent | null>
  getContactPage: () => Promise<ContactPageContent | null>
  listWorlds: () => Promise<World[]>
  getWorldBySlug: (slug: string) => Promise<World | null>
  searchPhotos: (filters: PhotoFilters) => Promise<{ photos: Photo[]; nextCursor?: string }>
  getPhotosBySlugs: (slugs: string[]) => Promise<Photo[]>
  getPhotoBySlug: (slug: string) => Promise<Photo | null>
  listChangedPhotos: (sinceIso: string) => Promise<Photo[]>
  /**
   * Slugs of every photo changed since then, including ones that can't be
   * shown (e.g. a replaced asset awaiting its R2 receipt), so their cached
   * pages can still be refreshed.
   */
  listChangedPhotoSlugs?: (sinceIso: string) => Promise<string[]>
  listChangedDocuments: (sinceIso: string) => Promise<SanityDocumentId[]>
  verifyWebhook: (
    request: Request,
    bodyText: string
  ) => Promise<{
    ok: boolean
    reason?: string
    documentId?: SanityDocumentId
    idempotencyKey?: string
    updatedAt?: string
  }>
}

export interface PortfolioRepository {
  getGalleryFeed: (filters: PhotoFilters, options: { baseUrl: string }) => Promise<GalleryFeed>
  getPhotoDetail: (slug: string, options: { baseUrl: string }) => Promise<PhotoDetailView | null>
  getHomeView: (options: { baseUrl: string }) => Promise<HomeView>
  getAboutView: (options: { baseUrl: string }) => Promise<AboutView>
  getContactView: (options: { baseUrl: string }) => Promise<ContactView>
  getWorlds: () => Promise<World[]>
  /** Public worlds with their photographs resolved — what the home page draws. */
  getWorldsOverview: () => Promise<{ worlds: WorldOverview[]; isDegraded: boolean }>
  /** Active worlds plus every published photo — the raw material for sitemap.xml. */
  getSitemapContent: () => Promise<{ worlds: World[]; photos: Photo[] }>

  getSeoPayload: (
    routeId: PageDocumentId | 'gallery' | 'photo',
    options: { slug?: string; baseUrl: string }
  ) => Promise<{
    title: string
    description: string
    canonicalUrl: string
    robots?: string
  }>
  reconcileFromWebhook: (
    provider: 'sanity',
    payload: Record<string, unknown>
  ) => Promise<{ invalidatedTags: string[]; degraded: boolean }>
  reconcileSince: (sinceIso: string) => Promise<{ invalidatedTags: string[]; degraded: boolean }>
}
