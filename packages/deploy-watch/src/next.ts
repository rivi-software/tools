import { existsSync } from "node:fs";
import { copyFile, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";

import type { NextConfig } from "next";

import {
  combine,
  commitFromEnvironment,
  digest,
  isCI,
  noBuildIdWarning,
} from "./build.js";
import { ownBuildFilePath } from "./own-build-file.js";

/** Where Next.js serves its browser files from, under its `basePath`. */
export const NEXT_ASSETS_DIR = "_next/static";

/** This package, as `transpilePackages` names it. */
export const PACKAGE_NAME = "@rivi-software/deploy-watch";

/** Where OpenNext for Cloudflare puts the static assets it serves, from the app's directory. */
export const OPENNEXT_ASSETS = ".open-next/assets";

// The phase `next build` loads the config in (`PHASE_PRODUCTION_BUILD` in `next/constants`).
const PRODUCTION_BUILD = "phase-production-build";

// The files Next.js writes into a directory named after its own build id (`_next/static/<id>/`),
// which changes with every build. Their content counts; the directory's name does not.
const NEXT_BUILD_ID_FILES = new Set([
  "_buildManifest.js",
  "_ssgManifest.js",
  "_clientMiddlewareManifest.js",
  "_clientMiddlewareManifest.json",
]);

const OWN_BUILD_FILE = /^deploy-watch-[\w.-]+\.json$/u;

export interface WithDeployWatchOptions {
  /**
   * The build's id; by default the commit CI builds, from `WORKERS_CI_COMMIT_SHA`,
   * `CF_PAGES_COMMIT_SHA`, `GITHUB_SHA` or `CI_COMMIT_SHA`. Empty turns the watch off.
   */
  buildId?: string;
}

/** A Next.js config as `next.config.ts` may export it: an object, or a function of the phase. */
export type NextConfigExport =
  | NextConfig
  | ((
      phase: string,
      context: { defaultConfig: NextConfig }
    ) => NextConfig | Promise<NextConfig>);

/** The Next.js config `withDeployWatch` returns: a function of the phase, as Next.js calls it. */
export type DeployWatchNextConfig = (
  phase: string,
  context: { defaultConfig: NextConfig }
) => Promise<NextConfig>;

/** Whether `config` is the function form of a Next.js config. */
const isConfigFunction = (
  config: NextConfigExport
): config is Exclude<NextConfigExport, NextConfig> =>
  typeof config === "function";

// `next build` may load the config more than once (its build workers), and warns each time.
let warnedNoBuildId = false;

/** Every file under `dir`, as paths from it with `/` between their parts. */
const filesUnder = async (dir: string): Promise<string[]> => {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });

  return entries
    .filter((entry) => entry.isFile())
    .map((entry) =>
      path
        .relative(dir, path.join(entry.parentPath, entry.name))
        .split(path.sep)
        .join("/")
    );
};

/**
 * The browser code's fingerprint (`client`) of a Next.js build, from the name and the exact
 * content of every file in its static directory (`.next/static`, served as `/_next/static`) but
 * source maps and the build's own deploy-watch file. Next.js names a directory there after its own
 * build id, which changes with every build; its files are read under one name for it, so two
 * builds of the same browser code have the same fingerprint.
 */
export const fingerprintNextStatic = async (
  staticDir: string
): Promise<string> => {
  const files = await filesUnder(staticDir);

  // The directories that hold Next.js's build-id files.
  const buildIdDirs = new Set(
    files.flatMap((file) => {
      const parts = file.split("/");

      return parts.length === 2 && NEXT_BUILD_ID_FILES.has(parts[1] ?? "")
        ? [parts[0]]
        : [];
    })
  );

  const fingerprints = await Promise.all(
    files
      .filter(
        (file) =>
          // The build's own file is at the top, and its pattern matches no path with a `/`.
          !file.endsWith(".map") && !OWN_BUILD_FILE.test(file)
      )
      .map(async (file) => {
        const [first = "", ...rest] = file.split("/");

        const name = buildIdDirs.has(first)
          ? ["<build-id>", ...rest].join("/")
          : file;

        return `${name}\0${digest(await readFile(path.join(staticDir, file)))}`;
      })
  );

  return combine(fingerprints);
};

/**
 * Writes the build's own `build.json` into a Next.js build's static directory, under the build's
 * own name (`deploy-watch-<id>.json`), where it is served as `/_next/static/deploy-watch-<id>.json`
 * and a host that keeps a replaced build's assets keeps it too. `deploy-watch-next` copies it to
 * `build.json` at the root of the assets after the build. Returns the file's path, or null for an
 * id that is not a plain file name.
 */
export const writeNextBuildFile = async (
  staticDir: string,
  id: string
): Promise<string | null> => {
  const name = ownBuildFilePath("", id);

  if (!name) {
    return null;
  }

  const client = await fingerprintNextStatic(staticDir);
  const file = path.join(staticDir, name);
  await writeFile(file, `${JSON.stringify({ id, client })}\n`);

  return file;
};

/**
 * Wraps a Next.js config for `@rivi-software/deploy-watch`, as the Vite plugin does a Vite build:
 *
 * - The server bundles get the build's id (`compiler.defineServer`), which `BuildMeta` writes into
 *   every page. The browser bundles never hold it, so a commit that changes no browser code
 *   renames no chunk.
 * - The browser gets where `build.json` and the assets directory are, under `basePath`
 *   (`compiler.define`).
 * - The package is bundled (`transpilePackages`), since a define reaches only bundled code.
 * - After the compile (`compiler.runAfterProductionCompile`), the build's own file goes into its
 *   static directory as `deploy-watch-<id>.json`; `deploy-watch-next` then copies it to
 *   `build.json` at the root of the assets the host serves.
 *
 * The id is the commit CI builds: `WORKERS_CI_COMMIT_SHA` on Cloudflare Workers Builds,
 * `CF_PAGES_COMMIT_SHA` on Cloudflare Pages, `GITHUB_SHA` on GitHub Actions, and `CI_COMMIT_SHA`
 * on GitLab CI and the services that share its name, read in that order. Only `next build` gets
 * it: the dev server has none, and neither has a local build, so the watch stays off. A build in
 * CI (`CI` set) that finds none warns once, unless the app passed `buildId`.
 */
export const withDeployWatch =
  (
    config: NextConfigExport = {},
    { buildId }: WithDeployWatchOptions = {}
  ): DeployWatchNextConfig =>
  async (phase, context) => {
    const resolved = isConfigFunction(config)
      ? await config(phase, context)
      : config;

    const building = phase === PRODUCTION_BUILD;
    const id = building ? (buildId ?? commitFromEnvironment()) : "";

    if (
      building &&
      !id &&
      buildId === undefined &&
      isCI() &&
      !warnedNoBuildId
    ) {
      warnedNoBuildId = true;
      console.warn(noBuildIdWarning("withDeployWatch(nextConfig, …)"));
    }

    const basePath = resolved.basePath ?? "";
    const { compiler = {} } = resolved;
    const runAfter = compiler.runAfterProductionCompile;
    const transpiled = resolved.transpilePackages ?? [];

    return {
      ...resolved,
      transpilePackages: transpiled.includes(PACKAGE_NAME)
        ? transpiled
        : [...transpiled, PACKAGE_NAME],
      compiler: {
        ...compiler,
        // Next.js writes each value into the code as a string (JSON).
        define: {
          ...compiler.define,
          __DEPLOY_WATCH_BUILD_FILE__: `${basePath}/build.json`,
          __DEPLOY_WATCH_ASSETS_DIR__: NEXT_ASSETS_DIR,
          __DEPLOY_WATCH_BASE_PATH__: basePath,
        },
        defineServer: {
          ...compiler.defineServer,
          __DEPLOY_WATCH_BUILD_ID__: id,
        },
        runAfterProductionCompile: async (metadata) => {
          await runAfter?.(metadata);

          if (id) {
            await writeNextBuildFile(
              path.resolve(metadata.projectDir, metadata.distDir, "static"),
              id
            );
          }
        },
      },
    };
  };

/** What `publishNextBuildFile` did. */
export type PublishResult =
  | { status: "published"; id: string; file: string }
  | { status: "no-build-id" };

/**
 * Copies the build's own file (`_next/static/deploy-watch-<id>.json`, which `withDeployWatch`
 * wrote) to `build.json` at the root of the assets a host serves, such as OpenNext's
 * `.open-next/assets` (with a `basePath`, the caller names `.open-next/assets/<basePath>`). Run it after the
 * build that copied Next.js's files there. A build without an id has no file, and nothing is
 * written; two of them say the directory holds more than one build, which is an error.
 */
export const publishNextBuildFile = async (
  assetsDir: string
): Promise<PublishResult> => {
  const staticDir = path.join(assetsDir, NEXT_ASSETS_DIR);

  if (!existsSync(staticDir)) {
    throw new Error(
      `${staticDir} does not exist: run deploy-watch-next after the build, on the directory that holds Next.js's _next/static.`
    );
  }

  const names = await readdir(staticDir);
  const own = names.filter((name) => OWN_BUILD_FILE.test(name));

  if (own.length === 0) {
    return { status: "no-build-id" };
  }

  const [name] = own;

  if (own.length > 1 || name === undefined) {
    throw new Error(
      `${staticDir} holds the files of more than one build (${own.join(", ")}): build into a clean directory.`
    );
  }

  const file = path.join(assetsDir, "build.json");
  await copyFile(path.join(staticDir, name), file);

  return {
    status: "published",
    id: name.slice("deploy-watch-".length, -".json".length),
    file,
  };
};
