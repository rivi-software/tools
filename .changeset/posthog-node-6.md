---
"@rivi-software/posthog-tanstack-start": major
---

`./server` and `./start` now need posthog-node 6, and no longer take posthog-node 5. The Worker passes `captureExceptionImmediate` its options object, sets its redaction as `beforeSend`, sends an event without a person with the `process_person_profile: false` option, and sends an `$ai_` event from `captureServerEvent` with `captureAiImmediate`, to PostHog's AI endpoint.

Before, an app that installed posthog-node 6 got a peer dependency warning, a deprecation error in its logs for each exception the Worker reported, and its `$ai_` events went to the analytics endpoint, which PostHog accepts only for now.

To upgrade, install posthog-node 6 and read its [migration guide](https://github.com/PostHog/posthog-js/blob/main/packages/node/MIGRATION.md). A proxy in front of PostHog has to forward `/i/v1/analytics/events` and `/i/v1/ai/events`. A stand-in passed to `installPostHogForTests` also needs `captureAiImmediate`, and its `captureExceptionImmediate` gets `(error, { distinctId, properties })`.
