import { createHash } from "node:crypto";

/**
 * What the Vite plugin (`./vite`) and the Next.js config (`./next`) share at build time: the id
 * they give a build, how they name its modules, and how they fingerprint its browser files.
 */

/** A file the browser loads lazily (a dynamic import's target), as `modules` sees it. */
export interface LazyFile {
  /**
   * Its path from the project root, with any query: `src/planning/screen.tsx`, or TanStack
   * Router's `src/routes/inbox.tsx?tsr-split=component`.
   */
  id: string;
  /** The files that import it lazily, as paths from the project root. */
  importers: readonly string[];
}

/** What `modules` answers for one lazily loaded file. */
export type ModuleNames = string | readonly string[] | null | undefined;

/** The `modules` option: names the module, or modules, a lazily loaded file belongs to. */
export type NameModules = (file: LazyFile) => ModuleNames;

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

/** Whether `modules` named one module rather than a list of them. */
const isOneName = (named: ModuleNames): named is string =>
  typeof named === "string";

/** The modules `modules` named, as a list. */
export const moduleNames = (named: ModuleNames): readonly string[] =>
  isOneName(named) ? [named] : (named ?? []);

// A run of the characters an output file's name is made of. For a module's fingerprint, replacing
// every run that is a file of the build leaves a file's own content: a chunk whose code did not
// change keeps its fingerprint, although the bundler renames it when a chunk it imports, even
// lazily, was renamed. A run with the build's whole id in it, or that is its short form (a commit's
// first seven characters), goes too: an app may write its release into its browser code for error
// reports, which changes with every commit. An id shorter than that (a CI build number) stays, so
// that runs which merely contain it do not hide a change.
const NAME_RUN = /[\w$.~@+-]+/gu;
const SHORT_ID = 7;

/** Takes the names of the build's files (`names`) and its `id` out of a file's text. */
export const withoutNames = (
  text: string,
  { names, id }: { names: ReadonlySet<string>; id: string }
): string => {
  const short = id.length >= SHORT_ID ? id.slice(0, SHORT_ID) : null;

  return text.replaceAll(NAME_RUN, (run) =>
    names.has(run) || (short !== null && (run === short || run.includes(id)))
      ? "\0"
      : run
  );
};

/** The files among `names` that `text` names. */
export const namedIn = (text: string, names: ReadonlySet<string>): string[] => [
  ...new Set(text.match(NAME_RUN)?.filter((run) => names.has(run))),
];
