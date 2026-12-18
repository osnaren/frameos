/** Publish only sanitized, verified WebPs from active Sanity photos. Dry run by default. */
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readFile, writeFile, mkdtemp, rm, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { createClient } from '@sanity/client'

const bucket = 'osnaren'
const origin = 'https://cdn.osnaren.com'
const apply = process.argv.includes('--apply')
const wrangler = process.env.WRANGLER_JS
// A private dataset needs a read token (SANITY_API_TOKEN, as the web app uses);
// a public one works without it.
const token = process.env.SANITY_API_TOKEN
const client = createClient({
  projectId: '1tyt8kvt',
  dataset: 'production',
  apiVersion: '2025-02-19',
  useCdn: false,
  perspective: 'published',
  ...(token ? { token } : {}),
})
const rows =
  await client.fetch(`*[_type=="photo" && archived!=true && worldRef->status=="active"]|order(_id){
  _id,"slug":slug.current,"world":worldRef->slug.current,"asset":image.asset->{_id,sha1hash,extension,"width":metadata.dimensions.width}
}`)
if (!rows.length)
  throw Error(
    `Empty Sanity selection${token ? '' : '. Set SANITY_API_TOKEN for a private dataset'}`
  )
const digest = (b, algorithm = 'sha256') => createHash(algorithm).update(b).digest('hex')
const seeds = new Map()
async function index(dir) {
  for (const f of await readdir(dir, { withFileTypes: true })) {
    if (f.isFile() && f.name.endsWith('.webp')) {
      const file = join(dir, f.name)
      seeds.set(digest(await readFile(file), 'sha1'), file)
    }
  }
}
if (process.env.FRAMEOS_EXPORTS) await index(process.env.FRAMEOS_EXPORTS)
const receipt = []
for (const { slug, world, asset, _id } of rows) {
  if (
    ![slug, world].every((s) => typeof s === 'string' && /^[a-z0-9][a-z0-9-]*$/.test(s)) ||
    !/^[a-f0-9]{40}$/.test(asset?.sha1hash) ||
    !Number.isSafeInteger(asset.width) ||
    asset.width <= 0 ||
    asset.extension !== 'webp'
  )
    throw Error('Check asset ' + _id)
  const prefix = `frameos/photos/v1/${world}/${slug}/${asset.sha1hash}`
  const widths = [320, 480, 768, 1024, 1600].filter((w) => w < asset.width).concat(asset.width)
  receipt.push({ id: _id, asset: asset._id, prefix, widths })
  console.log(prefix, widths.join(','))
}
if (apply) await publish()

async function publish() {
  if (!wrangler || !process.env.FRAMEOS_EXPORTS) throw Error('Set WRANGLER_JS and FRAMEOS_EXPORTS')
  const temp = await mkdtemp(join(tmpdir(), 'frameos-'))
  const run = promisify(execFile)
  const tasks = []
  async function retry(operation) {
    for (let attempt = 1; ; attempt++) {
      try {
        return await operation()
      } catch (error) {
        if (attempt >= 4) throw error
        await new Promise((resolve) => setTimeout(resolve, attempt * 1200))
      }
    }
  }
  async function get(url) {
    return retry(async () => {
      const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(30000) })
      if (r.status === 404) return null
      if (!r.ok) throw Error(url + ' HTTP ' + r.status)
      return Buffer.from(await r.arrayBuffer())
    })
  }
  async function upload(key, bytes) {
    const url = origin + '/' + key
    const existing = await get(url + '?check=' + Date.now())
    if (existing && !existing.equals(bytes)) throw Error('Existing key differs ' + key)
    if (!existing) {
      const file = join(temp, digest(Buffer.from(key)) + '.webp')
      await writeFile(file, bytes)
      await retry(() =>
        run(
          process.execPath,
          [
            wrangler,
            'r2',
            'object',
            'put',
            bucket + '/' + key,
            '--remote',
            '--file',
            file,
            '--content-type',
            'image/webp',
            '--cache-control',
            'public, max-age=31536000, immutable',
          ],
          {
            env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: '3a55b5eea3419949ffb67ad9755cee64' },
            windowsHide: true,
          }
        )
      )
    }
    // Check exactly the public URL emitted by the app, separately from the existence probe.
    const readback = await get(url + '?v=1')
    if (!readback?.equals(bytes)) throw Error('CDN verification failed ' + key)
    console.log('Verified', key)
  }
  try {
    for (const [i, { asset }] of rows.entries()) {
      const { prefix, widths } = receipt[i]
      const source = seeds.get(asset.sha1hash)
      const bytes = source
        ? await readFile(source)
        : await get(origin + '/' + prefix + '/w' + asset.width + '.webp?v=1')
      if (!bytes || digest(bytes, 'sha1') !== asset.sha1hash)
        throw Error('Supply exact export in FRAMEOS_EXPORTS for ' + prefix)
      const meta = await sharp(bytes).metadata()
      if (
        meta.exif ||
        meta.xmp ||
        meta.iptc ||
        meta.format !== 'webp' ||
        meta.width !== asset.width
      )
        throw Error('Expected sanitized WebP ' + prefix)
      for (const width of widths)
        tasks.push(async () => {
          const image =
            width === asset.width
              ? bytes
              : await sharp(bytes).resize({ width }).webp({ quality: 86, effort: 5 }).toBuffer()
          await upload(prefix + '/w' + width + '.webp', image)
        })
    }
    const errors = []
    async function worker() {
      while (tasks.length && !errors.length) {
        const task = tasks.shift()
        try {
          await task()
        } catch (e) {
          errors.push(e)
        }
      }
    }
    await Promise.all(Array.from({ length: 4 }, worker))
    if (errors.length) throw errors[0]
    await writeFile(
      join(process.env.FRAMEOS_EXPORTS, 'verified-r2.json'),
      JSON.stringify(receipt, null, 2)
    )
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}
