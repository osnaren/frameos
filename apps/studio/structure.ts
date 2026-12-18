import type {StructureResolver} from 'sanity/structure'

/**
 * Documents that exist exactly once. Pinned to a single fixed node in the
 * desk structure (no "create new" duplicates) and stripped of the
 * delete/duplicate actions in sanity.config.ts so there is always exactly
 * one of each.
 */
export const SINGLETON_TYPES = ['siteSettings', 'homePage', 'aboutPage', 'contactPage'] as const

export function isSingletonType(schemaType: string) {
  return (SINGLETON_TYPES as readonly string[]).includes(schemaType)
}

export const structure: StructureResolver = (S) =>
  S.list()
    .title('Content')
    .items([
      S.listItem()
        .title('Site settings')
        .id('siteSettings')
        .child(S.document().schemaType('siteSettings').documentId('siteSettings')),
      S.listItem()
        .title('Home page')
        .id('homePage')
        .child(S.document().schemaType('homePage').documentId('homePage')),
      S.listItem()
        .title('About page')
        .id('aboutPage')
        .child(S.document().schemaType('aboutPage').documentId('aboutPage')),
      S.listItem()
        .title('Contact page')
        .id('contactPage')
        .child(S.document().schemaType('contactPage').documentId('contactPage')),
      S.divider(),
      S.listItem()
        .title('Worlds')
        .schemaType('world')
        .child(
          S.documentTypeList('world')
            .title('Worlds')
            .defaultOrdering([{field: 'sortOrder', direction: 'asc'}]),
        ),
      S.listItem()
        .title('Photos')
        .schemaType('photo')
        .child(S.documentTypeList('photo').title('Photos')),
      S.divider(),
      S.listItem()
        .id('needsReview')
        .title('Photos needing review')
        .child(
          S.documentList()
            .title('Photos needing review')
            .schemaType('photo')
            .filter(
              '_type == "photo" && archived != true && (!defined(worldRef) || !defined(image.asset) || !defined(slug.current) || !defined(alt) || alt == "")',
            ),
        ),
      S.listItem()
        .id('archivedPhotos')
        .title('Archived photos')
        .child(
          S.documentList()
            .title('Archived photos')
            .schemaType('photo')
            .filter('_type == "photo" && archived == true'),
        ),
      ...S.documentTypeListItems().filter(
        (item) =>
          !isSingletonType(item.getId() ?? '') && !['world', 'photo'].includes(item.getId() ?? ''),
      ),
    ])
