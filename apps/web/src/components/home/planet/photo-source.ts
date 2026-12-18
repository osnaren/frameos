import { variantUrl } from '@/lib/r2'

import type { Photo } from '@/types/photo'
import type { CSSProperties } from 'react'

export function photoTextureUrl(photo: Photo, width: number) {
  if (!photo.image?.r2) throw Error('Missing planet image receipt')
  return variantUrl(photo.image.r2, width)
}

/** A soft palette disc that stands in for the planet until it has been painted. */
export function planetPlaceholderStyle(photo: Photo): CSSProperties {
  const palette = photo.metadata.palette ?? []
  const core = palette.at(1) ?? palette.at(0) ?? '#b9b2a4'
  const rim = palette.at(3) ?? palette.at(2) ?? palette.at(0) ?? '#d9d3c7'
  return {
    background: `radial-gradient(circle at 50% 50%, ${core} 0%, ${core} 22%, ${rim} 70%)`,
  }
}
