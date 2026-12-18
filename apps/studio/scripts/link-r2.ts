import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {getCliClient} from 'sanity/cli'

type Receipt = {id: string; asset: string; prefix: string; widths: number[]}
type PhotoRow = {
  _id: string
  _rev: string
  asset: string
  world: string
  slug: string
  hash: string
  width: number
  r2?: Pick<Receipt, 'prefix' | 'widths'>
}

async function main() {
  const dir = process.env.FRAMEOS_EXPORTS
  if (!dir) throw Error('Set FRAMEOS_EXPORTS to the verified sync folder')
  const entries: Receipt[] = JSON.parse(readFileSync(join(dir, 'verified-r2.json'), 'utf8'))
  const client = getCliClient({apiVersion: '2025-02-19'}).withConfig({
    useCdn: false,
    perspective: 'raw',
  })
  const rows = await client.fetch<PhotoRow[]>(
    `*[_type=="photo" && _id in $ids && (_id in path("drafts.**") || (archived!=true && worldRef->status=="active"))]{
 _id,_rev,r2,"asset":image.asset._ref,"world":worldRef->slug.current,"slug":slug.current,
 "hash":image.asset->sha1hash,"width":image.asset->metadata.dimensions.width}`,
    {ids: entries.flatMap((e) => [e.id, 'drafts.' + e.id])},
  )
  const byId = new Map(rows.map((row) => [row._id, row]))
  const tx = client.transaction()
  let count = 0
  for (const {id, asset, prefix, widths} of entries) {
    const doc = byId.get(id)
    if (
      !doc ||
      byId.has('drafts.' + id) ||
      doc.asset !== asset ||
      prefix !== `frameos/photos/v1/${doc.world}/${doc.slug}/${doc.hash}` ||
      widths.at(-1) !== doc.width ||
      !widths.every((w, i) => Number.isInteger(w) && w > (widths[i - 1] ?? 0))
    )
      throw Error('Stale receipt or draft for ' + id)
    if (doc.r2?.prefix === prefix && String(doc.r2.widths) === String(widths)) continue
    tx.patch(id, (p) => p.ifRevisionId(doc._rev).set({r2: {_type: 'object', prefix, widths}}))
    count++
  }
  console.log('Photos requiring CDN updates', count)
  if (count && process.argv.includes('--apply'))
    console.log('Applied', (await tx.commit()).transactionId)
}
main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Failed to link CDN')
  process.exitCode = 1
})
