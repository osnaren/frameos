# Source review and R2 publishing

## Keep the source private

Create a review directory outside Git with a `reviews` folder. Save the original unchanged here. Compare every candidate against the date in Google Photos, adjacent exposures, edits and RAW versions. Inspect focus, clipping and distracting edges at full resolution. For an existing photo, verify the same exposure and crop against the local PNG. A nearby shot or matching filename alone does not establish identity.

Immediately save `reviews/<slug>.json` with the slug, status (`confirmed`, `candidate` or `unresolved`), private `googlePhotosUrl`, `originalFilename`, optional `localFilename` for collisions, `info` from the Info panel, `comparison`, `raw`, `searches` and `notes`. Record time zone, exposure, device, location, quality and dimensions as available. Use null for unknown values. Keep the direct private URL. Never create a share link for cataloging.

Run these commands from the repository root in PowerShell. Set the paths to the current review and a separate directory containing only sanitized exports.

```powershell
$env:FRAMEOS_REVIEW_DIR = 'D:\Private\FrameOS\review'
$env:FRAMEOS_EXPORTS = 'D:\Private\FrameOS\exports'
# Only for a private dataset: a Sanity token with read access (Viewer role).
$env:SANITY_API_TOKEN = '<read token>'
node apps/web/scripts/catalog-private.mjs $env:FRAMEOS_REVIEW_DIR
```

The catalog and the R2 sync read Sanity directly. A public dataset needs no token. For a private dataset, set `SANITY_API_TOKEN` to a read token from the project's API settings in the same session; without it both scripts stop with an empty photo list. Keep the token out of the repository and the review directory.

Store reference WebPs at `seeds/<slug>.webp` in the private directory for visual comparisons. The private catalog joins reviews to published Sanity IDs, source checksums, available EXIF including GPS, CDN URLs and optional `selected.json` and `edits/recipes.json` arrays keyed by slug. The pixel difference is a visual review aid. Check discrepancies manually. Never publish the review directory or copy it into a deployment.

## Fill missing fields

For existing photos, create `backfill.json` in the review directory. Map each confirmed slug to a safe public place name or null. Omit unconfirmed matches entirely. The script checks the original checksum, ISO, current asset, draft and revision, then fills only absent capture fields. It writes the capture date in the camera's own time with its recorded offset (for example `2024-03-05T23:30:00+05:30`), so the day shown on the site doesn't depend on the time zone of the machine that ran the catalog. Re-run the catalog first if it was made before this change. If the camera clock lacks a recorded offset, verify the date manually in Studio.

Earlier runs could store a capture date shifted by the catalog machine's time zone. To replace those with the offset-correct value, add `--correct-dates`; it changes only capture dates that differ and still fills other fields only when they are empty.

```powershell
Push-Location apps/studio
& ./node_modules/.bin/sanity.cmd exec scripts/backfill-capture.ts --with-user-token
# After reviewing the dry run
& ./node_modules/.bin/sanity.cmd exec scripts/backfill-capture.ts --with-user-token -- --apply
# Optional: also correct capture dates written by earlier runs
& ./node_modules/.bin/sanity.cmd exec scripts/backfill-capture.ts --with-user-token -- --correct-dates
& ./node_modules/.bin/sanity.cmd exec scripts/backfill-capture.ts --with-user-token -- --correct-dates --apply
Pop-Location
```

## Publish responsive images

Export the approved edit as an oriented WebP without embedded metadata. Keep the exact export under a descriptive filename in the exports directory and upload that file to Studio. Set the public fields, world and hotspot. Publish in Studio. Leave the native Sanity image in place for Studio previews and asset verification. The website hides unsynced photographs.

With a signed-in Wrangler 4 CLI and Sanity CLI, run the dry run first. The sync reads the production project and covers published photos in active worlds. It rejects non-WebP or metadata-bearing inputs. The source must match the Sanity asset hash. For existing photos it can reuse the matching export or verified R2 master.

```powershell
$env:WRANGLER_JS = Join-Path (npm root -g) 'wrangler/bin/wrangler.js'
node apps/web/scripts/sync-r2.mjs
node apps/web/scripts/sync-r2.mjs --apply
if ($LASTEXITCODE) { throw 'Stop before linking. Inspect failed objects.' }
Push-Location apps/studio
& ./node_modules/.bin/sanity.cmd exec scripts/link-r2.ts --with-user-token
# After reviewing the planned update
& ./node_modules/.bin/sanity.cmd exec scripts/link-r2.ts --with-user-token -- --apply
Pop-Location
node apps/web/scripts/catalog-private.mjs $env:FRAMEOS_REVIEW_DIR
```

The public bucket is `osnaren`. Each key follows `frameos/photos/v1/<world>/<photo>/<Sanity SHA-1>/w<width>.webp`. Widths never exceed the approved export. Changes to the encoding policy require a new path version. Each public URL must return the expected bytes before the sync writes `verified-r2.json` locally. The second command group checks the receipt against current documents and writes the read-only delivery field. Re-run after edits or renames. No web rebuild is necessary for a photo update.

Archiving removes a photo from listings. Public asset URLs can remain accessible. For removal, separately review the affected storage keys, existing public Sanity assets and cached URLs. The sync never deletes objects. To roll back, restore the previous asset and its matching verified receipt together. Clearing the receipt hides the photo.
