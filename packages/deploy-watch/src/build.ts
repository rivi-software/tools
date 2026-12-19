import { createHash } from "node:crypto";

/**
 * What the Vite plugin (`./vite`) and the Next.js config (`./next`) share at build time: the id
 * they give a build, and how they fingerprint its browser files.
 */

// Where CI services put the commit they build, read in this order: Cloudflare Workers Builds,
// Cloudflare Pages, GitHub Actions, then GitLab CI and the services that share its name for it.
export const COMMIT_VARIABLES = [
  "WORKERS_CI_COMMIT_SHA",
  "CF_PAGES_COMMIT_SHA",
  "GITHUB_SHA",
  "CI_COMMIT_SHA",
] as const;

/** The commit CI builds, from the first of `COMMIT_VARIABLES` that is set; empty without one. */
export const commitFromEnvironment = (): string => {
  for (const name of COMMIT_VARIABLES) {
    const value = process.env[name];

    if (value) {
      return value;
    }
  }

  return "";
};

/** Whether the build runs in CI (`CI` set, and not to `false` or `0`). */
export const isCI = (): boolean => {
  const ci = process.env.CI;

  return !!ci && ci !== "false" && ci !== "0";
};

/** The warning a production build in CI without an id gives, with how to pass one in `call`. */
export const noBuildIdWarning = (call: string): string =>
  "[deploy-watch] This build has no id, so the watch is off: tabs open on the previous deploy " +
  `will not move onto it. None of ${COMMIT_VARIABLES.join(", ")} is set; pass the id as ` +
  `\`${call.replace("…", "{ buildId }")}\`, or \`buildId: ""\` to keep the watch off without ` +
  "this warning.";

/** A short fingerprint of `content`. */
export const digest = (content: string | Uint8Array): string =>
  createHash("sha256").update(content).digest("hex").slice(0, 16);

/** One fingerprint for a set of them, whatever their order. */
export const combine = (fingerprints: Iterable<string>): string =>
  digest([...fingerprints].toSorted().join("\n"));
