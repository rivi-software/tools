---
"@rivi-software/deploy-watch": patch
---

A module's fingerprint in `build.json` now reads Vite's preload marker (`__VITE_PRELOAD__`) without the hash Vite 8.4 adds to it. `useNewBuildNotice({ module })` then shows only once a deploy changed that module's code, wherever the build ran. Before, with Vite 8.4 or later, the hash changed with the directory the project was built in, so the same code built on another runner or in another checkout gave every module with a lazy import a new fingerprint, and its notice showed after a deploy that changed nothing in it. The `client` fingerprint still changes in that case, since Vite 8.4 also names the chunks after that directory.
