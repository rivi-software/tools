---
"@rivi-software/d1-migrations": patch
"@rivi-software/workers-bundle-check": patch
---

Depend on `minimatch` 11.0.12 or later instead of 11.0.9. Globs match the same files as before, and a pattern with more than one `**`, such as `a/**/b/**/c`, matches a path faster.
