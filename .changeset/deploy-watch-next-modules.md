---
"@rivi-software/deploy-watch": minor
---

`withDeployWatch` now takes a `modules` option, the same function as the Vite plugin's: it names the module of each file the browser loads with `import()` or `next/dynamic`. `build.json` then holds a fingerprint of each module, so `useNewBuildNotice({ module })` in a Next.js app shows only once a deploy changed that module's code. Before, a Next.js build had one fingerprint of all its browser code, so the notice for a module showed for any change to it.

It needs a Turbopack build with `productionBrowserSourceMaps: true` in the Next.js config. With `modules` set, any other build that has an id warns, writes no module fingerprints and keeps the notice as it was. `withDeployWatch` reads the source maps before it calls the config's own `compiler.runAfterProductionCompile`, so that step can still delete them.
