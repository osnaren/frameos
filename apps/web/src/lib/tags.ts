/**
 * Tags editors use to steer the site rather than describe a photo (e.g. the
 * seed marks each world's cover with `hero`). They stay in the CMS but never
 * show as public tags, filters or facets.
 */
const INTERNAL_TAGS = new Set(['hero'])

export function publicTags(tags: readonly unknown[] | null | undefined): string[] {
  if (!Array.isArray(tags)) return []
  const seen = new Set<string>()
  for (const tag of tags) {
    if (typeof tag !== 'string') continue
    const value = tag.trim()
    if (!value || INTERNAL_TAGS.has(value.toLowerCase())) continue
    seen.add(value)
  }
  return [...seen]
}
