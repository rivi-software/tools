---
"@rivi-software/d1-migrations": patch
"@rivi-software/workers-bundle-check": patch
---

Depend on `minimatch` 11.0.9 or later instead of 11.0.8. A numeric brace range inside a `!()`, `*()` or `+()` extglob, such as `!(v{1..3}).sql`, now expands. Before, it stayed unexpanded and matched as written. Other globs match the same files as before.
