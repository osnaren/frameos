import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {join, basename} from 'node:path'
import {getCliClient} from 'sanity/cli'

type Capture = {
  ISO?: number
  ExposureTime?: number
  FNumber?: number
  FocalLength?: number
  LensModel?: string
  DateTimeOriginal?: string
  OffsetTimeOriginal?: string
}
type Entry = {
  slug: string
  sanity?: {_id: string; asset: string}
  review?: {status: string; googlePhotosUrl?: string; info?: {iso?: number}}
  source?: {
    file: string
    sha256: string
    exif?: {ifd0?: {Model?: string; Make?: string}; exif?: Capture}
    /** Raw EXIF strings, e.g. "2024:03:05 23:30:00" and "+05:30" (newer catalogs only). */
    localTime?: {DateTimeOriginal?: unknown; OffsetTimeOriginal?: unknown}
  }
}

/**
 * The capture time as the camera recorded it, with its own offset, e.g.
 * "2024-03-05T23:30:00+05:30". Built from the raw EXIF strings so the day
 * never shifts with the time zone of the machine that made the catalog.
 */
function localCaptureDate(local: NonNullable<Entry['source']>['localTime']) {
  const date =
    typeof local?.DateTimeOriginal === 'string'
      ? local.DateTimeOriginal.trim().match(/^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})$/)
      : null
  const offset =
    typeof local?.OffsetTimeOriginal === 'string' ? local.OffsetTimeOriginal.trim() : ''
  if (!date || !/^[+-]\d{2}:\d{2}$/.test(offset)) return undefined
  const [, year, month, day, hour, minute, second] = date
  const value = `${year}-${month}-${day}T${hour}:${minute}:${second}${offset}`
  return Number.isFinite(Date.parse(value)) ? value : undefined
}

function captureFields(source: NonNullable<Entry['source']>, locationLabel?: string) {
  const {ifd0, exif} = source.exif ?? {}
  const camera = [ifd0?.Make, ifd0?.Model]
    .filter(Boolean)
    .join(' ')
    .replace(/^samsung /i, 'Samsung ')
  const result: Record<string, string> = {}
  if (camera) result.camera = camera
  if (locationLabel?.trim()) result.locationLabel = locationLabel.trim()
  if (!exif) return result
  if (exif.LensModel) result.lens = exif.LensModel
  if (exif.ISO && Number.isInteger(exif.ISO) && exif.ISO > 0) result.iso = String(exif.ISO)
  if (exif.FNumber && exif.FNumber > 0) result.aperture = `f/${exif.FNumber}`
  if (exif.FocalLength && exif.FocalLength > 0) result.focalLength = `${exif.FocalLength}mm`
  const seconds = exif.ExposureTime
  if (seconds && seconds > 0)
    result.shutterSpeed = seconds < 0.5 ? `1/${Math.round(1 / seconds)}s` : `${seconds}s`
  // Only from the raw strings: exif.DateTimeOriginal was revived in the
  // catalog machine's time zone and turned into UTC text, which can move the day.
  const captureDate = localCaptureDate(source.localTime)
  if (captureDate) result.captureDate = captureDate
  return result
}

const correctDates = process.argv.includes('--correct-dates')

async function main() {
  const root = process.env.FRAMEOS_REVIEW_DIR
  if (!root) throw Error('Set FRAMEOS_REVIEW_DIR to the private catalog directory')
  const entries: Entry[] = JSON.parse(readFileSync(join(root, 'catalog.json'), 'utf8'))
  // Explicit selection. Only the public place name is taken from the reviewer's input.
  const selected: Record<string, string | null> = JSON.parse(
    readFileSync(join(root, 'backfill.json'), 'utf8'),
  )
  const client = getCliClient({apiVersion: '2025-02-19'}).withConfig({
    useCdn: false,
    perspective: 'raw',
  })
  const tx = client.transaction()
  let count = 0
  for (const [slug, place] of Object.entries(selected)) {
    const item = entries.find((entry) => entry.slug === slug)
    if (
      !item?.source ||
      !item.sanity ||
      item.review?.status !== 'confirmed' ||
      !item.review.googlePhotosUrl
    )
      throw Error(`Missing evidence for ${slug}`)
    const {source, sanity, review} = item
    const hash = createHash('sha256')
      .update(readFileSync(join(root, basename(source.file))))
      .digest('hex')
    if (hash !== source.sha256) throw Error(`Source changed for ${slug}`)
    const fields = captureFields(source, place ?? undefined)
    if (review.info?.iso && fields.iso && Number(fields.iso) !== Number(review.info.iso))
      throw Error(`Conflicting ISO for ${slug}`)
    const [doc, draft] = await client.getDocuments([sanity._id, 'drafts.' + sanity._id])
    if (
      !doc ||
      draft ||
      doc._type !== 'photo' ||
      doc.archived ||
      doc.slug?.current !== slug ||
      doc.image?.asset?._ref !== sanity.asset
    )
      throw Error(`Review current document and drafts for ${slug}`)
    if (!source.localTime && source.exif?.exif?.DateTimeOriginal)
      console.warn(`${slug}: re-run catalog-private to read its capture date safely`)
    // --correct-dates replaces a capture date stored by older runs, which could
    // be a day off; every other field is still only filled when missing.
    const correctedDate =
      correctDates &&
      fields.captureDate &&
      doc.captureDate != null &&
      doc.captureDate !== fields.captureDate
        ? fields.captureDate
        : undefined
    for (const key of Object.keys(fields)) if (doc[key] != null) delete fields[key]
    if (!Object.keys(fields).length && !correctedDate) continue
    tx.patch(doc._id, (patch) => {
      const guarded = patch.ifRevisionId(doc._rev).setIfMissing(fields)
      return correctedDate ? guarded.set({captureDate: correctedDate}) : guarded
    })
    count++
    console.log(
      slug,
      fields,
      correctedDate ? `captureDate ${doc.captureDate} -> ${correctedDate}` : '',
    )
  }
  if (count && process.argv.includes('--apply'))
    console.log('Applied', count, (await tx.commit()).transactionId)
  else console.log('Pending', count)
}
main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Failed to import metadata')
  process.exitCode = 1
})
