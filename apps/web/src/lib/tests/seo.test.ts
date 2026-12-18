import { describe, expect, it } from 'vitest'

import { curatedPhotos } from '@/content/worlds'
import { variantUrl } from '@/lib/r2'
import {
  DEFAULT_SHARE_IMAGE,
  buildSeoHead,
  collectionPageJsonLd,
  getPhotoFullImage,
  getPhotoShareImage,
  photographJsonLd,
} from '@/lib/seo'

const ORIGIN = 'https://frameos.example'
const sea =
  'https://cdn.osnaren.com/frameos/photos/v1/wander/the-sea/e48b9087f5ce3d9a97c6071685f078e3a164a1a5'

function photo(slug: string) {
  const found = curatedPhotos.find((entry) => entry.slug === slug)
  if (!found) {
    throw new Error(`fixture photo ${slug} missing`)
  }
  return found
}

function metaContent(head: ReturnType<typeof buildSeoHead>, key: string) {
  const entry = head.meta.find((item) => item.property === key || item.name === key)
  return entry?.content
}

describe('R2 image metadata', () => {
  it('keeps the natural aspect ratio of share variants', () => {
    expect(getPhotoShareImage(photo('the-sea'), ORIGIN)).toEqual({
      url: `${sea}/w1600.webp?v=1`,
      width: 1600,
      height: 901,
      type: 'image/webp',
      alt: photo('the-sea').alt,
    })
  })
  it('fails closed without a verified delivery record', () => {
    const missing = { ...photo('the-sea'), image: undefined }
    expect(getPhotoShareImage(missing, ORIGIN)).toBeNull()
    expect(getPhotoFullImage(missing, ORIGIN)).toBeNull()
  })
  it.each(curatedPhotos.filter((entry) => entry.status === 'published'))(
    'uses R2 for $slug',
    (entry) => {
      const r2 = entry.image?.r2
      if (!r2) throw Error('Missing receipt')
      expect(getPhotoFullImage(entry, ORIGIN)?.url).toBe(variantUrl(r2))
      expect(getPhotoShareImage(entry, ORIGIN)?.url).toMatch(
        /^https:\/\/cdn\.osnaren\.com\/frameos\//
      )
      expect(r2.widths.at(-1)).toBe(entry.metadata.width)
    }
  )
})

describe('buildSeoHead', () => {
  const canonicalUrl = `${ORIGIN}/photos/the-sea`

  it('emits canonical, Open Graph, and Twitter tags from one input', () => {
    const head = buildSeoHead({
      title: 'Where the Sea Keeps Going — FrameOS',
      description: '  The horizon does most of the work.  ',
      canonicalUrl,
      type: 'article',
      image: getPhotoShareImage(photo('the-sea'), ORIGIN),
    })

    expect(head.links).toEqual([{ rel: 'canonical', href: canonicalUrl }])
    expect(head.meta[0]).toEqual({ title: 'Where the Sea Keeps Going — FrameOS' })
    expect(metaContent(head, 'description')).toBe('The horizon does most of the work.')
    expect(metaContent(head, 'og:type')).toBe('article')
    expect(metaContent(head, 'og:site_name')).toBe('FrameOS')
    expect(metaContent(head, 'og:url')).toBe(canonicalUrl)
    expect(metaContent(head, 'og:image')).toBe(`${sea}/w1600.webp?v=1`)
    expect(metaContent(head, 'og:image:width')).toBe('1600')
    expect(metaContent(head, 'twitter:card')).toBe('summary_large_image')
    expect(metaContent(head, 'twitter:image')).toBe(`${sea}/w1600.webp?v=1`)
    expect(metaContent(head, 'robots')).toBeUndefined()
  })

  it('falls back to the default card on R2', () => {
    const head = buildSeoHead({ title: 'Signal', description: 'Hi', canonicalUrl: `${ORIGIN}/x` })

    expect(metaContent(head, 'og:image')).toBe(DEFAULT_SHARE_IMAGE.path)
    expect(metaContent(head, 'og:image:height')).toBe('630')
    expect(metaContent(head, 'og:type')).toBe('website')
  })

  it('passes robots and JSON-LD through', () => {
    const head = buildSeoHead({
      title: 't',
      description: 'd',
      canonicalUrl,
      robots: 'noindex,follow',
      jsonLd: [{ '@type': 'Thing' }],
    })

    expect(metaContent(head, 'robots')).toBe('noindex,follow')
    expect(head.meta).toContainEqual({ 'script:ld+json': { '@type': 'Thing' } })
  })
})

describe('structured data', () => {
  it('describes a photo as a Photograph with its full-size ImageObject', () => {
    const data = photographJsonLd({
      canonicalUrl: `${ORIGIN}/photos/the-sea`,
      photo: photo('the-sea'),
      world: { slug: 'wander', name: 'Wander' },
    })

    expect(data).toMatchObject({
      '@type': 'Photograph',
      url: `${ORIGIN}/photos/the-sea`,
      name: 'Where the Sea Keeps Going',
      image: {
        '@type': 'ImageObject',
        contentUrl: `${sea}/w2048.webp?v=1`,
        width: 2048,
        height: 1153,
      },
      isPartOf: { '@type': 'CollectionPage', '@id': `${ORIGIN}/worlds/wander` },
    })
  })

  it('lists collection photos in order', () => {
    const data = collectionPageJsonLd({
      canonicalUrl: `${ORIGIN}/worlds/wander`,
      name: 'Wander',
      description: 'd',
      photos: [photo('the-sea'), photo('the-waterfall')],
    }) as { mainEntity: { numberOfItems: number; itemListElement: Array<{ url: string }> } }

    expect(data.mainEntity.numberOfItems).toBe(2)
    expect(data.mainEntity.itemListElement[1].url).toBe(`${ORIGIN}/photos/the-waterfall`)
  })
})
