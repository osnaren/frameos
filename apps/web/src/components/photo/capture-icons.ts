import {
  Aperture,
  CalendarDays,
  Camera,
  Crop,
  FileImage,
  Focus,
  Gauge,
  Grid3x3,
  HardDrive,
  LocateFixed,
  MapPin,
  Orbit,
  Ruler,
  Tags,
  Timer,
  type LucideIcon,
} from 'lucide-react'

import type { ExposureKey } from '@/lib/capture-details'

/** One icon per exposure value, drawn from the camera itself. */
export const EXPOSURE_ICONS: Record<ExposureKey, LucideIcon> = {
  focalLength: Focus,
  aperture: Aperture,
  shutter: Timer,
  iso: Gauge,
}

/** One icon per capture-data row label (see lib/capture-details). */
const DETAIL_ICONS: Record<string, LucideIcon> = {
  Camera,
  Lens: Aperture,
  'Focal length': Focus,
  Aperture,
  Shutter: Timer,
  ISO: Gauge,
  Captured: CalendarDays,
  Made: CalendarDays,
  Date: CalendarDays,
  Place: MapPin,
  GPS: LocateFixed,
  Dimensions: Ruler,
  Resolution: Grid3x3,
  Aspect: Crop,
  Format: FileImage,
  'File size': HardDrive,
  World: Orbit,
  Tags,
}

export function captureIcon(label: string): LucideIcon | null {
  return DETAIL_ICONS[label] ?? null
}
