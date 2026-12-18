# Architecture Overview

FrameOS is a photography portfolio built on **TanStack Start** (React 19 SSR
framework) with **Sanity** for editorial content, deployed
on **Vercel**. Cloudflare R2 serves all portfolio images.

This is a monorepo (`apps/web` + `apps/studio`, see the root
[README](../../README.md#project-structure)) — every `src/`-relative path in
this architecture section refers to `apps/web/src/` unless stated otherwise.

## System diagram

```mermaid
graph TD
    Browser(["Browser"])
    Edge["Vercel Edge / CDN<br/>(page cache, tag invalidation)"]
    App["TanStack Start<br/>routes + server functions"]
    Repo["portfolioRepository"]
    Provider["sanityProvider"]
    SanityAPI[("Sanity Content Lake<br/>GROQ queries")]
    PhotoCDN[("Cloudflare R2<br/>cdn.osnaren.com")]
    Studio["Sanity Studio"]
    Redis[("Upstash Redis<br/>webhook idempotency")]
    Webhook["/api/webhooks/sanity"]
    Cron["Vercel Cron<br/>daily reconcile"]

    Browser -- "1 . page request" --> Edge
    Edge -- "cache miss" --> App
    App --> Repo --> Provider
    Provider -- "GROQ query" --> SanityAPI
    Browser -- "2 . &lt;img&gt; loads directly, bypasses our server" --> PhotoCDN
    Studio -- "edit pages / photos" --> SanityAPI
    SanityAPI -- "on publish" --> Webhook
    Webhook --> Redis
    Webhook --> Repo
    Repo -- "invalidateByTag" --> Edge
    Cron -- "safety net" --> Repo
```

The detail that matters most: once a page is rendered, **photos load straight
from Cloudflare R2 in the browser** — they never round-trip through our
server. Our server only ever handles the small JSON/HTML payloads (page data,
photo metadata). This is why Sanity's bandwidth allowance is the number that
matters for cost, not our own Vercel function usage.

## Stack

| Layer             | Technology                                                                                   |
| ----------------- | -------------------------------------------------------------------------------------------- |
| App framework     | TanStack Start (React 19, Vite, TypeScript strict)                                           |
| Styling           | Tailwind CSS v4                                                                              |
| Content + photos  | Sanity Content Lake and Cloudflare R2                                                        |
| Caching           | Vercel CDN cache tags, TanStack Router loader cache                                          |
| Idempotency store | Upstash Redis (optional, degrades to in-memory)                                              |
| Hosting           | Vercel (Hobby/free tier by default)                                                          |
| Home page         | Pocket planets: one WebGL1 shader, no 3D engine ([../pocket-worlds.md](../pocket-worlds.md)) |
| Motion            | CSS, framer-motion, GSAP (footer)                                                            |
| Fonts             | Self-hosted via `@fontsource`, metric-matched fallbacks                                      |
| Insights          | Vercel Web Analytics + Speed Insights (production only)                                      |

See [decisions/0001-tanstack-start-baseline.md](../decisions/0001-tanstack-start-baseline.md)
and [decisions/0002-remove-cloudinary.md](../decisions/0002-remove-cloudinary.md)
for how this stack was chosen.

## Layers and responsibilities

- **`sanityProvider`** (`src/server/providers/sanity.ts`) — the only module
  that knows GROQ, Sanity's client SDK, or the raw document/asset shape. Owns
  photo search/pagination, EXIF/palette extraction and formatting, and
  webhook signature verification. Falls back to bundled fixture content when
  no Sanity project is configured (see
  [../guides/getting-started.md](../guides/getting-started.md)).
- **`portfolioRepository`** (`src/server/repository/portfolio.ts`) — the only
  consumer of `sanityProvider`. Turns provider output into page-ready view
  models, enforces publication rules (fail closed for draft/archived
  content), builds canonical URLs, maps changes to cache tags, and serves
  stale snapshots when Sanity is unavailable.
- **Server functions** (`src/server/server-functions/portfolio.ts`) — thin
  TanStack Start `createServerFn` wrappers that call the repository and
  attach cache-control headers.
- **Routes** (`src/routes/**`) — consume server functions only. Never import
  the Sanity SDK, env vars, or raw provider types directly.

Full contract details, the `Photo` data model, and routing/pagination rules
live in [data-layer.md](./data-layer.md).

## Where to go next

- [data-layer.md](./data-layer.md) — provider/repository contracts, data models, routing
- [caching-and-webhooks.md](./caching-and-webhooks.md) — cache tags, the webhook flow, reconciliation
- [image-delivery.md](./image-delivery.md) — image presets and R2 variants
- [../guides/](../guides/) — task-oriented how-tos (setup, content, deployment)
