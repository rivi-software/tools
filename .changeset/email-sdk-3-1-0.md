---
"@rivi-software/workers-mail": patch
---

Depend on `@opencoredev/email-sdk` 3.1.0 or later instead of 3.0.1. `sendMail` picks the same transport and falls back from SES to the binding as before. A send through SES now reuses its derived signing key for the day instead of deriving it again on every send.
