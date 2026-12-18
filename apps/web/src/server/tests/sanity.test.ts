import { describe, expect, it, vi } from 'vitest'

import { resolvePhotoSources } from '@/lib/photo-sources'
import { cachedRead, extractExifFields, verifiedDelivery } from '@/server/providers/sanity'

describe('Sanity reads', () => {
  it('rejects stale receipts and serves every preset from R2', () => {
    const hash = 'a'.repeat(40)
    const r2 = { prefix: `frameos/photos/v1/wander/sea/${hash}`, widths: [320, 768, 1103] }
    const row = { slug: 'sea', category: 'wander', image: { hash, width: 1103 }, r2 }
    expect(verifiedDelivery(row)).toEqual(r2)
    expect(verifiedDelivery({ ...row, category: 'other' })).toBeUndefined()
    expect(
      verifiedDelivery({ ...row, image: { hash: 'b'.repeat(40), width: 1103 } })
    ).toBeUndefined()
    expect(verifiedDelivery({ ...row, r2: { ...r2, widths: [1103, 320] } })).toBeUndefined()
    for (const preset of ['thumb', 'card', 'gallery', 'detail', 'hero', 'spatial', 'og'] as const) {
      const sources = resolvePhotoSources({ preset, r2 })
      expect(sources?.src).toContain(`https://cdn.osnaren.com/${r2.prefix}/`)
      expect(sources?.srcSet).toContain('w768.webp?v=1 768w')
      expect(sources?.fallback).toBe(`https://cdn.osnaren.com/${r2.prefix}/w768.webp?v=1`)
      expect(resolvePhotoSources({ preset })).toBeNull()
    }
  })
  it('keeps retries on a distinct R2 width and stops for single-size masters', () => {
    const prefix = `frameos/photos/v1/wander/sea/${'a'.repeat(40)}`
    for (const widths of [
      [320, 480],
      [768, 1024],
      [320, 768, 1024],
    ]) {
      const sources = resolvePhotoSources({ preset: 'detail', r2: { prefix, widths } })
      expect(sources?.alternate).not.toEqual(sources?.fallback)
      expect(sources?.alternate).toContain('https://cdn.osnaren.com/')
    }
    expect(
      resolvePhotoSources({ preset: 'thumb', r2: { prefix, widths: [200] } })?.fallback
    ).toBeUndefined()
  })
  it('shares cold reads and isolates requests after invalidation', async () => {
    let resolveFirst!: (value: string) => void
    const first = new Promise<string>((resolve) => {
      resolveFirst = resolve
    })
    const load = vi.fn().mockReturnValueOnce(first).mockResolvedValue('new')
    const cache = cachedRead(load)
    const old = cache.read()
    expect(cache.read()).toBe(old)
    cache.clear()
    expect(await cache.read()).toBe('new')
    resolveFirst('old')
    expect(await old).toBe('old')
    expect(await cache.read()).toBe('new')
    expect(load).toHaveBeenCalledTimes(2)
  })
  it('retries after a failed request', async () => {
    const cache = cachedRead(vi.fn().mockRejectedValueOnce(Error('offline')).mockResolvedValue(1))
    await expect(cache.read()).rejects.toThrow('offline')
    expect(await cache.read()).toBe(1)
  })
  it('preserves fractional focal lengths, rational shutter times and camera-local dates', () => {
    expect(
      extractExifFields({
        FocalLength: '63/10',
        ExposureTime: '1/250',
        ISOSpeedRatings: [50],
        FNumber: 1.7,
        DateTimeOriginal: '2025:02:03 12:00:00',
      })
    ).toMatchObject({
      focalLength: '6.3mm',
      shutterSpeed: '1/250s',
      iso: '50',
      aperture: 'f/1.7',
      captureDate: '2025-02-03',
    })
  })
  it('does not mistake APEX values for seconds or f-numbers', () => {
    expect(extractExifFields({ ShutterSpeedValue: 8, ApertureValue: 2, ISO: 0 })).toMatchObject({
      shutterSpeed: undefined,
      aperture: undefined,
      iso: undefined,
    })
  })
})
