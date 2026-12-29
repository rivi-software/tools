import { execFile } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const packageDir = path.join(import.meta.dirname, "..");
const tsc = path.join(packageDir, "..", "..", "node_modules", ".bin", "tsc");

const next = path.join(
  packageDir,
  "node_modules",
  "next",
  "dist",
  "bin",
  "next"
);

/** Writes `files` (paths from `root`) with their contents. */
export const writeFiles = (root: string, files: Record<string, string>) => {
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), `${content}\n`);
  }
};

/**
 * Makes a Next.js app of `files`, with this package installed as npm installs it: built files in
 * the app's node_modules. The app sits in this package's directory, so Turbopack, which reads no
 * file outside the project's root (the repository, where the lockfile is), resolves Next.js and
 * React from the package's own dependencies. The caller removes the directory it returns; a setup
 * that fails removes its own.
 */
export const createNextApp = async (
  files: Record<string, string>
): Promise<string> => {
  const root = mkdtempSync(path.join(packageDir, ".next-build-"));

  try {
    const installed = path.join(
      root,
      "node_modules",
      "@rivi-software",
      "deploy-watch"
    );

    mkdirSync(installed, { recursive: true });
    await run(tsc, [
      "-p",
      path.join(packageDir, "tsconfig.build.json"),
      "--outDir",
      path.join(installed, "dist"),
    ]);
    cpSync(
      path.join(packageDir, "package.json"),
      path.join(installed, "package.json")
    );

    writeFiles(root, {
      // A package of its own: inside this package's directory, an import of the package's name would
      // otherwise resolve to this package itself, not to the copy in the app's node_modules.
      "package.json": JSON.stringify({
        name: "next-app",
        private: true,
        type: "module",
      }),
      ...files,
    });
  } catch (error) {
    rmSync(root, { recursive: true, force: true });

    throw error;
  }

  return root;
};

/** Builds the app in `root` as CI would build `commit`; what the build wrote to the terminal. */
export const buildNextApp = async (
  root: string,
  commit: string,
  bundler: "--turbopack" | "--webpack" = "--turbopack"
): Promise<string> => {
  rmSync(path.join(root, ".next"), { recursive: true, force: true });

  const { stdout, stderr } = await run(
    process.execPath,
    [next, "build", bundler, root],
    {
      cwd: root,
      env: {
        ...process.env,
        // The commit variables that rank above GITHUB_SHA must not reach the build.
        WORKERS_CI_COMMIT_SHA: "",
        CF_PAGES_COMMIT_SHA: "",
        CI_COMMIT_SHA: "",
        GITHUB_SHA: commit,
        NEXT_TELEMETRY_DISABLED: "1",
      },
    }
  );

  return `${stdout}${stderr}`;
};
