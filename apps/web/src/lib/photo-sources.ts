import { getImagePresetDefinition, type ImagePreset } from '@/lib/image-policy'
import { variantUrl, type Delivery } from '@/lib/r2'

export interface PhotoSources {
  fallback?: string
  alternate?: string
  src: string
  srcSet: string
}

// Never use publicId as a URL. Only a validated R2 receipt may supply photo bytes.
export function resolvePhotoSources(options: {
  r2?: Delivery
  preset: ImagePreset
}): PhotoSources | null {
  const { r2, preset } = options
  if (!r2?.widths.length) return null
  const src = variantUrl(r2, getImagePresetDefinition(preset).width)
  return {
    src,
    srcSet: r2.widths.map((w) => `${variantUrl(r2, w)} ${w}w`).join(', '),
    fallback: r2.widths.length > 1 ? variantUrl(r2, 768) : undefined,
    alternate: variantUrl(r2, 768) === variantUrl(r2, 0) ? variantUrl(r2) : variantUrl(r2, 0),
  }
}

const warmed = new Set<string>()

/**
 * Asks the browser to fetch the candidate it would pick for `sizes`, at idle
 * priority, so paging to a neighbour shows a sharp photo immediately. Safe to
 * call repeatedly; each source/size pair is only requested once per session.
 */
export function preloadPhoto(sources: PhotoSources | null, sizes: string) {
  if (!sources || typeof window === 'undefined') {
    return
  }

  const key = `${sources.src}|${sizes}`
  if (warmed.has(key)) {
    return
  }
  warmed.add(key)

  const image = new Image()
  image.decoding = 'async'
  image.fetchPriority = 'low'
  image.sizes = sizes
  image.srcset = sources.srcSet
  image.src = sources.src
}
