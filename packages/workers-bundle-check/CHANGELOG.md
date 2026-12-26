# @rivi-software/workers-bundle-check

## 1.0.4

### Patch Changes

- 398685a: Depend on `minimatch` 11.0.18 or later instead of 11.0.12, which fixes two kinds of glob in a rule:
  
  - A class that starts with an escaped `^` matches a literal `^`: `src/[\^a]*.js` names `src/^a.js` and `src/a.js`. Before, it named every file that does not start with `a`, such as `src/b.js`.
  - A `[` without its `]` inside braces is a literal `[`: `src/{*[a,*b]}` names `src/x[a` and `src/xb]`. Before, the `]` of a later alternative closed it, so that glob named `src/xa` and left out `src/xb]`.

## 1.0.3

### Patch Changes

- 192e003: Depend on `minimatch` 11.0.12 or later instead of 11.0.9. Globs match the same files as before, and a pattern with more than one `**`, such as `a/**/b/**/c`, matches a path faster.

## 1.0.2

### Patch Changes

- 3bde20b: Depend on `minimatch` 11.0.9 or later instead of 11.0.8. A numeric brace range inside a `!()`, `*()` or `+()` extglob, such as `!(v{1..3}).sql`, now expands. Before, it stayed unexpanded and matched as written. Other globs match the same files as before.

## 1.0.1

### Patch Changes

- 8e2b98b: Depend on `minimatch` 11.0.8 or later instead of 11.0.5. A long pattern with many wildcards, such as `*a*a*a*a*b`, compiles faster ([GHSA-cf2h-pxjq-68xw](https://github.com/isaacs/minimatch/security/advisories/GHSA-cf2h-pxjq-68xw)). Before, its compile time grew with the square of the pattern's length. A pattern part with more than 256 extglobs, such as `?(a)` repeated, now throws `TypeError: pattern has too many extglobs` instead of overflowing the call stack. In a pattern with braces, such as `{a,b}/\\*`, an escaped backslash stays a literal backslash. Before, it could escape the next character instead. Other globs match the same files as before.

## 1.0.0

### Major Changes

- e686453: The package is now at 1.0.0, and its releases follow semantic versioning: a breaking change raises the major version. Nothing in the package changes in this release. Before, its 0.x versions could break in a minor release. A range such as `^0.4.0` does not pick up 1.0.0, so change it to `^1.0.0` to get this and later releases.

## 0.3.2

### Patch Changes

- cee8392: Depend on `minimatch` 11.0.5 or later instead of 11.0.4. Globs match the same files as before, and a pattern with a numeric brace range of 100 or more values, such as `{0..999}`, compiles faster.

## 0.3.1

### Patch Changes

- 2a9a844: The check now finds a `sourceMappingURL` comment that other comments follow, such as `//# debugId=…` or `//# sourceURL=…`. Only whitespace and comments may come after it, so a comment that code follows still does not count. Before, the comment had to end the file. A served script that carried its map inline and ended with `//# debugId=…` passed the check unreported, and in `serverDir` a map named anything but `<file>.map` was not found, so the module rules reported `missing-source-map`.

## 0.3.0

### Minor Changes

- 2f10434: A secret pattern can now say whether a value it matched is one: `SecretPattern` takes an optional `verify(value)`, and the check reports a value only when `verify` returns `true`. The built-in Cloudflare patterns use it for the user and account API tokens (`cfut_`, `cfat_`) and the Access service token secrets (`cfast_`), whose last 8 characters are the CRC32 of the 40 before them. Before, any string of that shape failed the check, whether or not its checksum held, such as a made-up example token in a docs page. A Global API key (`cfk_`) is still found by its shape alone. The package now needs Node 22.2 or later, for `zlib.crc32`.

## 0.2.0

### Minor Changes

- a48e2de: The secret check finds Cloudflare's own credentials in their prefixed formats: a Global API key (`cfk_`), a user or account API token (`cfut_`, `cfat_`) and an Access service token secret (`cfast_`). A `CLOUDFLARE_API_TOKEN` that a `define` or an `import.meta.env` read inlines into the build now fails the check. Credentials in the older format, without a prefix, still have no shape to find.

### Patch Changes

- 12d6145: The check now follows symbolic links as Wrangler does. Before, it passed over every link in the assets directory, though Wrangler serves a link to a file as that file, so a linked `.map` file or `.env` was served unreported. A link to a file in the assets now counts as the file, a link to a directory serves the files in it, and a report names each by its path in the assets directory. In `serverDir`, a link to a file is read too, and a link to a directory is not followed, on every Node version.

## 0.1.3

### Patch Changes

- 5fcdab0: The code now follows Ultracite's lint rules. It does what it did before, with the same exports and errors. The declarations differ in form: object types are interfaces, and functions are declared as constants. A type that is now an interface no longer fits a `Record<string, unknown>` parameter without a spread. In `@rivi-software/workers-coordination` and `@rivi-software/cloudflare-deploy`, an object a caller passes in, such as a Durable Object stub or a KV binding, declares its functions as properties instead of methods. Cloudflare's own bindings still fit. In `@rivi-software/workers-mail`, `fitReferences` returns an empty string for a value too long to fit that is only whitespace. It used to throw a `TypeError`.

## 0.1.2

### Patch Changes

- cedacc0: Depend on `minimatch` 11 instead of 10. Globs match the same files as before.

## 0.1.1

### Patch Changes

- e1eda68: Add doc comments to the fields of each `WorkerBundleProblem` kind, to `WorkerBundleReport`'s `problems`, to `SecretPattern`'s `name` and `pattern`, and to `BundledModule`'s `path` and `bytes`, so an editor shows them. This is the first version the release workflow publishes, with npm provenance; 0.1.0 was published by hand.
