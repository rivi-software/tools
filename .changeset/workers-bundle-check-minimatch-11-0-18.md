---
"@rivi-software/workers-bundle-check": patch
---

Depend on `minimatch` 11.0.18 or later instead of 11.0.12, which fixes two kinds of glob in a rule:

- A class that starts with an escaped `^` matches a literal `^`: `src/[\^a]*.js` names `src/^a.js` and `src/a.js`. Before, it named every file that does not start with `a`, such as `src/b.js`.
- A `[` without its `]` inside braces is a literal `[`: `src/{*[a,*b]}` names `src/x[a` and `src/xb]`. Before, the `]` of a later alternative closed it, so that glob named `src/xa` and left out `src/xb]`.
