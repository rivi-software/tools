import path from "node:path";

import { OPENNEXT_ASSETS, publishNextBuildFile } from "./next.js";

export const USAGE = `Usage: deploy-watch-next [assets dir]

Writes build.json for @rivi-software/deploy-watch at the root of a Next.js
app's static assets, from the build's own file that withDeployWatch wrote into
_next/static. Run it after the build, such as after opennextjs-cloudflare build.

  assets dir   The directory the host serves at the app's root, which holds
               _next/static. Default: ${OPENNEXT_ASSETS}. The command does
               not read basePath: with one, name ${OPENNEXT_ASSETS}/<basePath>.

The path is relative to the current directory.`;

interface Context {
  /** The directory the path is relative to. */
  cwd: string;
  log: (line: string) => void;
  error: (line: string) => void;
}

/** Runs `deploy-watch-next` with `args`; the exit code. */
export const runNextCli = async (
  args: readonly string[],
  {
    cwd = process.cwd(),
    log = console.log,
    error = console.error,
  }: Partial<Context> = {}
): Promise<number> => {
  if (args.includes("--help") || args.includes("-h")) {
    log(USAGE);

    return 0;
  }

  if (args.length > 1 || args.some((arg) => arg.startsWith("-"))) {
    error(USAGE);

    return 2;
  }

  const dir = path.resolve(cwd, args[0] ?? OPENNEXT_ASSETS);

  try {
    const result = await publishNextBuildFile(dir);

    if (result.status === "no-build-id") {
      log(
        "[deploy-watch] This build has no id, so no build.json was written and the watch is off."
      );
    } else {
      log(
        `[deploy-watch] Wrote ${path.relative(cwd, result.file)} for build ${result.id}.`
      );
    }

    return 0;
  } catch (error_) {
    error(
      `[deploy-watch] ${error_ instanceof Error ? error_.message : String(error_)}`
    );

    return 1;
  }
};
