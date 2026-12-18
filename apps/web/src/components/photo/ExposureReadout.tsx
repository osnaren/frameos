import { exposureReadout } from '@/lib/capture-details'

import { EXPOSURE_ICONS } from './capture-icons'

import type { Photo } from '@/types/photo'

/**
 * A photograph's exposure as a camera's top-plate readout: focal length,
 * aperture, shutter and ISO, each with its own icon. Renders nothing when
 * the file kept no exposure values.
 *
 * `plate` is the boxed four-cell readout used in the capture-data card;
 * `strip` is a single quiet line for tighter spaces (the Index viewer).
 */
export function ExposureReadout({
  photo,
  variant = 'plate',
  className,
}: {
  photo: Pick<Photo, 'metadata'>
  variant?: 'plate' | 'strip'
  className?: string
}) {
  const readings = exposureReadout(photo)

  if (readings.length === 0) {
    return null
  }

  return (
    <dl
      className={['exposure-readout', `exposure-readout--${variant}`, className]
        .filter(Boolean)
        .join(' ')}
      aria-label="Exposure"
    >
      {readings.map((reading) => {
        const Icon = EXPOSURE_ICONS[reading.key]
        return (
          <div key={reading.key} className="exposure-readout__cell" title={reading.label}>
            <dt>
              <Icon aria-hidden="true" />
              {variant === 'strip' ? (
                <span className="sr-only">{reading.label}</span>
              ) : (
                <>
                  <span aria-hidden="true">{reading.shortLabel}</span>
                  <span className="sr-only">{reading.label}</span>
                </>
              )}
            </dt>
            <dd>
              {reading.key === 'iso' && variant === 'strip'
                ? `ISO ${reading.value}`
                : reading.value}
            </dd>
          </div>
        )
      })}
    </dl>
  )
}
