---
"@rivi-software/posthog-tanstack-start": minor
---

`./vite` now takes `@posthog/rollup-plugin` 2 as well as 1.6.2 and later. Before, `npm install` stopped with a peer dependency conflict (`ERESOLVE`) in an app that had `@posthog/rollup-plugin` 2. `posthogSourcemaps` takes the same options and reads the same build env with either version. Before you move an app to version 2, read the plugin's [changelog](https://github.com/PostHog/posthog-js/blob/main/packages/rollup-plugin/CHANGELOG.md#200): it no longer reads posthog-cli's environment variables, such as `POSTHOG_CLI_DRY_RUN`.
