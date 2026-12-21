---
"@rivi-software/deploy-watch": minor
---

Supports Next.js 16 with the App Router, built with Turbopack and deployed with OpenNext for Cloudflare.

- `withDeployWatch(nextConfig)`, from the new `./next` entry point, gives the server bundles the build's id. It tells the browser where `build.json` is. It writes the build's own file into `.next/static`.
- The new `deploy-watch-next` command copies that file to `build.json` in `.open-next/assets`. Run it after `opennextjs-cloudflare build`.
- `followNewBuildOnLinks()` makes the next click on a link to another page load the whole page once a newer build is live. It acts after the app's own click handlers.
- `followNewBuildOnTransition()` does the same for back, forward, `router.push` and `router.replace`, from Next.js's `onRouterTransitionStart`. A `router.replace` keeps its history entry.
- `isChunkLoadError` now knows the failed chunks of Turbopack and webpack (`ChunkLoadError`). So `useChunkErrorRecovery` works in `app/error.tsx`.
- `./react` is now marked `"use client"`. A server component such as the root layout can render `BuildMeta`.
- Next.js builds have no module fingerprints yet.
