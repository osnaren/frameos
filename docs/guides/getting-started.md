# Getting Started

## Prerequisites

- Node `>=24.12.0` (see `engines` in `package.json`)
- pnpm — pinned via `packageManager` in `package.json`, run `corepack enable`
  if you don't have it yet

## Install and run

```bash
pnpm install
cp apps/web/.env.example apps/web/.env   # optional — see reference/environment-variables.md
pnpm dev
```

`pnpm dev` starts every app via Turborepo: the web app at
`http://localhost:3000` and Studio at `http://localhost:3333`. Use
`pnpm dev:web` to start just the web app.

## Fixture mode (no accounts needed)

With no Sanity credentials in `apps/web/.env`, the app runs entirely on a
bundled fixture archive — the real "Pocket Worlds" launch photo set and
editorial copy (`apps/web/src/server/providers/mock-data.ts` +
`apps/web/src/content/worlds.ts`). This is fully functional out of the box:
every page, the gallery, and photo detail pages all work. Add Sanity
credentials later (see [content-management.md](./content-management.md)) and
the data layer switches to live data automatically — no code changes.

This is the default state of a fresh checkout, and intentionally so: it lets
you develop UI/layout work without needing a Sanity project at all.

## Adding your own photos to the fixture archive

The bundled archive's metadata is generated from local originals that are
**never committed** (`apps/web/photo-source/` is git-ignored):

```bash
# from the repository root, put source photos in apps/web/photo-source/, then:
pnpm photos:build
```

This script (`apps/web/scripts/build-photo-assets.mjs`):

1. Reads each source image with `sharp`.
2. Emits responsive WebP variants to `photo-source/generated/<id>/w<width>.webp`.
3. Generates a measured color palette.
4. Extracts real EXIF via `exifr` — camera, lens, focal length, ISO, shutter
   speed, aperture, and capture date — **when present in the source
   file**. Nothing is invented: a photo with no EXIF (e.g. a screenshot or a
   re-exported PNG) simply omits those fields.
5. Writes everything to `src/content/photo-manifest.json`.

| Extracted field                                  | Source                                                              |
| ------------------------------------------------ | ------------------------------------------------------------------- |
| `camera`                                         | EXIF `Make`/`Model`                                                 |
| `lens`                                           | EXIF `LensModel`                                                    |
| `focalLength`, `iso`, `shutterSpeed`, `aperture` | EXIF exposure tags, formatted for display (`f/1.8`, `1/200s`, etc.) |
| `captureDate`                                    | EXIF `DateTimeOriginal`                                             |
| `palette`                                        | Computed from the image itself, not EXIF                            |

This pipeline needs no accounts, but it only refreshes the manifest's
measurements and capture data. The fixture archive loads its pictures from
fixed CDN addresses listed in `src/content/r2-fixtures.json`, so a replaced or
added source image won't appear on the local site on its own. To show a new
photograph, publish it through Sanity and the R2 sync described in
[Source review and R2 publishing](photo-publishing.md); the site hides any
photo without a verified R2 copy.

## Validating your changes

From the repo root (Turborepo fans these out to every package):

```bash
pnpm typecheck   # tsc --noEmit
pnpm lint        # eslint .
pnpm test        # vitest run
pnpm build       # production build
```

`pnpm check` runs Prettier + ESLint's auto-fixers together.

## Next steps

- [content-management.md](./content-management.md) — connect a real Sanity project
  and run the standalone Studio (`apps/studio`) to add real photos and copy
- [deployment.md](./deployment.md) — deploy to Vercel
