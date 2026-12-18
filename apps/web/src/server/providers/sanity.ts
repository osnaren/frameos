import { createClient } from '@sanity/client'
import { SIGNATURE_HEADER_NAME, isValidSignature } from '@sanity/webhook'
import { defineQuery } from 'groq'

import { variantUrl } from '@/lib/r2'
import { publicTags } from '@/lib/tags'
import { getServerEnv, hasSanityConfig } from '@/server/env'
import { captureException, emitAlert } from '@/server/observability/error-tracker'
import { logWarn, recordMetric } from '@/server/observability/logger'
import {
  fixtureAboutPage,
  fixtureContactPage,
  fixtureHomePage,
  fixturePhotos,
  fixtureSiteSettings,
  fixtureWorlds,
} from '@/server/providers/mock-data'

import type {
  AboutPageQueryResult,
  ContactPageQueryResult,
  HomePageQueryResult,
  SiteSettingsQueryResult,
  WorldsQueryResult,
} from '@/sanity.types'
import type { SanityDocumentId, SanityProvider } from '@/server/contracts'
import type {
  AboutPageContent,
  ContactPageContent,
  HomePageContent,
  PhotoRef,
  SiteSettings,
  World,
} from '@/types/content'
import type { Photo, PhotoFilters, PhotoStatus } from '@/types/photo'

/** Bounds how often a warm lambda instance re-hits Sanity's API for the full photo list. */
const PHOTO_CACHE_TTL_MS = 30_000

type SanitySeo = NonNullable<NonNullable<SiteSettingsQueryResult>['seo']>
type SanityPhotoRefValue = { slug: string | null }
type SanityHomeDocument = NonNullable<HomePageQueryResult>
type SanityAboutDocument = NonNullable<AboutPageQueryResult>
type SanityContactDocument = NonNullable<ContactPageQueryResult>

type SanityPaletteSwatch = {
  background?: string
}

type SanityRawImage = {
  hash?: string
  width?: number
  height?: number
  format?: string
  bytes?: number
  palette?: Record<string, SanityPaletteSwatch | undefined>
  exif?: Record<string, unknown>
  hotspot?: { x?: number; y?: number }
}

type SanityRawPhoto = {
  r2?: NonNullable<Photo['image']>['r2']
  id?: string
  slug?: string
  archived?: boolean
  title?: string
  alt?: string
  description?: string
  caption?: string
  category?: string
  series?: string
  locationLabel?: string
  captureDate?: string
  sortOrder?: number
  tags?: string[]
  camera?: string
  lens?: string
  focalLength?: string
  iso?: string
  shutterSpeed?: string
  aperture?: string
  image?: SanityRawImage
  _updatedAt?: string
}

type SanityRawWorld = WorldsQueryResult[number]

let sanityClient: ReturnType<typeof createClient> | null = null
// Concurrent cold reads share one request. Clearing the entry also detaches
// in-flight requests so a late response cannot undo webhook invalidation.
export function cachedRead<T>(load: () => Promise<T>) {
  let entry: { promise: Promise<T>; expires: number } | undefined
  return {
    clear() {
      entry = undefined
    },
    read() {
      if (entry && entry.expires > Date.now()) return entry.promise
      const promise = load().catch((error) => {
        if (entry?.promise === promise) entry = undefined
        throw error
      })
      entry = { promise, expires: Date.now() + PHOTO_CACHE_TTL_MS }
      return promise
    },
  }
}

export function invalidateAllPhotosCache() {
  photosCache.clear()
  worldsCache.clear()
}

function getSanityClient() {
  if (sanityClient) {
    return sanityClient
  }

  const env = getServerEnv()
  const { SANITY_DATASET: dataset, SANITY_PROJECT_ID: projectId } = env
  if (!dataset || !projectId) {
    return null
  }

  sanityClient = createClient({
    apiVersion: env.SANITY_API_VERSION,
    dataset,
    projectId,
    token: env.SANITY_API_TOKEN,
    perspective: 'published',
    useCdn: false,
  })

  return sanityClient
}

/** Without Sanity credentials the provider serves bundled editorial copy + photos in any environment. */
function isLocalArchiveMode() {
  return !hasSanityConfig()
}

function mapPhotoRefs(values: SanityPhotoRefValue[] | null | undefined): PhotoRef[] {
  return (values ?? [])
    .map((value) => value.slug)
    .filter((slug): slug is string => typeof slug === 'string' && slug.length > 0)
    .map((slug) => ({ slug }))
}

function normalizeSeo(
  input: SanitySeo | null | undefined,
  fallbackTitle: string,
  fallbackDescription: string
) {
  return {
    title: input?.title?.trim() || fallbackTitle,
    description: input?.description?.trim() || fallbackDescription,
    imagePublicId: input?.imagePublicId?.trim(),
  }
}

function firstDefined<T>(...values: Array<T | undefined | null>) {
  for (const value of values) {
    if (typeof value === 'string' ? value.trim().length > 0 : value != null) {
      return value as T
    }
  }
  return undefined
}

function positiveNumber(value: unknown) {
  if (Array.isArray(value)) value = value[0]
  if (typeof value !== 'number' && typeof value !== 'string') return undefined
  const [n, d = '1', ...extra] = String(value).split('/')
  const result = Number(n) / Number(d)
  return !extra.length && Number.isFinite(result) && result > 0 ? result : undefined
}

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() || undefined : undefined
}

export function extractExifFields(exif: Record<string, unknown> = {}) {
  const focal = positiveNumber(exif.FocalLength)
  const iso = positiveNumber(exif.ISO ?? exif.ISOSpeedRatings ?? exif.PhotographicSensitivity)
  // APEX ShutterSpeedValue and ApertureValue are logarithmic, not seconds or f-numbers.
  const seconds = positiveNumber(exif.ExposureTime)
  const fNumber = positiveNumber(exif.FNumber)
  const date = text(exif.DateTimeOriginal)?.replace(/^(\d{4}):(\d{2}):(\d{2}) /, '$1-$2-$3T')
  return {
    camera: text(exif.Model) ?? text(exif.Make),
    lens: text(exif.LensModel) ?? text(exif.Lens),
    focalLength: focal ? `${Number(focal.toFixed(2))}mm` : undefined,
    iso: iso ? String(iso) : undefined,
    shutterSpeed: seconds
      ? seconds >= 1
        ? `${seconds}s`
        : `1/${Math.round(1 / seconds)}s`
      : undefined,
    aperture: fNumber ? `f/${fNumber}` : undefined,
    captureDate:
      date && /^\d{4}-\d{2}-\d{2}T/.test(date) && Number.isFinite(Date.parse(date))
        ? date.slice(0, 10)
        : undefined,
  }
}

function extractPalette(palette: SanityRawImage['palette']) {
  if (!palette) {
    return undefined
  }

  const swatches = ['dominant', 'vibrant', 'darkMuted', 'muted', 'lightVibrant']
  const colors = swatches
    .map((name) => palette[name]?.background)
    .filter((value): value is string => typeof value === 'string' && value.length > 0)

  return colors.length > 0 ? colors : undefined
}

function toStatus(archived: boolean | undefined): PhotoStatus {
  return archived ? 'archived' : 'published'
}

// Only expose photos after their current R2 variants have been verified.
export function verifiedDelivery(raw: SanityRawPhoto) {
  const hash = raw.image?.hash
  const delivery = raw.r2
  if (
    !hash ||
    !/^[a-f0-9]{40}$/.test(hash) ||
    !delivery ||
    !raw.category ||
    !raw.slug ||
    !/^[a-z0-9-]+$/.test(raw.category) ||
    !/^[a-z0-9-]+$/.test(raw.slug) ||
    delivery.prefix !== `frameos/photos/v1/${raw.category}/${raw.slug}/${hash}` ||
    !Array.isArray(delivery.widths) ||
    !delivery.widths.length ||
    delivery.widths.at(-1) !== raw.image?.width ||
    !delivery.widths.every((w, i, all) => Number.isSafeInteger(w) && w > (all[i - 1] ?? 0))
  )
    return undefined
  return delivery
}

function normalizeSanityPhoto(raw: SanityRawPhoto): Photo | null {
  const r2 = verifiedDelivery(raw)
  if (!raw.id || !raw.slug || !raw.image || !r2) {
    return null
  }

  const exif = extractExifFields(raw.image.exif ?? undefined)
  const camera = firstDefined<string>(raw.camera, exif.camera)
  const lens = firstDefined<string>(raw.lens, exif.lens)
  const focalLength = firstDefined<string>(raw.focalLength, exif.focalLength)
  const iso = firstDefined<string>(raw.iso, exif.iso)
  const shutterSpeed = firstDefined<string>(raw.shutterSpeed, exif.shutterSpeed)
  const aperture = firstDefined<string>(raw.aperture, exif.aperture)

  return {
    publicId: variantUrl(r2),
    slug: raw.slug,
    status: toStatus(raw.archived),
    title: raw.title?.trim() || 'Untitled frame',
    alt: raw.alt?.trim() || '',
    description: raw.description?.trim() || undefined,
    caption: raw.caption?.trim() || undefined,
    category: raw.category,
    series: raw.series,
    locationLabel: raw.locationLabel,
    captureDate: firstDefined(raw.captureDate, exif.captureDate),
    sortOrder: raw.sortOrder ?? 0,
    metadataVersion: 'v2',
    tags: publicTags(raw.tags),
    metadata: {
      width: raw.image.width ?? 0,
      height: raw.image.height ?? 0,
      format: raw.image.format ?? 'jpg',
      bytes: raw.image.bytes ?? 0,
      createdAt: raw._updatedAt ?? new Date().toISOString(),
      updatedAt: raw._updatedAt,
      camera,
      lens,
      focalLength,
      iso,
      shutterSpeed,
      aperture,
      palette: extractPalette(raw.image.palette),
    },
    image: {
      r2,
      hotspot:
        raw.image.hotspot &&
        typeof raw.image.hotspot.x === 'number' &&
        typeof raw.image.hotspot.y === 'number'
          ? { x: raw.image.hotspot.x, y: raw.image.hotspot.y }
          : undefined,
    },
  }
}

function normalizeWorldPlanet(raw: SanityRawWorld['planet']): World['planet'] {
  const photoSlug = raw?.photo?.slug?.trim()
  const horizon = typeof raw?.horizon === 'number' ? raw.horizon : undefined

  if (!photoSlug && horizon === undefined) {
    return undefined
  }

  return {
    photo: photoSlug ? { slug: photoSlug } : undefined,
    horizon,
  }
}

function normalizeSanityWorld(raw: SanityRawWorld): World | null {
  const slug = raw.slug?.trim()
  const name = raw.name?.trim()

  if (!slug || !name) {
    return null
  }

  const line = raw.line?.trim() || `Photographs collected in ${name}.`
  const mood = {
    wash: raw.mood?.wash?.trim() || '#e8edef',
    deep: raw.mood?.deep?.trim() || '#1c2830',
    accent: raw.mood?.accent?.trim() || '#5c6f78',
  }

  return {
    slug,
    name,
    line,
    description: raw.description?.trim() || undefined,
    sortOrder: raw.sortOrder ?? 100,
    status: raw.status === 'hidden' ? 'hidden' : 'active',
    heroPhoto: raw.heroPhoto?.slug ? { slug: raw.heroPhoto.slug } : undefined,
    planet: normalizeWorldPlanet(raw.planet),
    mood,
    seo: raw.seo ? normalizeSeo(raw.seo, `${name} — FrameOS`, raw.description || line) : undefined,
  }
}

function comparePhotos(left: Photo, right: Photo) {
  if (left.sortOrder !== right.sortOrder) {
    return right.sortOrder - left.sortOrder
  }

  const leftDate = left.captureDate ?? left.metadata.createdAt
  const rightDate = right.captureDate ?? right.metadata.createdAt

  if (leftDate !== rightDate) {
    return rightDate.localeCompare(leftDate)
  }

  return left.slug.localeCompare(right.slug)
}

function encodeCursor(photo: Photo) {
  return Buffer.from(
    JSON.stringify({
      sortOrder: photo.sortOrder,
      captureDate: photo.captureDate ?? photo.metadata.createdAt,
      slug: photo.slug,
    }),
    'utf8'
  ).toString('base64url')
}

function decodeCursor(cursor?: string) {
  if (!cursor) {
    return null
  }

  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as {
      sortOrder: number
      captureDate: string
      slug: string
    }

    if (!parsed.slug || typeof parsed.captureDate !== 'string') {
      return null
    }

    return parsed
  } catch {
    return null
  }
}

function matchesFilters(photo: Photo, filters: PhotoFilters) {
  return (
    (!filters.category || photo.category === filters.category) &&
    (!filters.series || photo.series === filters.series) &&
    (!filters.tag || photo.tags.includes(filters.tag))
  )
}

function paginatePhotos(photos: Photo[], filters: PhotoFilters) {
  const filtered = photos.filter((photo) => matchesFilters(photo, filters))
  const cursor = decodeCursor(filters.after)
  const startIndex = cursor
    ? filtered.findIndex(
        (photo) =>
          photo.slug === cursor.slug &&
          (photo.captureDate ?? photo.metadata.createdAt) === cursor.captureDate &&
          photo.sortOrder === cursor.sortOrder
      ) + 1
    : 0

  const offset = Math.max(startIndex, 0)
  const limit = filters.limit ?? 24
  const items = filtered.slice(offset, offset + limit)
  const last = items.at(-1)

  return {
    photos: items,
    nextCursor: filtered.length > offset + limit && last ? encodeCursor(last) : undefined,
  }
}

const photoFieldsProjection = `
  "id": _id,
  r2{prefix,widths},
  "slug": slug.current,
  archived,
  title,
  alt,
  description,
  caption,
  "category": coalesce(worldRef->slug.current, world),
  series,
  locationLabel,
  captureDate,
  sortOrder,
  tags,
  camera,
  lens,
  focalLength,
  iso,
  shutterSpeed,
  aperture,
  "image": image{
    "hash": asset->sha1hash,
    "width": asset->metadata.dimensions.width,
    "height": asset->metadata.dimensions.height,
    "format": asset->extension,
    "bytes": asset->size,
    "palette": asset->metadata.palette,
    "exif": asset->metadata.exif{Model, Make, LensModel, Lens, FocalLength, ISO, ISOSpeedRatings, PhotographicSensitivity, ExposureTime, FNumber, DateTimeOriginal},
    hotspot
  },
  _updatedAt
`

const siteSettingsQuery = defineQuery(`*[_type == "siteSettings"][0]{
  brandMark,
  title,
  description,
  location,
  email,
  socials[]{
    label,
    href
  },
  seo{
    title,
    description,
    imagePublicId
  }
}`)

const homePageQuery = defineQuery(`*[_type == "homePage"][0]{
  eyebrow,
  headline,
  intro,
  cta{
    label,
    href
  },
  featuredPhotos[]->{
    "slug": slug.current
  },
  seo{
    title,
    description,
    imagePublicId
  }
}`)

const aboutPageQuery = defineQuery(`*[_type == "aboutPage"][0]{
  headline,
  body,
  photoHighlights[]->{
    "slug": slug.current
  },
  seo{
    title,
    description,
    imagePublicId
  }
}`)

const contactPageQuery = defineQuery(`*[_type == "contactPage"][0]{
  headline,
  body,
  email,
  socials[]{
    label,
    href
  },
  seo{
    title,
    description,
    imagePublicId
  }
}`)

const worldsQuery = defineQuery(`*[_type == "world"] | order(sortOrder asc, name asc){
  "slug": slug.current,
  name,
  line,
  description,
  sortOrder,
  status,
  planet{
    horizon,
    photo->{
      "slug": slug.current
    }
  },
  heroPhoto->{
    "slug": slug.current
  },
  mood{
    wash,
    deep,
    accent
  },
  seo{
    title,
    description,
    imagePublicId
  }
}`)

const photoFilter = '_type == "photo" && (!defined(worldRef) || worldRef->status == "active")'
// Fetch bounded pages by document ID, then apply the editorial ordering once.
const batchSize = 200
const allPhotosQuery = `*[${photoFilter} && archived != true && _id > $lastId] | order(_id asc)[0...${batchSize}]{${photoFieldsProjection}}`
const changedPhotosQuery = `*[_type == "photo" && _updatedAt > $since]{${photoFieldsProjection}}`
const changedPhotoSlugsQuery = `*[_type == "photo" && _updatedAt > $since && defined(slug.current)].slug.current`
const photosBySlugsQuery = `*[${photoFilter} && slug.current in $slugs]{${photoFieldsProjection}}`
const photoBySlugQuery = `*[${photoFilter} && slug.current == $slug][0]{${photoFieldsProjection}}`

async function fetchSanityDocument<T>(query: string, params?: Record<string, unknown>) {
  if (isLocalArchiveMode()) {
    return null as T | null
  }

  const client = getSanityClient()

  if (!client) {
    throw new Error('Sanity configuration is missing.')
  }

  const startedAt = Date.now()

  try {
    const result = await client.fetch<T>(query, params ?? {})
    recordMetric('provider.sanity.latency_ms', Date.now() - startedAt, {
      provider: 'sanity',
      outcome: 'success',
    })
    return result
  } catch (error) {
    captureException(error, {
      provider: 'sanity',
      outcome: 'failure',
    })
    emitAlert('sanity.read.failed', {
      provider: 'sanity',
      query,
    })
    throw error
  }
}

const photosCache = cachedRead(async () => {
  const photos: Photo[] = []
  let lastId = ''
  for (;;) {
    const rows: SanityRawPhoto[] =
      (await fetchSanityDocument<SanityRawPhoto[]>(allPhotosQuery, { lastId })) ?? []
    for (const row of rows) {
      const photo = normalizeSanityPhoto(row)
      if (photo) photos.push(photo)
    }
    if (rows.length < batchSize) break
    const next = rows.at(-1)?.id
    if (!next || next === lastId) throw Error('Invalid Sanity photo cursor')
    lastId = next
  }
  return photos.sort(comparePhotos)
})

const worldsCache = cachedRead(async () => {
  const rows = await fetchSanityDocument<WorldsQueryResult>(worldsQuery)
  const worlds = (rows ?? [])
    .map((row) => normalizeSanityWorld(row))
    .filter((world): world is World => Boolean(world))
    .sort((left, right) => left.sortOrder - right.sortOrder || left.name.localeCompare(right.name))

  // Migration-safe: a connected dataset created before the world document type
  // was introduced keeps its existing navigation until editors publish worlds.
  const resolved = worlds.length > 0 ? worlds : fixtureWorlds
  return resolved
})

async function getAllPhotos() {
  return isLocalArchiveMode() ? fixturePhotos : photosCache.read()
}

async function getAllWorlds() {
  return isLocalArchiveMode() ? fixtureWorlds : worldsCache.read()
}

export function createSanityProvider(): SanityProvider {
  return {
    async getSiteSettings() {
      if (isLocalArchiveMode()) {
        return fixtureSiteSettings
      }

      const document = await fetchSanityDocument<SiteSettingsQueryResult>(siteSettingsQuery)

      if (!document) {
        return null
      }

      const title = document.title?.trim() || fixtureSiteSettings.title
      const description = document.description?.trim() || fixtureSiteSettings.description

      return {
        brandMark: document.brandMark?.trim() || fixtureSiteSettings.brandMark,
        title,
        description,
        location: document.location?.trim() || undefined,
        email: document.email?.trim() || undefined,
        socials:
          document.socials
            ?.filter((item): item is { label: string; href: string } =>
              Boolean(item.label && item.href)
            )
            .map((item) => ({ label: item.label, href: item.href })) ?? [],
        seo: normalizeSeo(document.seo, title, description),
      } satisfies SiteSettings
    },
    async getHomePage() {
      if (isLocalArchiveMode()) {
        return fixtureHomePage
      }

      const document = await fetchSanityDocument<SanityHomeDocument>(homePageQuery)

      if (!document) {
        return null
      }

      const fallbackTitle = document.headline?.trim() || 'Home'
      const fallbackDescription = document.intro?.trim() || 'Photography portfolio home page.'

      return {
        eyebrow: document.eyebrow?.trim() || 'Photography portfolio',
        headline: fallbackTitle,
        intro: fallbackDescription,
        featuredPhotos: mapPhotoRefs(document.featuredPhotos),
        cta:
          document.cta && document.cta.label && document.cta.href
            ? {
                label: document.cta.label,
                href: document.cta.href,
              }
            : undefined,
        seo: normalizeSeo(document.seo, fallbackTitle, fallbackDescription),
      } satisfies HomePageContent
    },
    async getAboutPage() {
      if (isLocalArchiveMode()) {
        return fixtureAboutPage
      }

      const document = await fetchSanityDocument<SanityAboutDocument>(aboutPageQuery)

      if (!document) {
        return null
      }

      const fallbackTitle = document.headline?.trim() || 'About'
      const fallbackDescription = document.body?.[0]?.trim() || 'About page.'

      return {
        headline: fallbackTitle,
        body: (document.body ?? []).filter((value): value is string => typeof value === 'string'),
        photoHighlights: mapPhotoRefs(document.photoHighlights),
        seo: normalizeSeo(document.seo, fallbackTitle, fallbackDescription),
      } satisfies AboutPageContent
    },
    async getContactPage() {
      if (isLocalArchiveMode()) {
        return fixtureContactPage
      }

      const document = await fetchSanityDocument<SanityContactDocument>(contactPageQuery)

      if (!document) {
        return null
      }

      const fallbackTitle = document.headline?.trim() || 'Contact'
      const fallbackDescription = document.body?.[0]?.trim() || 'Contact page.'

      return {
        headline: fallbackTitle,
        body: (document.body ?? []).filter((value): value is string => typeof value === 'string'),
        email: document.email?.trim(),
        socials:
          document.socials
            ?.filter((item): item is { label: string; href: string } =>
              Boolean(item.label && item.href)
            )
            .map((item) => ({
              label: item.label,
              href: item.href,
            })) ?? [],
        seo: normalizeSeo(document.seo, fallbackTitle, fallbackDescription),
      } satisfies ContactPageContent
    },
    async listWorlds() {
      return getAllWorlds()
    },
    async getWorldBySlug(slug) {
      const worlds = await getAllWorlds()
      return worlds.find((world) => world.slug === slug) ?? null
    },
    async searchPhotos(filters) {
      const photos = await getAllPhotos()
      return paginatePhotos(
        photos.filter((photo) => photo.status === 'published' && photo.alt.trim()),
        filters
      )
    },
    async getPhotosBySlugs(slugs) {
      if (!slugs.length) return []
      const photos = isLocalArchiveMode()
        ? fixturePhotos
        : ((await fetchSanityDocument<SanityRawPhoto[]>(photosBySlugsQuery, { slugs })) ?? [])
            .map(normalizeSanityPhoto)
            .filter((photo): photo is Photo => Boolean(photo))
      const bySlug = new Map(photos.map((photo) => [photo.slug, photo]))
      return slugs.flatMap((slug) => bySlug.get(slug) ?? [])
    },
    async getPhotoBySlug(slug) {
      if (isLocalArchiveMode()) {
        const photos = await getAllPhotos()
        return photos.find((photo) => photo.slug === slug) ?? null
      }

      const raw = await fetchSanityDocument<SanityRawPhoto | null>(photoBySlugQuery, { slug })
      return raw ? normalizeSanityPhoto(raw) : null
    },
    async listChangedPhotos(sinceIso) {
      // Include archived and hidden frames so their previous public paths are invalidated.
      if (!isLocalArchiveMode()) {
        const rows = await fetchSanityDocument<SanityRawPhoto[]>(changedPhotosQuery, {
          since: sinceIso,
        })
        return (rows ?? [])
          .map(normalizeSanityPhoto)
          .filter((photo): photo is Photo => Boolean(photo))
      }
      const photos = await getAllPhotos()

      return photos.filter((photo) => {
        const updatedAt = photo.metadata.updatedAt ?? photo.metadata.createdAt
        return updatedAt > sinceIso
      })
    },
    async listChangedPhotoSlugs(sinceIso) {
      if (isLocalArchiveMode()) {
        return []
      }
      const slugs = await fetchSanityDocument<unknown[]>(changedPhotoSlugsQuery, {
        since: sinceIso,
      })
      return (slugs ?? []).filter((slug): slug is string => typeof slug === 'string')
    },
    async listChangedDocuments(sinceIso) {
      if (isLocalArchiveMode()) {
        return ['siteSettings', 'homePage', 'aboutPage', 'contactPage', 'world']
      }

      const client = getSanityClient()

      if (!client) {
        return []
      }

      const rows = await client.fetch<Array<{ _type: SanityDocumentId }>>(
        `*[_type in ["siteSettings", "homePage", "aboutPage", "contactPage", "photo", "world"] && _updatedAt > $since]{
          _type
        }`,
        { since: sinceIso }
      )

      return Array.from(new Set(rows.map((row) => row._type)))
    },
    async verifyWebhook(request, bodyText) {
      const env = getServerEnv()
      const secret = env.SANITY_WEBHOOK_SECRET

      if (!secret) {
        return {
          ok: false,
          reason: 'Missing Sanity webhook secret.',
        }
      }

      const signature =
        request.headers.get(SIGNATURE_HEADER_NAME) ?? request.headers.get('x-sanity-signature')

      if (!signature) {
        return {
          ok: false,
          reason: 'Missing Sanity signature header.',
        }
      }

      const valid = await isValidSignature(bodyText, signature, secret)

      if (!valid) {
        return {
          ok: false,
          reason: 'Invalid Sanity webhook signature.',
        }
      }

      const payload = JSON.parse(bodyText) as Record<string, unknown>
      const documentType =
        payload._type ?? payload.documentType ?? payload.documentId ?? payload.type

      const documentId =
        documentType === 'siteSettings' ||
        documentType === 'homePage' ||
        documentType === 'aboutPage' ||
        documentType === 'contactPage' ||
        documentType === 'photo' ||
        documentType === 'world'
          ? documentType
          : undefined

      if (!documentId) {
        logWarn('sanity.webhook.unknown-document', { payload })
      }

      return {
        ok: true,
        documentId,
        idempotencyKey:
          request.headers.get('idempotency-key') ??
          request.headers.get('Idempotency-Key') ??
          undefined,
        updatedAt:
          typeof payload._updatedAt === 'string' ? payload._updatedAt : new Date().toISOString(),
      }
    },
  }
}
