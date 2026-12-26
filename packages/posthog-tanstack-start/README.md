# @rivi-software/posthog-tanstack-start

[![npm version](https://img.shields.io/npm/v/@rivi-software/posthog-tanstack-start?label=npm&color=0b6b3a)](https://www.npmjs.com/package/@rivi-software/posthog-tanstack-start) [![CI status](https://img.shields.io/github/check-runs/rivi-software/tools/main?nameFilter=CI%20%2F%20verify&label=CI)](https://github.com/rivi-software/tools/commits/main) [![MIT License](https://img.shields.io/badge/license-MIT-0b6b3a)](LICENSE)

[PostHog](https://posthog.com) error tracking for [TanStack Start](https://tanstack.com/start) apps on Cloudflare Workers, and for [Next.js](https://nextjs.org) apps there too (built with [OpenNext](https://opennext.js.org/cloudflare)); the name stays from where it started, and [Next.js](#nextjs) has its own section:
- the Worker's exceptions and events, through `posthog-node`
- Start middlewares that report what server functions and server routes throw, or Next.js' `onRequestError`
- the browser SDK, loaded after hydration
- redaction of routes whose address is a credential
- the source map upload

Your app keeps control of what it tracks: its own `posthog-js` options, such as consent, analytics and session replay.

## Install

```bash
npm install @rivi-software/posthog-tanstack-start posthog-node posthog-js
# for the source map upload
npm install --save-dev @posthog/rollup-plugin
```

The PostHog libraries are peer dependencies, so the app and this package share one SDK:
- `posthog-node`: `./server` and `./start` need it.
- `posthog-js`: only `./browser` needs it.
- `@posthog/rollup-plugin`: only `./vite` needs it.
- `@posthog/nextjs-config` and `next`: only `./next-config` and `./next` need them ([Next.js](#nextjs)).

Version 1.6 of the rollup plugin depends on `@posthog/cli`, whose build script pnpm 12 asks you to approve or deny. Deny it, because the CLI downloads its binary when it first runs: put `allowBuilds: { "@posthog/cli": false }` in `pnpm-workspace.yaml`. Version 1.7 and later do not depend on it.

It needs TanStack Start 1.169 or later (with TanStack Router 1.170 or later), Vite 6, 7 or 8, posthog-node 6 and posthog-js 1.438.21 or later. The source map upload needs `@posthog/rollup-plugin` 1.6.2 or later, or 2. The package is ESM only.

## Entry points

| Entry point | Contents | Runs in |
| --- | --- | --- |
| `…/server` | `captureServerException`, `captureServerEvent`, `setSecretPaths`, `installPostHogForTests` | The Worker (`cloudflare:workers`) |
| `…/start` | `posthogFunctionErrors`, `posthogRequestErrors` (the Start middlewares), `getPostHogBrowserConfig` (the browser's settings, for the router's `dehydrate`) | TanStack Start, both sides |
| `…/browser` | `initPostHog(config, options)`, `withPostHog`, `captureClientException`, `redactSecretPaths`, `PostHogBrowserConfig` | The browser |
| `…/vite` | `posthogSourcemaps({ releaseName, releaseVersion })`, `PostHogSourcemapOptions` | Vite config |
| `…/next` | `onRequestError` (for `instrumentation.ts`), `posthogBrowserConfig(env)` (the browser's settings, for a root layout) | Next.js on the Worker |
| `…/next-config` | `withPostHogSourcemaps(nextConfig, { releaseName, releaseVersion })`, `PostHogSourcemapOptions` | `next.config.ts` |

TanStack Start compiles this package as it compiles the app's own code, because the package peer-depends on `@tanstack/react-start`. So the middlewares' server code and `getPostHogBrowserConfig` stay out of the browser's bundle.

## Configuration

| Variable | Where | What |
| --- | --- | --- |
| `POSTHOG_PROJECT_TOKEN` | Worker var | The project API key (`phc_…`). Empty turns PostHog off on both sides, with a console error in development. |
| `POSTHOG_HOST` | Worker var | The ingestion host: `https://us.i.posthog.com` (the default) or `https://eu.i.posthog.com` |
| `POSTHOG_PERSONAL_API_KEY` | Build env | Turns on the source map upload. Set it only on the build that deploys. |
| `POSTHOG_PROJECT_ID` | Build env | The project the maps go to |
| `POSTHOG_API_HOST` | Build env | The app host for the upload: `https://us.posthog.com` (the default) or `https://eu.posthog.com` |

One pair of Worker vars configures the browser and the Worker alike: `getPostHogBrowserConfig` reads them during SSR, and the router hands them to the client. Declare them in the Worker's `Env` (`wrangler types`).

## Usage

```ts
// vite.config.ts
import { posthogSourcemaps } from "@rivi-software/posthog-tanstack-start/vite";

export default defineConfig({
  plugins: [/* tanstackStart(), cloudflare(), … */ ...posthogSourcemaps({ releaseName: "web" })],
});
```

```ts
// src/start.ts
import { posthogFunctionErrors, posthogRequestErrors } from "@rivi-software/posthog-tanstack-start/start";

export const startInstance = createStart(() => ({
  requestMiddleware: [posthogRequestErrors],
  functionMiddleware: [posthogFunctionErrors],
}));
```

```tsx
// src/router.tsx
import { captureClientException, initPostHog } from "@rivi-software/posthog-tanstack-start/browser";
import { getPostHogBrowserConfig } from "@rivi-software/posthog-tanstack-start/start";

const router = createRouter({
  routeTree,
  dehydrate: () => ({ posthog: getPostHogBrowserConfig() }),
  hydrate: ({ posthog }) => initPostHog(posthog, { person_profiles: "identified_only" }),
  defaultOnCatch: (error) => captureClientException(error),
});
```

```ts
// Anywhere on the server: a failure the code answers or logs instead of throwing.
import { captureServerException } from "@rivi-software/posthog-tanstack-start/server";

captureServerException(error, { request, properties: { handler: "file-upload" } });
```

With [`@rivi-software/deploy-watch`](https://github.com/rivi-software/tools/tree/main/packages/deploy-watch#readme), report a router error only once it is not a missing chunk that reloads the page: `recoverFromChunkError(error).then((reloading) => reloading || captureClientException(error))`.

## How it works

- **The Worker.** `posthog-node` (its workerd build) sends every exception and event on its own (`captureExceptionImmediate`, `captureImmediate`, and `captureAiImmediate` for an `$ai_` event) and keeps the send alive past the response with `waitUntil`. Nothing waits in a batch the isolate could drop.

  `captureServerException(error, { request, distinctId, properties })` sends the request's method, origin and path, never its query (which can hold a token or a search term). It also sends the browser's person and session, read from posthog-js' tracing headers on same-origin fetches, or from the SDK's cookie on a page load. That links the exception to the session replay.

  A handler that knows the person passes `distinctId`. `captureServerEvent(event, distinctId, properties, anonymousId)` sends any other event. Without a `distinctId` it sends the event anonymously (no person profile), under `anonymousId` when you pass one, so related events (one conversation's calls) share an id.

  Neither waits for PostHog or throws: a send that fails logs a `console.warn` line, and the handler's response goes out either way.
- **Secret paths.** A route whose address is a credential, such as a shared ticket's page `/t/$token`, reaches PostHog as its pattern, never as the link. List the patterns, as TanStack Router writes them, once for each side:
  - In the Worker's entry module, `setSecretPaths(patterns)` covers what the Worker sends: an exception's `$current_url` and `$pathname`, the error's message and stack, and the properties of every exception and event.
  - In the posthog-js options, `before_send: redactSecretPaths(patterns)` covers every address an event or a person carries: an exception's message and stack, an autocaptured link and the heatmap's keys included.

  A pattern is read part by part, between slashes, as the router reads it, and matches in any case:

  | Part | Matches |
  | --- | --- |
  | `t`, `files` | That text |
  | `$token` | One segment |
  | `{$token}`, with fixed text around it: `ticket-{$id}`, `{$token}.pdf` | One segment that starts and ends with that text |
  | `{-$token}`, with or without text around it | One segment, or none |
  | `$`, or `{$}` with fixed text around it | The rest of the path, slashes included |

  A trailing slash (`/t/$token/`, an index route) is optional. `setSecretPaths` and `redactSecretPaths` throw for a pattern the router would read differently: a part it reads as fixed text, such as `prefix$id` (write `prefix{$id}`), `{token}` or two parameters in one part; anything after `$`; and anything but fixed text after `{$}`.

  Three things get past that:
  - Session replay's `$snapshot` is compressed and goes as it is. Keep replay off, or block those paths in the project settings.
  - posthog-js' flags request sends the person's first address past `before_send`. Set `advanced_disable_flags` when you use no feature flags.
  - The redaction walks plain objects and arrays only. An `Error` or a class instance in the properties goes as the SDK writes it (posthog-node writes an `Error`'s message and stack), so send its `message` or its fields instead.
- **The middlewares.** Server functions turn a thrown error into an error response, and server routes answer one with a 500, before the Worker's `fetch` sees it; the middlewares report them there. Redirects, `notFound` and a thrown `Response` are control flow, and go unreported.
- **The browser.** `initPostHog` loads posthog-js as its own chunk after hydration (about 100 kB gzipped), so no page waits for it. It applies the SDK defaults of 2026-05-30 and tracing headers to the page's own host, then the app's options over them.

  `withPostHog` runs a callback once the SDK has loaded (identify, reset, a custom event), and does nothing while PostHog is off. `captureClientException` reports what the router's error boundaries catch, which never reaches `window.onerror`.

  When posthog-js does not load, such as on a dropped connection or in a tab that outlived the deploy that removed its chunk, `initPostHog` logs one warning and PostHog stays off: `withPostHog` and `captureClientException` do nothing, and no rejection reaches the app's `unhandledrejection` handlers. The next call to `initPostHog` imports posthog-js again. When posthog-js throws as it starts, `initPostHog` logs one warning too, and PostHog stays off for the page: posthog-js counts itself started before it throws, so a second `init` would do nothing.
- **Source maps.** `posthogSourcemaps` uploads the browser's maps and the server environments' maps as release `releaseName` at `releaseVersion`. The version defaults to `GITHUB_SHA`, else `WORKERS_CI_COMMIT_SHA`. The browser's maps are deleted after the upload, so they are never served. The server's stay on disk for Wrangler's own upload (`upload_source_maps`). Without `POSTHOG_PERSONAL_API_KEY` it returns no plugins, so a local build uploads nothing and needs no PostHog credentials.

  The plugin writes a snippet into every browser chunk that holds the chunk's id and, in event mode (the default), the release's id. Every release then renames every browser chunk, a server-only commit too. With [`@rivi-software/deploy-watch`](https://github.com/rivi-software/tools/tree/main/packages/deploy-watch#with-posthogs-source-map-upload), every deploy that uploads source maps is a new browser build: each open tab loads the whole page at its next navigation, and a notice without `module` shows after each deploy. A notice per module still shows only once a deploy changed that module's code.

## Next.js

`./server` and `./browser` work in a Next.js app on Workers as they are. Two entry points take the place of `./vite` and `./start`: `./next-config` uploads the source maps, which Turbopack cannot do with a Vite plugin, and `./next` has `onRequestError` in place of the Start middlewares and `posthogBrowserConfig` in place of `getPostHogBrowserConfig`. It needs Next.js 16 and its Turbopack build (the default).

```bash
npm install @rivi-software/posthog-tanstack-start posthog-node posthog-js
npm install --save-dev @posthog/nextjs-config
```

```ts
// next.config.ts
import { withPostHogSourcemaps } from "@rivi-software/posthog-tanstack-start/next-config";

export default withPostHogSourcemaps({ /* the app's own config */ }, { releaseName: "web" });
```

```ts
// instrumentation.ts (src/instrumentation.ts with a src directory)
export { onRequestError } from "@rivi-software/posthog-tanstack-start/next";
```

```tsx
// app/layout.tsx
import { env } from "cloudflare:workers";
import { connection } from "next/server";
import { posthogBrowserConfig } from "@rivi-software/posthog-tanstack-start/next";

import { PostHogInit } from "./posthog-init";

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // The Worker vars of the request, not of the build: without it, a static page bakes in the build's.
  await connection();

  return (
    <html lang="en">
      <body>
        <PostHogInit config={posthogBrowserConfig(env)} />
        {children}
      </body>
    </html>
  );
}
```

```tsx
// app/posthog-init.tsx
"use client";

import { initPostHog, type PostHogBrowserConfig } from "@rivi-software/posthog-tanstack-start/browser";
import { useEffect } from "react";

export const PostHogInit = ({ config }: { config: PostHogBrowserConfig | null }) => {
  useEffect(() => initPostHog(config, { person_profiles: "identified_only" }), [config]);

  return null;
};
```

An error boundary (`error.tsx`, `global-error.tsx`) reports what it catches with `useEffect(() => captureClientException(error), [error])`, as the router's `defaultOnCatch` does in TanStack Start.

The build script stays as it is (`opennextjs-cloudflare build`, or `next build`), with the same build env as `./vite`: `POSTHOG_PERSONAL_API_KEY`, `POSTHOG_PROJECT_ID` and `POSTHOG_API_HOST` ([Configuration](#configuration)).

- **Source maps.** Without `POSTHOG_PERSONAL_API_KEY`, `withPostHogSourcemaps` hands the config back as it is and loads nothing of PostHog's, so a local build needs neither credentials nor `@posthog/nextjs-config`. With it, it passes the config to `withPostHogConfig` from [`@posthog/nextjs-config`](https://posthog.com/docs/error-tracking/upload-source-maps/nextjs), PostHog's own, with the release and the build env: that turns on the browser's source maps and Turbopack's debug ids, puts the release's id into the build, and uploads the maps with PostHog's CLI from Next.js' `runAfterProductionCompile` hook, inside `next build`. Every map is deleted after the upload, the server's too, before OpenNext copies `.next/static` into `.open-next/assets`, so none is ever served. An upload that fails fails the build, as with `./vite`. `withPostHogSourcemaps` goes outermost, around any other config wrapper.
- **Request errors.** Next.js answers what a server component, a route handler, a server action or the proxy throws before the Worker's `fetch` sees it, and calls `onRequestError` from `instrumentation.ts` instead. `onRequestError` rebuilds the request on the address it was asked on and reports it with `captureServerException`, so the event has the same address, person and session, with Next.js' route (`next_route_path`, such as `/t/[token]`), router, route type and render source. Next.js leaves out `redirect()` and `notFound()`. List secret paths for `setSecretPaths` and `redactSecretPaths` in TanStack Router's syntax: `/t/$token` for `app/t/[token]`.
- **The browser's settings.** `posthogBrowserConfig(env)` reads `POSTHOG_PROJECT_TOKEN` and `POSTHOG_HOST` from the vars it is handed, and answers null when the token is empty, which turns PostHog off on the client.

What is not covered: whether a server stack frame resolves to its source. The server's maps are uploaded for Next.js' own server chunks, which OpenNext and Wrangler bundle again into the Worker. An upload from a build that `opennextjs-cloudflare build` wraps has not been checked against PostHog either; the browser's maps were checked with `next build` alone.

## In your app's tests

`vi.mock` does not reach a module your test worker already imported, so a test swaps the client instead:
- `installPostHogForTests({ captureImmediate, captureAiImmediate, captureExceptionImmediate })` puts a stand-in in its place. It gets the error and your properties as you passed them: the real client replaces the secret paths in them as it builds the event.
- `installPostHogForTests(null)` turns PostHog off again.

Pin `POSTHOG_PROJECT_TOKEN` empty in your test config, so no test reports to your production project.

## Development

The package's tests run in Node: `vitest.config.ts` points `cloudflare:workers` at `tests/cloudflare-workers.ts`, a stand-in with the Worker vars and no request context. `tests/browser.test.ts` runs in happy-dom instead, a dev dependency, with a stand-in posthog-js that fails to load or to start. In this directory, run `pnpm run test`, `pnpm run check` and `pnpm run build`.

## License

Licensed under the [MIT License](LICENSE). Copyright © 2026 RIVI Software.

<br>

<p align="center">
  <a href="https://rivi.software">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/rivi-software/tools/main/assets/rivi-mark-on-dark.svg">
      <img src="https://raw.githubusercontent.com/rivi-software/tools/main/assets/rivi-mark.svg" alt="RIVI Software" width="36" height="36">
    </picture>
  </a>
</p>

<p align="center">
  <sub>Part of <a href="https://github.com/rivi-software/tools#readme">RIVI tools</a>, the packages <a href="https://rivi.software">RIVI Software</a> builds its own apps with.</sub>
</p>
