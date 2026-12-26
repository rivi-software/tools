# @rivi-software/posthog-tanstack-start

## 2.2.0

### Minor Changes

- c756634: `./vite` now takes `@posthog/rollup-plugin` 2 as well as 1.6.2 and later. Before, `npm install` stopped with a peer dependency conflict (`ERESOLVE`) in an app that had `@posthog/rollup-plugin` 2. `posthogSourcemaps` takes the same options and reads the same build env with either version. Before you move an app to version 2, read the plugin's [changelog](https://github.com/PostHog/posthog-js/blob/main/packages/rollup-plugin/CHANGELOG.md#200): it no longer reads posthog-cli's environment variables, such as `POSTHOG_CLI_DRY_RUN`.

## 2.1.0

### Minor Changes

- 594b6be: The package now serves Next.js apps on Cloudflare Workers too, with two new entry points. `./next-config` has `withPostHogSourcemaps(nextConfig, { releaseName, releaseVersion })`, which uploads the source maps of a Next.js 16 Turbopack build through PostHog's own `@posthog/nextjs-config`, from the same build env as `./vite`, and deletes every map before OpenNext copies the build; without `POSTHOG_PERSONAL_API_KEY` it hands the config back as it is. `./next` has `onRequestError` for `instrumentation.ts`, which reports what Next.js answers itself as `captureServerException` does, and `posthogBrowserConfig(env)` for a root layout. `@posthog/nextjs-config` and `next` are new optional peer dependencies. Before, a Next.js app had no source map upload, and reported a server component's or a route handler's error only where it caught it.

## 2.0.0

### Major Changes

- c6069b4: `./server` and `./start` now need posthog-node 6, and no longer take posthog-node 5. The Worker passes `captureExceptionImmediate` its options object, sets its redaction as `beforeSend`, sends an event without a person with the `process_person_profile: false` option, and sends an `$ai_` event from `captureServerEvent` with `captureAiImmediate`, to PostHog's AI endpoint.
  
  Before, an app that installed posthog-node 6 got a peer dependency warning, a deprecation error in its logs for each exception the Worker reported, and its `$ai_` events went to the analytics endpoint, which PostHog accepts only for now.
  
  To upgrade, install posthog-node 6 and read its [migration guide](https://github.com/PostHog/posthog-js/blob/main/packages/node/MIGRATION.md). A proxy in front of PostHog has to forward `/i/v1/analytics/events` and `/i/v1/ai/events`. A stand-in passed to `installPostHogForTests` also needs `captureAiImmediate`, and its `captureExceptionImmediate` gets `(error, { distinctId, properties })`.

## 1.0.1

### Patch Changes

- bca47fc: The README now says that `posthogSourcemaps` renames every browser chunk with every release, a server-only commit too, and what that means with `@rivi-software/deploy-watch`: every deploy that uploads source maps is a new browser build for its open tabs.

## 1.0.0

### Major Changes

- e686453: The package is now at 1.0.0, and its releases follow semantic versioning: a breaking change raises the major version. Nothing in the package changes in this release. Before, its 0.x versions could break in a minor release. A range such as `^0.4.0` does not pick up 1.0.0, so change it to `^1.0.0` to get this and later releases.

## 0.1.5

### Patch Changes

- b90ba69: When posthog-js does not load in the browser, such as on a dropped connection or in a tab that outlived the deploy that removed its chunk, `initPostHog` now logs one warning and PostHog stays off: `withPostHog` and `captureClientException` do nothing, and the next call to `initPostHog` imports posthog-js again. When posthog-js throws as it starts, `initPostHog` logs one warning too, and PostHog stays off for the page. Before, either failure was an unhandled rejection, each later `withPostHog` or `captureClientException` call added another one that reached the app's `unhandledrejection` handlers, and `initPostHog` never tried again, so the page reported nothing for the rest of the session.

## 0.1.4

### Patch Changes

- 342c1e6: Secret paths now redact routes written with a splat (`/files/$`, `{$}`), braces (`{$token}`, `{-$token}`, fixed text around them such as `prefix{$id}` or `{$token}.pdf`) or a trailing slash (`/t/$token/`). These used to reach PostHog as the link itself. `setSecretPaths` and `redactSecretPaths` now throw for a pattern TanStack Router would read differently, such as `prefix$id`, instead of never matching it. The README lists the syntax they read.
  
  Check your patterns against that list before you upgrade. A pattern the router reads differently now throws when the Worker or the page starts, including one that used to redact something: `/files/$/edit` redacted one segment, but the router reads its `$` as the rest of the path. Write it as `/files/$`, or as `/files/{$}/edit` for an address that ends in `/edit`.

## 0.1.3

### Patch Changes

- 212bfb0: The Worker's secret paths (`setSecretPaths`) now leave as their pattern in a `captureServerEvent` event's properties too, as they do in an exception's. An app that sets no secret paths sends its events as before. On both sides, a property that holds itself now leaves redacted, with `"[Circular]"` where it holds itself, as posthog-node writes it; before, the redaction overflowed the stack on it.
- 017dee0: The Worker now sends an exception with its secret paths (`setSecretPaths`) as their pattern in the error's message and stack and in the properties sent with it, not only in `$current_url` and `$pathname`. Before, an error such as ``new Error(`ticket ${request.url} not found`)`` sent the link to PostHog.

## 0.1.2

### Patch Changes

- 5fcdab0: The code now follows Ultracite's lint rules. It does what it did before, with the same exports and errors. The declarations differ in form: object types are interfaces, and functions are declared as constants. A type that is now an interface no longer fits a `Record<string, unknown>` parameter without a spread. In `@rivi-software/workers-coordination` and `@rivi-software/cloudflare-deploy`, an object a caller passes in, such as a Durable Object stub or a KV binding, declares its functions as properties instead of methods. Cloudflare's own bindings still fit. In `@rivi-software/workers-mail`, `fitReferences` returns an empty string for a value too long to fit that is only whitespace. It used to throw a `TypeError`.

## 0.1.1

### Patch Changes

- 440e806: Document the versions of TanStack Start, Vite and the PostHog SDKs the package needs, `captureServerEvent`'s arguments, that a failed send only logs a warning, and that a build without `POSTHOG_PERSONAL_API_KEY` uploads no source maps.
