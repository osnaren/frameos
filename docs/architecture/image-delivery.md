# Photo delivery

The website serves portfolio photography only from Cloudflare R2 through `https://cdn.osnaren.com/frameos/`. Sanity stores editorial fields, the Studio preview, its asset hash, and a verified list of widths. Missing or stale delivery information hides the photo until a successful [sync](../guides/photo-publishing.md).

## Responsive images

`variantUrl` chooses the first available width at least as large as requested, capped at the master. The browser selects from the verified widths using `srcset` and layout-specific `sizes`. CSS places card crops around the Studio hotspot. Galleries preserve the full frame. A color palette fills the space until decode. A failed request retries once at a different R2 width where available.

## Other surfaces

Planet textures, preloads, social metadata and sitemap entries use the same R2 paths. The site default JPEG is versioned separately under `frameos/share/`. Fixture content uses verified R2 paths too. The public directory holds branding and icons only.

After publishing, inspect the archive, a photo, the social tags and the sitemap. Check network requests for the custom domain and block one width to verify recovery. Cross-origin canvas rendering requires CORS on the bucket.
