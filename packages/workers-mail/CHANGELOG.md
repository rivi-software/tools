# @rivi-software/workers-mail

## 1.1.2

### Patch Changes

- 3bde20b: Depend on `@opencoredev/email-sdk` 3.1.0 or later instead of 3.0.1. `sendMail` picks the same transport and falls back from SES to the binding as before. A send through SES now reuses its derived signing key for the day instead of deriving it again on every send.

## 1.1.1

### Patch Changes

- 79eca40: `sendMail`, `sendWithSes` and `sendWithBinding` now refuse an address that holds more than one address or a line break, with a `MailError` whose `code` is `validation_error`, before anything is sent. Several recipients go in an array, such as `to: ["jane@example.com", "bob@example.com"]`. A quoted name may still hold a comma or angle brackets, such as `"Doe, Jane" <jane@example.com>`.
  
  Before, `to: "Jane <a@example.com>, Bob <b@example.com>"` went to `b@example.com` alone under the name `Jane <a@example.com>, Bob`, which showed Jane's address to Bob, and the send reported success. `"a@example.com, b@example.com"` went to SES as one address, which SES refused.

## 1.1.0

### Minor Changes

- 347f447: `sendMail` and `sendRawMail` now send through SES with a configuration set, so its event destinations report the bounces and complaints of transactional mail: `sendMail(env, mail, { configurationSet: "transactional" })`, or `SES_CONFIGURATION_SET` in the Worker's env for every message. A message SES refuses still goes through the `EMAIL` binding, without a set, since Email Service has none. Before, only `sendWithSes` and `sendRawWithSes` took a set, and they never fall back to the binding. The IAM user needs `ses:SendEmail` on the set as well ([Setting up SES](https://github.com/rivi-software/tools/tree/main/packages/workers-mail#setting-up-ses)).

## 1.0.0

### Major Changes

- e686453: The package is now at 1.0.0, and its releases follow semantic versioning: a breaking change raises the major version. Nothing in the package changes in this release. Before, its 0.x versions could break in a minor release. A range such as `^0.4.0` does not pick up 1.0.0, so change it to `^1.0.0` to get this and later releases.

## 0.2.1

### Patch Changes

- 5fcdab0: The code now follows Ultracite's lint rules. It does what it did before, with the same exports and errors. The declarations differ in form: object types are interfaces, and functions are declared as constants. A type that is now an interface no longer fits a `Record<string, unknown>` parameter without a spread. In `@rivi-software/workers-coordination` and `@rivi-software/cloudflare-deploy`, an object a caller passes in, such as a Durable Object stub or a KV binding, declares its functions as properties instead of methods. Cloudflare's own bindings still fit. In `@rivi-software/workers-mail`, `fitReferences` returns an empty string for a value too long to fit that is only whitespace. It used to throw a `TypeError`.

## 0.2.0

### Minor Changes

- 1cbed8f: Add `sendRawMail`, `sendRawWithSes` and `sendRawWithBinding`, which send a message written out in full, such as signed or encrypted PGP/MIME, byte for byte, with `sendMail`'s choice of transport and fallback. The binding sends it once per recipient, and `sesOnlyHeaders` carries headers only SES takes, such as `Autocrypt`.

## 0.1.1

### Patch Changes

- e94ffc5: Add doc comments to the `Mail`, `MailAttachment`, `MailTransport`, `SentMail` and `SesConfig` types, npm keywords, and a Development section in the README.
