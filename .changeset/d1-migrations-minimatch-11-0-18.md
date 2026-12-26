---
"@rivi-software/d1-migrations": patch
---

Depend on `minimatch` 11.0.18 or later instead of 11.0.12. A `[` without its `]` inside braces is now a literal `[` in `pattern`: `migrations/{*[a,*b]}` lists `x[a` and `xb]`. Before, the `]` of a later alternative closed it, so that pattern listed `xa` and left out `xb]`.
