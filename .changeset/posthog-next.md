---
"@rivi-software/posthog-tanstack-start": minor
---

The package now serves Next.js apps on Cloudflare Workers too, with two new entry points. `./next-config` has `withPostHogSourcemaps(nextConfig, { releaseName, releaseVersion })`, which uploads the source maps of a Next.js 16 Turbopack build through PostHog's own `@posthog/nextjs-config`, from the same build env as `./vite`, and deletes every map before OpenNext copies the build; without `POSTHOG_PERSONAL_API_KEY` it hands the config back as it is. `./next` has `onRequestError` for `instrumentation.ts`, which reports what Next.js answers itself as `captureServerException` does, and `posthogBrowserConfig(env)` for a root layout. `@posthog/nextjs-config` and `next` are new optional peer dependencies. Before, a Next.js app had no source map upload, and reported a server component's or a route handler's error only where it caught it.
