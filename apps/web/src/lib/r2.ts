import type { PhotoImageHints } from '@/types/photo'

export type Delivery = NonNullable<PhotoImageHints['r2']>
export const CDN_ORIGIN = 'https://cdn.osnaren.com'

export function variantUrl(delivery: Delivery, preferredWidth = Infinity) {
  const { prefix, widths } = delivery
  const width = widths.find((w) => w >= preferredWidth) ?? widths.at(-1)
  return `${CDN_ORIGIN}/${prefix}/w${width}.webp?v=1`
}
