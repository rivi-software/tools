# @rivi-software/deploy-watch

[![npm version](https://img.shields.io/npm/v/@rivi-software/deploy-watch?label=npm&color=0b6b3a)](https://www.npmjs.com/package/@rivi-software/deploy-watch) [![CI status](https://img.shields.io/github/check-runs/rivi-software/tools/main?nameFilter=CI%20%2F%20verify&label=CI)](https://github.com/rivi-software/tools/commits/main) [![MIT License](https://img.shields.io/badge/license-MIT-0b6b3a)](LICENSE)

Moves a browser tab that was open across a deploy onto the new build, at a moment that loses nothing.

A deploy serves only its own hashed chunks. A tab still running the previous build keeps calling the server with old code. It also fails on the next chunk it loads lazily, unless the old files are still served; on Cloudflare Workers, [`@rivi-software/cloudflare-deploy`](https://github.com/rivi-software/tools/tree/main/packages/cloudflare-deploy#skew-protection) keeps them for seven days.

This package notices the deploy in the browser and moves the tab on:
- the next navigation loads the whole page
- a notice can offer the reload, only when the deploy changed the module on screen if you name your modules
- an error screen that caught a missing chunk reloads instead of showing

A deploy that leaves every browser file as it was (a server-only commit, in an app whose browser code does not carry the commit) does none of these. PostHog's source map upload writes the release into every browser file, so with it every deploy does (see [With PostHog's source map upload](#with-posthogs-source-map-upload)).

## Install

```bash
npm install @rivi-software/deploy-watch
```

It needs a Vite build (6, 7 or 8), or a Next.js 16 app with the App Router (see [Next.js](#nextjs)). The React entry point needs React 18 or 19. It is ESM only.

## Usage

```ts
// vite.config.ts
import { deployWatch } from "@rivi-software/deploy-watch/vite";

export default defineConfig({ plugins: [/* … */ deployWatch()] });
```

```tsx
import {
  followNewBuild,
  recoverFromChunkError,
  startDeployWatch,
} from "@rivi-software/deploy-watch";
import { BuildMeta, useChunkErrorRecovery, useNewBuildNotice } from "@rivi-software/deploy-watch/react";

// The browser entry, before the app renders.
startDeployWatch();

// Where the router is made (TanStack Router; `getRouter` in TanStack Start), before or after the
// watch starts. On the server it does nothing.
const router = createRouter({ routeTree });
followNewBuild(router);

// The root document.
<head>
  <HeadContent />
  <BuildMeta />
</head>;

// An error component.
function RouteCrash({ error }: ErrorComponentProps) {
  if (useChunkErrorRecovery(error)) return null;
  return <CrashScreen error={error} />;
}

// A notice, anywhere in the app.
function NewVersionNotice() {
  const notice = useNewBuildNotice();
  // Or, with modules named (below), only once a deploy changed the one on screen:
  // const notice = useNewBuildNotice({ module: moduleAt(useLocation().pathname) });
  if (!notice.show) return null;
  return (
    <aside role="status">
      A new version is available. <button onClick={notice.reload}>Reload</button>
      <button onClick={notice.dismiss}>Later</button>
    </aside>
  );
}
```

To report errors, report only what stays: `recoverFromChunkError(error).then((reloading) => reloading || report(error))`.

### A notice per module

Every deploy reaches an open tab at its next move to another page. The notice interrupts someone who stays put, so it can wait until a deploy changed the module they are in. Name your modules in the plugin: it is called for every file the browser loads lazily, with the file's path from the project root and the files that import it lazily, and returns a module's name, several, or nothing.

```ts
// vite.config.ts: one module per route file under src/routes/app/ (TanStack Router splits each).
deployWatch({
  modules: ({ id }) => /^src\/routes\/app\/([^./]+)\./.exec(id)?.[1],
});
// Or by the file that loads a section's screens: ({ importers }) => sectionsLoadedBy(importers)
```

Then give the notice the module the page shows: `useNewBuildNotice({ module: "inbox" })`. It shows once a deploy changed that module's code, and also while the tab cannot tell (below). `{ module: null }` is a page in no module, where it never shows. A deploy that changed other code still reaches the tab at its next move. Dismissed, the notice shows again once a later deploy changes the module again.

A Next.js build takes the same function: see [A notice per module with Next.js](#a-notice-per-module-with-nextjs).

### With PostHog's source map upload

PostHog's source map plugin, `@posthog/rollup-plugin`, writes a snippet into every browser chunk. [`posthogSourcemaps`](https://github.com/rivi-software/tools/tree/main/packages/posthog-tanstack-start#how-it-works) in `@rivi-software/posthog-tanstack-start` adds it to the build when `POSTHOG_PERSONAL_API_KEY` is set.

- In event mode, the plugin's default, the snippet holds the id of the release, and the release's version is the commit. Two builds of one commit stay the same, but every commit renames every chunk, a server-only commit too.
- In symbol-set mode (`releaseMode: "symbol-set"`), the snippet holds a random id, so even two builds of one commit rename every chunk.
- Either way, `client` changes with every deploy that uploads source maps. Every open tab loads the whole page at its next navigation, and a notice without `module` shows after every deploy.
- A module's fingerprint reads the snippet without its ids, so `useNewBuildNotice({ module })` still shows only once a deploy changed that module's code.

## How it works

- **The build's id.** The Vite plugin gives each build the `buildId` option, or else the commit CI builds, from the first of these that is set: `WORKERS_CI_COMMIT_SHA` (Cloudflare Workers Builds), `CF_PAGES_COMMIT_SHA` (Cloudflare Pages), `GITHUB_SHA` (GitHub Actions) and `CI_COMMIT_SHA` (GitLab CI, and the services that use its name). Elsewhere, pass the commit as `buildId`.
  - The server bundle gets the id as a define.
  - The browser's assets get `build.json` (`{ "id": "<commit>", "client": "<fingerprint>", "modules": { "<name>": "<fingerprint>" } }`), served as a static file under Vite's `base`: `/build.json`, or `/app/build.json` with `base: "/app/"`.
  - They also get a copy of it under the build's own name in the assets directory (`build.assetsDir`): `assets/deploy-watch-<id>.json`. A deploy replaces `build.json`, but a host that keeps a replaced build's assets keeps the copy too, so a tab can still read its own build's file (see _The page's own build_ below). An id that is not a plain file name (letters, digits, `_`, `.` and `-`, at most 100) gets no copy.
  - The browser bundle never holds the id, so a commit that changes no browser code renames no chunk, and two builds of one commit stay byte for byte the same. It only learns where `build.json` and the assets directory are, and reads the copy's name from the page's id.
  - A relative `base` (`./`) or a `base` on another host names no fixed path, so name it yourself: `startDeployWatch({ buildFile: "/where/build.json" })`. The tab looks for the copy in the assets directory beside it: `/where/assets/deploy-watch-<id>.json`.
  - The plugin also bundles this package into server builds (`resolve.noExternal`): a define reaches only bundled code, and Vite leaves dependencies external there by default.
  - The dev server and a local build have no id, and nothing runs. A production build in CI (`CI` set) that finds no id warns once, since the tabs open on the previous deploy will not move onto it; `buildId: ""` keeps the watch off without the warning.
- **The fingerprints.**
  - `client` covers the name and the exact content of every file of the browser build but source maps and Vite's manifests in `.vite/`. Two builds have the same `client` only when they serve the same files, so a tab on one can load every chunk it needs from the other. An app that writes its commit into its browser code gets a new `client` with every commit.
  - With `modules`, each named module's fingerprint covers what its lazily loaded files bring beyond the page that loads them: the files they import, statically or lazily, less the entry's own files and what the importers' chunks import statically. Code every page already has, such as the shell's own components, is in no module.
  - A module's fingerprint decides only whether the notice shows, so it reads what the code does. Rollup renames a chunk when any chunk it imports, even lazily, was renamed, so one changed file renames most of a bundle. The module fingerprint reads each file's content with every name of a file in the bundle taken out, and with the build's id too (the whole id, or its first seven characters alone), since an app may write its release into its code for error reports. A `buildId` shorter than seven characters, such as a CI build number, is not taken out.
  - It also reads the snippet that PostHog's source map plugin writes into each chunk without the release's id and the chunk's id, and leaves out the chunk's `//# chunkId=` comment (see _With PostHog's source map upload_ above).
- **The page's id.** `BuildMeta` renders `<meta name="deploy-watch-build">` in the document's head on the server. In the browser it reads the tag back, so hydration matches.
- **The check.** `startDeployWatch()` reads `build.json` (`no-store`, without cookies, giving up after 10 s):
  - once soon after the page loads, when the browser is idle (or after 2 s where it cannot say)
  - when the tab comes back into view, gets focus or comes back online, at most once a minute; back online after a read that got no answer (offline, or no answer within 10 s), it reads at once
  - every ten minutes while it is visible
  - after a back/forward-cache restore
  - at once when Vite's preload helper reports a chunk that failed (`vite:preloadError`)

  Once the live build has other browser code than the page's, it is new, and it stays new for the tab; later checks keep reading `build.json`, since a later deploy may change another module. An answer that is not a build file, such as a sign-in page in its place, changes nothing, so serve `build.json` to visitors who are not signed in.
- **The page's own build.** The page knows only its build's id. To compare a deploy's fingerprints with its own, it needs its own build's file, and once the tab has it, a build with the same `client` is not new:
  - The first read, soon after the page loads, most likely still finds the page's own build in `build.json`.
  - A check that finds another build there, while the tab has no file of its own yet, reads the build's own copy (`assets/deploy-watch-<id>.json`). An answer that the copy is not there (a 404 or 410, or a body that is not a build file) is final. A request that fails (a timeout, the network or a server error) is asked again at the next check, three times in all. Until the tab has the copy, it takes any other build as new; once it has it, a build with the same `client` stops being new. On Cloudflare Workers, [`@rivi-software/cloudflare-deploy`'s skew protection](https://github.com/rivi-software/tools/tree/main/packages/cloudflare-deploy#skew-protection) keeps it, with the rest of `/assets/*`, for seven days after the deploy that replaced it.
  - A tab that finds neither, because a deploy came before its first read and its host keeps no replaced files, takes any other id as new and every module as changed, as if no fingerprints were there.
- **The move.** Once the build is new:
  - `followNewBuild(router)` makes the router's next move to another path a whole-page load. It runs on `onBeforeNavigate`, after the router's blockers let the move through, and flushes the history's queued address change before it reloads, so the destination loads with one history entry. A move within the page (its search or hash) stays in place. It follows the router whether `startDeployWatch()` runs before or after it, since each move asks the watch that runs then; on the server it does nothing.
  - `useNewBuildNotice()` gives a notice its state: `show`, `dismiss` and `reload`. A reload on a page with unsaved work asks first, through the page's own `beforeunload`; if the user stays, the next click asks again. With `{ module }`, `show` waits until the new build changes that module (`isModuleChanged`).
  - `dismiss` hides the notice for the live build, and the tab remembers it, so every notice reads it, one that mounts again included (`dismissNewBuildNotice`). The notice shows again once a later build is live with other browser code than the one dismissed, or with `{ module }`, once a later build changes that module again. Each module's notice, and the one without a module, is dismissed on its own. Where the files have no fingerprints to compare, any later build shows it again.
  - `useChunkErrorRecovery(error)` (React) or `recoverFromChunkError(error)` lets an error screen that caught a missing chunk reload onto the new build instead of showing, once the tab has written the [loop guard](#how-it-works) for it. While it checks, and while the page reloads, the screen renders a placeholder. `useChunkErrorRecovery` checks each error the screen renders, also when the screen stays mounted from one error to the next. If the user stays at the unsaved-work prompt instead, `useChunkErrorRecovery` shows the error at their next key or pointer press; a screen of your own learns of it from `subscribeToReload`.
  - A chunk can also fail while the page's build, or one with its browser code, is still the live one. The file is on the server, so the browser failed to fetch it (a dropped connection), and Chromium keeps that failure for the document's life ([whatwg/html#6768](https://github.com/whatwg/html/issues/6768)). The page then reloads onto the same build, once per build in ten minutes. A second failure within them is a real fault, and the screen shows it. So does a failure while `/build.json` does not answer (offline, where a reload would leave the app) or while the tab has no session storage. A dropped connection after the ten minutes reloads the page again.
  - A failed hover or idle preload only starts the check. The page never reloads under someone reading or typing.
- **The loop guard.** Before it reloads, the tab writes the build it reloads for, and the time, into its session storage (`deploy-watch:reloaded-for`). If the page that comes back still runs another build (a server that renders the old build after the assets moved on, or a cache that still serves the old page), that build is not new to the tab again for ten minutes (`LOOP_GUARD_MS`). A loop takes seconds, so after that a check tries again: once the cache has expired, the tab moves onto the build, and a cache that serves the old page for longer costs at most one reload in ten minutes. Before the reload for a chunk of the live build, the tab writes that build and the time to `deploy-watch:chunk-retry-for`. An error screen's reload, onto either build, happens only once its guard is written. Where the browser refuses session storage (Safari with site data blocked, some embedded web views), nothing would stop a loop, so the screen shows the error instead. Without the guard, a reload from the notice, which the user starts, still happens, and so does the whole-page load at a move to another page. A bare build id, as earlier versions wrote it, holds for ten minutes from when the page loaded.
- **A reload that does not happen.** `isReloadingOntoNewBuild()` is true once either reload has started, so error reporting can drop what fails until the page is gone. The page can stay, though: the user stays at its unsaved-work prompt, or the back/forward cache brings it back. So the first key or pointer press after the reload started, or the restore, makes it false again: the notice and the next move to another page reload again, an error screen shows its error, and errors are reported again. A press during a reload that is only slow counts too: the user can start the reload again, which the browser takes as a new navigation, and an error screen that was waiting on it shows its error until the page is gone. A held key's repeats are no new press.

## Next.js

A Next.js 16 app with the App Router, built with Turbopack and deployed with [OpenNext for Cloudflare](https://opennext.js.org/cloudflare), gets the same behaviour: the next move to another page loads the whole page, the notice and the error screen work as above. Next.js has no plugin hook after its build and no event before its router moves, so the setup has four parts.

```ts
// next.config.ts
import type { NextConfig } from "next";
import { withDeployWatch } from "@rivi-software/deploy-watch/next";

const nextConfig: NextConfig = {
  /* … */
};

export default withDeployWatch(nextConfig);
```

```jsonc
// package.json: build.json goes into the assets OpenNext serves, after its build.
// With a basePath, name its directory: deploy-watch-next .open-next/assets/<basePath>
"build": "opennextjs-cloudflare build && deploy-watch-next"
```

```ts
// instrumentation-client.ts: Next.js runs it before the app hydrates.
import {
  followNewBuildOnLinks,
  followNewBuildOnTransition,
  startDeployWatch,
} from "@rivi-software/deploy-watch";

startDeployWatch();
followNewBuildOnLinks();

export const onRouterTransitionStart = followNewBuildOnTransition();
```

```tsx
// app/layout.tsx, a server component.
import { BuildMeta } from "@rivi-software/deploy-watch/react";

<html lang="en">
  <head>
    <BuildMeta />
  </head>
  <body>{children}</body>
</html>;

// app/error.tsx (and app/global-error.tsx): the error screen.
"use client";
import { useChunkErrorRecovery } from "@rivi-software/deploy-watch/react";

export default function ErrorScreen({ error }: { error: Error }) {
  if (useChunkErrorRecovery(error)) return null;
  return <CrashScreen error={error} />;
}
```

A notice is a client component with `useNewBuildNotice()`, as in [Usage](#usage). If `instrumentation-client.ts` already exports `onRouterTransitionStart`, call the function `followNewBuildOnTransition()` returns from it, with the same arguments.

### A notice per module with Next.js

`withDeployWatch` takes the same `modules` function as [the Vite plugin](#a-notice-per-module). It is called for every file the browser loads with `import()` or `next/dynamic`. It needs the build's browser source maps, since Turbopack's chunks do not name the files they came from:

```ts
// next.config.ts
export default withDeployWatch(
  { productionBrowserSourceMaps: true },
  { modules: ({ id }) => /^src\/features\/([^/]+)\//.exec(id)?.[1] }
);
```

- Next.js serves the source maps with the chunks. To keep your source private, delete them after the build, or in the config's own `compiler.runAfterProductionCompile`: `withDeployWatch` reads them before it calls yours.
- A build with an id but without source maps, or with webpack, warns and writes no module fingerprints. `useNewBuildNotice({ module })` then shows for every newer build.
- A page or layout is not a lazily loaded file, so `modules` is not called for it. A section that is a route of its own gets a fingerprint only for what it loads with `import()` or `next/dynamic`.

### How it works with Next.js

- **The build's id.** `withDeployWatch(nextConfig, { buildId?, modules? })` reads the id as the Vite plugin does, during `next build` alone; `next dev` gets none. It gives the id to the server bundles only (`compiler.defineServer`), which Turbopack applies to server components and server rendering alike. The browser gets where `build.json` and the assets directory are (`compiler.define`), under `basePath`. It adds the package to `transpilePackages`, since a define reaches only code the build bundles. It returns the config as a function of the phase, which Next.js accepts, and takes one too.
- **The build's file.** After the compile (`compiler.runAfterProductionCompile`), the config writes the build's file into Next.js's static directory, as `.next/static/deploy-watch-<id>.json`. It is served at `/_next/static/deploy-watch-<id>.json` as the page's own build's copy, which a host that keeps a replaced build's `/_next/static` files keeps too. `deploy-watch-next [assets dir]` then copies it to `build.json` at the root of the assets, `.open-next/assets` unless you name another directory. The command does not read `basePath`: with one, name the directory that holds `_next/static`, such as `deploy-watch-next .open-next/assets/docs` for the `basePath` `/docs`. A build without an id writes neither, and the command says so and exits 0.
- **The fingerprint.** `client` covers the name and content of every file in `.next/static` but source maps and the build's own `deploy-watch-<id>.json`, which differs with every build. Next.js names one directory there after its own build id, which changes with every build; its files count under one name, so a deploy that changed only the server code is not new to an open tab.
- **The module fingerprints.** With `modules`, each named module's fingerprint covers the chunks, styles and assets its lazily loaded files bring, and those they load lazily in turn. Turbopack leaves out what the page that loads them already has. As with Vite, it reads them without the names of files and without the build's id. It also leaves out what a build step writes around a chunk's modules, such as a debug id. Turbopack decides which chunk holds code that several sections share, so a change to which sections import it can change the fingerprint of each of them.
- **The move.** The App Router has no event before it moves, so two parts cover its moves:
  - `followNewBuildOnLinks()` listens to clicks on `document` before the app does. Once a newer build is live, it prevents the default of a plain click on a link to another page of the app, which `<Link>` takes as handled, so the router stays where it is. The app's own handlers still run; one that prevents the default too, to handle the click itself, keeps the tab where it is. Otherwise the tab loads the link's address as a whole page once the click is over, after writing the loop guard. A click with a modifier key or another button, on a link with a `target` or `download`, to another origin or within the page stays the router's.
  - `followNewBuildOnTransition()` gives Next.js's `onRouterTransitionStart` the other moves: back and forward load the address the browser moved to, and `router.push` or `router.replace` load the address they name; a `router.replace` takes the place of the current history entry, as it would have. Next.js goes on with a move once the hook returns, so this is the second line: the whole-page load takes over from it.
- **Missing chunks.** `isChunkLoadError` knows Turbopack's `ChunkLoadError` ("Failed to load chunk …") and webpack's ("Loading chunk … failed", "Loading CSS chunk … failed"), so `useChunkErrorRecovery` in `app/error.tsx` works as with Vite. Turbopack retries a chunk that failed on the network before it gives up. There is no `vite:preloadError`, so a failed chunk is checked when an error screen asks.
- **`BuildMeta`.** `./react` is a client module (`"use client"`), so a server component renders `BuildMeta` as a client component: the server writes the id, and the browser reads the tag back.

### Limits with Next.js

- It covers the App Router; the Pages Router is untested.
- Next.js already loads the whole page when a navigation's request reaches a server with another build id. This package moves the tab before that request, also for a page the router already prefetched, and adds the notice and the error screen's recovery.
- `deploy-watch-next` expects the assets in one directory that the host serves at the app's root, as OpenNext's are. An `assetPrefix` on another host is not supported: pass `buildFile` to `startDeployWatch` and serve `build.json` yourself.
- Whether the browser lets a whole-page load started from `onRouterTransitionStart` win over the client navigation Next.js goes on with is up to the browser; links do not depend on it, since the router never starts.

## Without a client router (Astro)

Links load whole pages, so they reach the new build on their own. A page can still miss the code it loads later: an island that hydrates on scroll, or a chunk a dynamic import brings. Add the plugin under `vite.plugins` in `astro.config.mjs`, then write the meta from the base layout and hand each failure to `recoverFromChunkError`:

```astro
---
import { BUILD_META_NAME, pageBuildId } from "@rivi-software/deploy-watch";
const build = pageBuildId();
---

{build && <meta name={BUILD_META_NAME} content={build} />}

<script>
  import { recoverFromChunkError, startDeployWatch } from "@rivi-software/deploy-watch";

  startDeployWatch();
  // Astro's island loader retries a failed import once, then reports it here.
  document.addEventListener("astro:hydration-error", (event) => {
    void recoverFromChunkError((event as CustomEvent<{ error?: unknown }>).detail?.error);
  });
  window.addEventListener("vite:preloadError", (event) => {
    void recoverFromChunkError((event as Event & { payload?: unknown }).payload);
  });
</script>
```

### With Astro's ClientRouter

ClientRouter remembers the scripts it ran by address, and a deploy renames every bundled script. Swapping in a page of another build would run that build's scripts beside the page's own: analytics a second time, every `astro:page-load` listener twice. The router fetches the next page before it swaps, so compare that page's meta with this one's and cancel the preparation when they differ. A cancelled preparation makes the router load the address itself, back and forward included. No watch is needed.

```astro
<script>
  import { BUILD_META_NAME, pageBuildId } from "@rivi-software/deploy-watch";

  const build = pageBuildId();
  document.addEventListener("astro:before-preparation", (event) => {
    // The loader sends a form; loading the address afterwards would drop what it answered.
    if (event.formData) return;
    const load = event.loader;
    event.loader = async () => {
      await load();
      if (event.defaultPrevented || event.signal.aborted) return;
      const meta = event.newDocument.querySelector<HTMLMetaElement>(`meta[name="${BUILD_META_NAME}"]`);
      if ((meta?.content ?? "") !== build) event.preventDefault();
    };
  });
</script>
```

## Exports

From `@rivi-software/deploy-watch` (browser and server; on the server, and in a build without an id, each call does nothing):

| Export | What |
| --- | --- |
| `startDeployWatch({ buildFile? })` | Starts the tab's watch; call it in the browser before the app renders |
| `followNewBuildOnLinks()` | Makes the next plain click on a link to another page of the app a whole-page load once the build is new, for a router with no event before it moves (Next.js's App Router); returns the function that stops it |
| `followNewBuildOnTransition()` | A function for Next.js's `onRouterTransitionStart`: back, forward, `router.push` and `router.replace` to another page load the whole page once the build is new |
| `followNewBuild(router)` | Makes the router's next move to another path a whole-page load once the build is new, whether the watch starts before or after it; returns the unsubscribe |
| `recoverFromChunkError(error)` | Resolves `true` when `error` is a missing chunk and the page is reloading, `false` when the error screen should show |
| `isChunkLoadError(error)` | Whether `error` is a chunk of script or style that did not load, with Vite, Turbopack or webpack |
| `isNewBuildLive()`, `subscribeToNewBuild(listener)` | Whether a newer build with other browser code is live; a listener for the moment it is, for what the tab learns after, and for a dismissed notice (returns the unsubscribe) |
| `isModuleChanged(module)` | Whether a newer build is live and changes `module`, or the tab cannot tell |
| `learnPageBuild()` | Reads `build.json` once, unless a check already has, so `isModuleChanged` can compare later deploys with the page's own build. `startDeployWatch()` calls it once the browser is idle; call it to read sooner |
| `dismissNewBuildNotice(module?)`, `isNewBuildNoticeDismissed(module?)` | Hides the notice for `module`, or the one without a module, in every notice of the tab until a later build has other code; whether it is hidden for the live build. `subscribeToNewBuild` listeners hear of a dismissal |
| `reloadOntoNewBuild(href?)` | Loads `href`, or this page again, on the live build |
| `isReloadingOntoNewBuild()`, `subscribeToReload(listener)` | Whether a reload is under way, so errors until the page is gone can go unreported; a listener for when that changes (returns the unsubscribe) |
| `isWatching()` | Whether the watch runs: a deployed build, in the browser |
| `pageBuildId()` | The page's build id: the build's on the server, the meta tag's in the browser; empty without one |
| `parseBuildFile(body)` | The `BuildFile` a parsed `build.json` describes (`id`, and `client` and `modules` when it has them), or `null` |
| `createDeployWatch(deps)` | The watch over injected dependencies (`current`, `fetchLive`, `fetchOwn?`, `now`, `storage`, `load`), for tests and other hosts |
| `BUILD_META_NAME`, `BUILD_FILE` | `deploy-watch-build` and `/build.json` |
| `CHECK_SPACING_MS`, `CHECK_INTERVAL_MS` | A minute between checks the tab's own activity starts, unless it comes back online after a check that got no answer; ten minutes between checks while it is visible |
| `RELOADED_FOR_KEY`, `CHUNK_RETRY_KEY`, `LOOP_GUARD_MS` | The session storage keys of the [loop guard](#how-it-works), and how long it holds: ten minutes |
| `linkDestination(event, here)` | Where a plain click on a link to another page of the app goes, or `null`, as `followNewBuildOnLinks` reads it |
| Types | `BuildFile`, `StartOptions`, `DeployWatch`, `DeployWatchDeps`, `NavigationEvent`, `NavigationEvents`, `RouterTransitionType` |

From `@rivi-software/deploy-watch/react` (server and browser; a client module, `"use client"`, under React Server Components):

| Export | What |
| --- | --- |
| `BuildMeta` | The `<meta>` with the page's build id, for the document's `<head>` |
| `useNewBuildNotice({ module? })` | `{ show, dismiss, reload }` for a new-version notice; with `module`, it shows only once a deploy changed that module. A dismissal holds in every notice until a later build |
| `useChunkErrorRecovery(error)` | `true` while an error screen should render a placeholder instead of the error |
| Types | `NewBuildNoticeOptions` |

From `@rivi-software/deploy-watch/vite` (Vite config):

| Export | What |
| --- | --- |
| `deployWatch({ buildId?, modules? })` | The Vite plugin, which writes `build.json` and the build's own copy; an empty `buildId` turns the watch off, and `modules` names the module of each lazily loaded file |
| `buildFileUnder(base)` | Where `build.json` is served under a `base` |
| `PACKAGE_PATTERN` | What the plugin bundles into server builds |
| Types | `DeployWatchOptions`, `LazyFile` |

From `@rivi-software/deploy-watch/next` (Next.js config, and Node after the build):

| Export | What |
| --- | --- |
| `withDeployWatch(nextConfig, { buildId?, modules? })` | Wraps a Next.js config, an object or a function of the phase: the server gets the build's id, the browser where `build.json` is, and the build its own file in `.next/static`; an empty `buildId` turns the watch off, and `modules` names the module of each lazily loaded file |
| `publishNextBuildFile(assetsDir)` | What `deploy-watch-next` does: copies the build's own file to `build.json` in `assetsDir`; resolves `{ status: "published", id, file }` or `{ status: "no-build-id" }` |
| `writeNextBuildFile(staticDir, id, modules?)`, `fingerprintNextStatic(staticDir)` | Writes the build's own file into a static directory, with the module fingerprints it is given; the `client` fingerprint of one |
| `NEXT_ASSETS_DIR`, `OPENNEXT_ASSETS`, `PACKAGE_NAME` | `_next/static`, `.open-next/assets` and the package's name in `transpilePackages` |
| Types | `WithDeployWatchOptions`, `LazyFile`, `NextConfigExport`, `DeployWatchNextConfig`, `PublishResult` |

The command `deploy-watch-next [assets dir]` copies the build's file to `build.json` in the assets directory, `.open-next/assets` by default; with a `basePath`, name `.open-next/assets/<basePath>`.

## Development

The tests in `tests/` cover the watch over injected dependencies: the spacing between checks, the shared request, the loop guard, the reload and a reload that does not happen, chunk recovery, the router's moves, the page's own build and its copy after a deploy, asked again after a request that failed, module changes and the notice's dismissal. They also cover the watch started in a stand-in browser tab, with its first read once the browser is idle and a router followed before or after it starts, an error screen's check for each error it renders (in happy-dom), the Vite plugin's hooks, a real server build against the package as npm installs it, and real browser builds whose fingerprints change only with the code each module brings. For Next.js, they cover the config and the command, the static directory's fingerprint, the link and router-transition followers (in happy-dom), Turbopack's and webpack's chunk errors, and a real `next build` of an App Router app against the package as npm installs it. In this directory, run `pnpm run test`, `pnpm run check` and `pnpm run build`.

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
