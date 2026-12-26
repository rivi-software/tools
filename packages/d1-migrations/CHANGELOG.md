# @rivi-software/d1-migrations

## 1.0.4

### Patch Changes

- 398685a: Depend on `minimatch` 11.0.18 or later instead of 11.0.12. A `[` without its `]` inside braces is now a literal `[` in `pattern`: `migrations/{*[a,*b]}` lists `x[a` and `xb]`. Before, the `]` of a later alternative closed it, so that pattern listed `xa` and left out `xb]`.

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

## 0.1.4

### Patch Changes

- cee8392: Depend on `minimatch` 11.0.5 or later instead of 11.0.4. Globs match the same files as before, and a pattern with a numeric brace range of 100 or more values, such as `{0..999}`, compiles faster.

## 0.1.3

### Patch Changes

- 5fcdab0: The code now follows Ultracite's lint rules. It does what it did before, with the same exports and errors. The declarations differ in form: object types are interfaces, and functions are declared as constants. A type that is now an interface no longer fits a `Record<string, unknown>` parameter without a spread. In `@rivi-software/workers-coordination` and `@rivi-software/cloudflare-deploy`, an object a caller passes in, such as a Durable Object stub or a KV binding, declares its functions as properties instead of methods. Cloudflare's own bindings still fit. In `@rivi-software/workers-mail`, `fitReferences` returns an empty string for a value too long to fit that is only whitespace. It used to throw a `TypeError`.

## 0.1.2

### Patch Changes

- cedacc0: Depend on `minimatch` 11 instead of 10. Globs match the same files as before.

## 0.1.1

### Patch Changes

- 5c92074: Add doc comments to the `ReadD1MigrationsOptions`, `BundleD1MigrationsOptions`, `BundleD1MigrationsResult`, `MigrateD1Result`, `JournalOptions`, `JournalEntry`, `JournalCheck` and `JournalUpdate` types, and to `BundleD1MigrationsResult`'s `table` and `migrations`, so an editor shows them. This is the first version the release workflow publishes, with npm provenance; 0.1.0 was published by hand.
