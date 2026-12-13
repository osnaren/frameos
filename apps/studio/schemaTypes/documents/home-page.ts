import {defineField, defineType} from 'sanity'

export const homePageType = defineType({
  name: 'homePage',
  title: 'Home page',
  type: 'document',
  fields: [
    defineField({
      name: 'eyebrow',
      type: 'string',
      validation: (rule) => rule.required(),
    }),
    defineField({
      name: 'headline',
      type: 'text',
      rows: 3,
      validation: (rule) => rule.required(),
    }),
    defineField({
      name: 'intro',
      type: 'text',
      rows: 4,
      validation: (rule) => rule.required(),
    }),
    defineField({
      name: 'featuredPhotos',
      type: 'array',
      of: [
        {
          type: 'reference',
          to: [{type: 'photo'}],
          options: {filter: 'archived != true && worldRef->status == "active"'},
        },
      ],
      validation: (rule) => rule.required().min(1).max(6).unique(),
    }),
    defineField({
      name: 'cta',
      type: 'cta',
    }),
    defineField({
      name: 'seo',
      type: 'seo',
      validation: (rule) => rule.required(),
    }),
  ],
})
