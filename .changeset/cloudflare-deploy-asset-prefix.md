---
"@rivi-software/cloudflare-deploy": minor
---

Skew protection can keep another asset path than `/assets/`, such as `/_next/static/` for a Next.js app built by OpenNext: `cloudflare-retain-assets --prefix /_next/static/`, `retainBuildAssets({ prefix })`, `readBuildFiles(clientDir, prefix)` and `isAssetRequest(request, { prefix })`. The deploy lists, uploads and removes only keys under that path, in a record of its own (`record:_next/static/`). Without a prefix nothing changes.
