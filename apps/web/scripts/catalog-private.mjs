import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import exifr from 'exifr'
import sharp from 'sharp'
const root = process.argv[2]
if (!root || !path.isAbsolute(root)) throw Error('Supply an absolute private review directory')
const webRoot = path.resolve(import.meta.dirname, '..')
const repoRoot = path.resolve(webRoot, '../..')
// Inside means the repository itself or anything below it; a sibling such as
// `frameos-private` is outside. Compared case-insensitively for Windows paths.
const fromRepo = path.relative(repoRoot.toLowerCase(), path.resolve(root).toLowerCase())
const outside =
  fromRepo === '..' || fromRepo.startsWith('..' + path.sep) || path.isAbsolute(fromRepo)
if (!outside) {
  throw Error('Private reviews must live outside the repository')
}
async function difference(seed, original) {
  // Diagnostic only. Similar frames can have very different capture settings.
  const sample = (input) =>
    sharp(input)
      .rotate()
      .resize(128, 128, { fit: 'fill' })
      .removeAlpha()
      .toColourspace('srgb')
      .raw()
      .toBuffer()
  const [a, b] = await Promise.all([sample(seed), sample(original)])
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i])
  return Number((sum / a.length).toFixed(3))
}
const read = (name) => JSON.parse(fs.readFileSync(path.join(root, name), 'utf8'))
const q =
  '*[_type=="photo"]{_id,"slug":slug.current,"asset":image.asset._ref,"world":worldRef->slug.current,title,alt,camera,lens,focalLength,iso,aperture,shutterSpeed,captureDate,locationLabel,r2{prefix,widths}}'
// A private dataset needs a read token (SANITY_API_TOKEN, as the web app uses);
// a public one works without it.
const token = process.env.SANITY_API_TOKEN
const response = await fetch(
  'https://1tyt8kvt.api.sanity.io/v2025-02-19/data/query/production?query=' + encodeURIComponent(q),
  token ? { headers: { Authorization: `Bearer ${token}` } } : undefined
)
if (!response.ok)
  throw Error(
    `Sanity query failed (${response.status})${token ? '' : '. Set SANITY_API_TOKEN for a private dataset'}`
  )
const data = await response.json()
if (!data.result?.length || data.result.some((doc) => !/^[a-z0-9][a-z0-9-]*$/.test(doc.slug)))
  throw Error(
    `Invalid or missing photo list${token ? '' : '. Set SANITY_API_TOKEN for a private dataset'}`
  )
const docs = new Map(data.result.map((d) => [d.slug, d]))
if (docs.size !== data.result.length) throw Error('Duplicate Sanity slugs')
const selections = new Map(
  (fs.existsSync(path.join(root, 'selected.json')) ? read('selected.json') : []).map((item) => [
    item.slug,
    item,
  ])
)
for (const [slug] of selections) if (!docs.has(slug)) docs.set(slug, null)
for (const file of fs.readdirSync(path.join(root, 'reviews'))) {
  if (/^[a-z0-9][a-z0-9-]*\.json$/.test(file) && !docs.has(file.slice(0, -5)))
    docs.set(file.slice(0, -5), null)
}
const recipes = new Map(
  (fs.existsSync(path.join(root, 'edits/recipes.json')) ? read('edits/recipes.json') : []).map(
    (item) => [item.slug, item]
  )
)
const entries = []
for (const [slug, doc] of docs) {
  const review = fs.existsSync(path.join(root, 'reviews', slug + '.json'))
    ? read('reviews/' + slug + '.json')
    : null
  if (review && review.slug !== slug) throw Error(`Review filename mismatch for ${slug}`)
  const entry = {
    slug,
    sanity: doc,
    selection: selections.get(slug),
    review,
    edit: recipes.get(slug),
  }
  if (doc?.r2?.widths)
    entry.delivery = doc.r2.widths.map(
      (w) => `https://cdn.osnaren.com/${doc.r2.prefix}/w${w}.webp?v=1`
    )
  const seed = path.join(root, 'seeds', slug + '.webp')
  if (
    doc?.asset &&
    fs.existsSync(seed) &&
    doc.asset.includes(createHash('sha1').update(fs.readFileSync(seed)).digest('hex'))
  )
    entry.seed = seed
  if (review?.originalFilename && review.status === 'confirmed') {
    const file = path.join(root, path.basename(review.localFilename ?? review.originalFilename))
    if (fs.existsSync(file)) {
      const b = fs.readFileSync(file)
      const m = await sharp(b).metadata()
      entry.source = {
        file,
        sha256: createHash('sha256').update(b).digest('hex'),
        bytes: b.length,
        meanAbsolutePixelDifference: entry.seed ? await difference(entry.seed, b) : undefined,
        width: m.width,
        height: m.height,
        exif: await exifr.parse(b, {
          tiff: true,
          exif: true,
          gps: true,
          iptc: true,
          xmp: true,
          mergeOutput: false,
        }),
        // The camera's own wall-clock time and offset, as raw strings: exifr's Date
        // objects follow this machine's time zone, which can shift the day.
        localTime: await exifr.parse(b, {
          pick: ['DateTimeOriginal', 'OffsetTimeOriginal'],
          reviveValues: false,
        }),
      }
    }
  }
  entries.push(entry)
}
const out = path.join(root, 'catalog.json')
fs.writeFileSync(out + '.tmp', JSON.stringify(entries, null, 2))
fs.renameSync(out + '.tmp', out)
console.log(
  entries.length,
  'entries',
  entries.filter((e) => e.seed).length,
  'seeds',
  entries.filter((e) => e.source).length,
  'originals'
)
