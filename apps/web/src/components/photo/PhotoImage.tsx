import { buildPlaceholderStyle } from '@/lib/image-placeholder'
import {
  getImagePresetDefinition,
  type ImagePreset,
  type SanityImageHotspot,
} from '@/lib/image-policy'
import { resolvePhotoSources } from '@/lib/photo-sources'
import { cn } from '@/lib/utils'

import type { PhotoImageHints } from '@/types/photo'
import type { CSSProperties } from 'react'

export interface PhotoImageProps {
  r2?: PhotoImageHints['r2']
  alt: string
  preset: ImagePreset
  className?: string
  sizes?: string
  /** The page's LCP image: fetched eagerly at high priority. Everything else lazy-loads. */
  priority?: boolean
  intrinsicWidth?: number
  intrinsicHeight?: number
  /** Measured palette (`Photo.metadata.palette`), dominant first — the colour field under the preview. */
  palette?: readonly string[]
  /** Editor-set focal point from Sanity's asset metadata (`Photo.image.hotspot`). */
  hotspot?: SanityImageHotspot
  style?: CSSProperties
}

/**
 * Marks the image once its pixels are decoded, so CSS can let it "develop"
 * (resolve from soft to sharp, like a focus pull) over its own placeholder.
 * Images that were already complete — server-rendered and loaded before
 * hydration, or straight from cache — are marked `instant` and don't animate.
 */
function trackImageLoad(image: HTMLImageElement | null) {
  if (!image) {
    return
  }

  if (image.complete && image.naturalWidth > 0) {
    image.dataset.loaded = 'instant'
    return
  }

  let cancelled = false
  const reveal = () => {
    if (!cancelled) {
      image.dataset.loaded = 'develop'
    }
  }
  const handleLoad = () => {
    // decode() resolves once the bitmap is ready to paint, so the animation
    // never starts on a frame that is still blank.
    void image.decode().then(reveal, reveal)
  }
  const handleError = () => {
    const fallback =
      image.dataset.fallback === image.currentSrc ? image.dataset.alternate : image.dataset.fallback
    if (fallback && !image.dataset.retried) {
      image.dataset.retried = 'true'
      image.removeAttribute('srcset')
      image.src = fallback
      return
    }
    image.dataset.loaded = 'error'
  }

  image.addEventListener('load', handleLoad, { once: true })
  image.addEventListener('error', handleError)
  if (image.complete && !image.naturalWidth) handleError()

  return () => {
    cancelled = true
    image.removeEventListener('load', handleLoad)
    image.removeEventListener('error', handleError)
  }
}

// Whole-frame WebPs are cropped by CSS around the Studio focal point.
export function PhotoImage({
  r2,
  alt,
  preset,
  className,
  sizes,
  priority = false,
  intrinsicWidth,
  intrinsicHeight,
  palette,
  hotspot,
  style,
}: PhotoImageProps) {
  const presetDefinition = getImagePresetDefinition(preset)
  const cropped = presetDefinition.fit === 'crop'
  const width = cropped ? presetDefinition.width : intrinsicWidth || undefined
  const height = cropped ? presetDefinition.height : intrinsicHeight || undefined
  const aspectRatio = width && height ? `${width} / ${height}` : presetDefinition.aspectRatio
  const placeholder = buildPlaceholderStyle({ palette })
  const objectPosition = hotspot && cropped ? `${hotspot.x * 100}% ${hotspot.y * 100}%` : undefined
  const sources = resolvePhotoSources({ preset, r2 })

  if (!sources) {
    return (
      <div
        aria-hidden="true"
        className={cn('photo-image', className)}
        style={{ aspectRatio, objectPosition, ...placeholder, ...style }}
      />
    )
  }

  return (
    <img
      // A new element per source, so a reused component never shows the
      // previous photo (or skips the develop) while the next one loads.
      key={sources.src}
      ref={trackImageLoad}
      alt={alt}
      className={cn('photo-image', className)}
      data-fallback={sources.fallback}
      data-alternate={sources.alternate}
      src={sources.src}
      srcSet={sources.srcSet}
      sizes={sizes ?? presetDefinition.sizes}
      width={width}
      height={height}
      loading={priority ? 'eager' : 'lazy'}
      decoding={priority ? 'auto' : 'async'}
      fetchPriority={priority ? 'high' : undefined}
      draggable={false}
      style={{ aspectRatio, objectPosition, ...placeholder, ...style }}
    />
  )
}
