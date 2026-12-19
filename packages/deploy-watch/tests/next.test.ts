import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import type { NextConfig } from "next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { runNextCli } from "../src/next-run-cli.js";
import {
  PACKAGE_NAME,
  fingerprintNextStatic,
  withDeployWatch,
  writeNextBuildFile,
} from "../src/next.js";

const BUILD = "phase-production-build";
const DEV = "phase-development-server";

const COMMIT_VARIABLES = [
  "WORKERS_CI_COMMIT_SHA",
  "CF_PAGES_COMMIT_SHA",
  "GITHUB_SHA",
  "CI_COMMIT_SHA",
];

/** An environment with only `variables` set of the ones the config reads (CI sets some itself). */
const environment = (variables: Record<string, string> = {}) => {
  for (const name of [...COMMIT_VARIABLES, "CI"]) {
    vi.stubEnv(name, variables[name] ?? "");
  }
};

/** The config `withDeployWatch` gives Next.js in `phase`. */
const resolve = (
  config: Parameters<typeof withDeployWatch>[0],
  options: Parameters<typeof withDeployWatch>[1] = {},
  phase = BUILD
): Promise<NextConfig> =>
  withDeployWatch(config, options)(phase, { defaultConfig: {} });

let dir: string;

/** Writes `files` (paths from `root`) with their contents. */
const write = (root: string, files: Record<string, string>) => {
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), content);
  }
};

/** A Next.js build's static directory, with its build-id directory named `buildId`. */
const staticDir = (buildId: string, chunk = "console.log('page')") => {
  const root = path.join(dir, ".next", "static");
  write(root, {
    "chunks/0abc.js": chunk,
    "chunks/0abc.js.map": `{"version":3,"build":"${buildId}"}`,
    "chunks/app.css": "body{margin:0}",
    [`${buildId}/_buildManifest.js`]: "self.__BUILD_MANIFEST={}",
    [`${buildId}/_ssgManifest.js`]: "self.__SSG_MANIFEST=new Set",
  });

  return root;
};

/** The build id `withDeployWatch` gives the server with `options`. */
const idOf = async (options: Parameters<typeof withDeployWatch>[1] = {}) => {
  const { compiler } = await resolve({}, options);

  return compiler?.defineServer?.__DEPLOY_WATCH_BUILD_ID__;
};

/** OpenNext's assets: Next's static directory under `_next/static`, with the build's file. */
const assets = async (id = "abc1234") => {
  const root = path.join(dir, ".open-next", "assets");
  write(root, {
    "chunks/x.js": "",
    BUILD_ID: "BUILD1",
  });
  const nextStatic = staticDir("BUILD1");
  await writeNextBuildFile(nextStatic, id);
  mkdirSync(path.join(root, "_next"), { recursive: true });
  renameSync(nextStatic, path.join(root, "_next", "static"));

  return root;
};

/** Runs the command in `dir` with `args`; its exit code and what it printed. */
const run = async (...args: string[]) => {
  const out: string[] = [];

  const code = await runNextCli(args, {
    cwd: dir,
    log: (line) => out.push(line),
    error: (line) => out.push(line),
  });

  return { code, out: out.join("\n") };
};

describe("@rivi-software/deploy-watch/next", () => {
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "deploy-watch-next-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  describe(withDeployWatch, () => {
    it("gives the server the build's id and the browser only where build.json is", async () => {
      environment({ GITHUB_SHA: "abc1234" });
      const { compiler, transpilePackages } = await resolve({});

      expect(compiler?.defineServer).toStrictEqual({
        __DEPLOY_WATCH_BUILD_ID__: "abc1234",
      });
      expect(compiler?.define).toStrictEqual({
        __DEPLOY_WATCH_BUILD_FILE__: "/build.json",
        __DEPLOY_WATCH_ASSETS_DIR__: "_next/static",
        __DEPLOY_WATCH_BASE_PATH__: "",
      });
      // A define reaches only code the build bundles.
      expect(transpilePackages).toStrictEqual([PACKAGE_NAME]);
    });

    it("reads the commit from each CI service in turn, or takes the id it is given", async () => {
      environment({ CI_COMMIT_SHA: "gitlab", CF_PAGES_COMMIT_SHA: "pages" });

      await expect(idOf()).resolves.toBe("pages");
      await expect(idOf({ buildId: "given" })).resolves.toBe("given");
    });

    it("gives the dev server no id, so the watch stays off", async () => {
      environment({ GITHUB_SHA: "abc1234" });
      const { compiler } = await resolve({}, {}, DEV);
      expect(compiler?.defineServer?.__DEPLOY_WATCH_BUILD_ID__).toBe("");
    });

    it("serves build.json and the assets under basePath", async () => {
      environment({ GITHUB_SHA: "abc1234" });
      const { compiler } = await resolve({ basePath: "/app" });

      expect(compiler?.define).toMatchObject({
        __DEPLOY_WATCH_BUILD_FILE__: "/app/build.json",
        __DEPLOY_WATCH_BASE_PATH__: "/app",
      });
    });

    it("keeps the app's own config, a function of the phase too", async () => {
      environment({ GITHUB_SHA: "abc1234" });
      const ran: string[] = [];

      const own = (phase: string): NextConfig => ({
        reactStrictMode: phase === BUILD,
        transpilePackages: ["ui", PACKAGE_NAME],
        compiler: {
          define: { APP: "app" },
          defineServer: { SECRET_FREE: "yes" },
          removeConsole: true,
          // oxlint-disable-next-line eslint/require-await -- the hook Next.js awaits
          runAfterProductionCompile: async ({ distDir }) => {
            ran.push(distDir);
          },
        },
      });

      const config = await resolve(own);
      expect(config).toMatchObject({
        reactStrictMode: true,
        transpilePackages: ["ui", PACKAGE_NAME],
        compiler: { removeConsole: true, define: { APP: "app" } },
      });
      expect(config.compiler?.defineServer).toStrictEqual({
        SECRET_FREE: "yes",
        __DEPLOY_WATCH_BUILD_ID__: "abc1234",
      });

      staticDir("BUILD1");
      await config.compiler?.runAfterProductionCompile?.({
        projectDir: dir,
        distDir: ".next",
      });
      expect(ran).toStrictEqual([".next"]);
      expect(
        existsSync(path.join(dir, ".next/static/deploy-watch-abc1234.json"))
      ).toBeTruthy();
    });

    it("writes no build file for a build without an id", async () => {
      environment();
      const config = await resolve({}, { buildId: "" });
      staticDir("BUILD1");
      await config.compiler?.runAfterProductionCompile?.({
        projectDir: dir,
        distDir: path.join(dir, ".next"),
      });
      expect(
        readdirSync(path.join(dir, ".next/static")).filter((name) =>
          name.startsWith("deploy-watch-")
        )
      ).toStrictEqual([]);
    });

    it("warns once when a build in CI finds no id, unless the app passed one", async () => {
      vi.resetModules();
      const fresh = await import("../src/next.js");

      const warn = vi.spyOn(console, "warn").mockImplementation(() => {
        // Collected, not printed.
      });

      environment({ CI: "true" });
      await fresh.withDeployWatch({}, { buildId: "" })(BUILD, {
        defaultConfig: {},
      });
      await fresh.withDeployWatch({})(DEV, { defaultConfig: {} });
      expect(warn).not.toHaveBeenCalled();

      await fresh.withDeployWatch({})(BUILD, { defaultConfig: {} });
      await fresh.withDeployWatch({})(BUILD, { defaultConfig: {} });
      expect(warn).toHaveBeenCalledOnce();
      expect(warn.mock.calls[0]?.[0]).toContain(
        "`withDeployWatch(nextConfig, { buildId })`"
      );
    });
  });

  describe("the build's file", () => {
    it("a build with the same browser code has the same client, whatever Next's own build id", async () => {
      const first = await fingerprintNextStatic(staticDir("BUILD1"));
      rmSync(path.join(dir, ".next"), { recursive: true });
      const second = await fingerprintNextStatic(staticDir("BUILD2"));
      expect(second).toBe(first);
    });

    it("other browser code, or a renamed file, changes the client; a source map does not", async () => {
      const root = staticDir("BUILD1");
      const before = await fingerprintNextStatic(root);

      writeFileSync(path.join(root, "chunks/0abc.js.map"), "{}");
      await expect(fingerprintNextStatic(root)).resolves.toBe(before);

      writeFileSync(path.join(root, "chunks/0abc.js"), "console.log('new')");
      const changed = await fingerprintNextStatic(root);
      expect(changed).not.toBe(before);

      renameSync(
        path.join(root, "chunks/0abc.js"),
        path.join(root, "chunks/1def.js")
      );
      await expect(fingerprintNextStatic(root)).resolves.not.toBe(changed);
    });

    it("the build's own file is not part of its fingerprint", async () => {
      const root = staticDir("BUILD1");
      const before = await fingerprintNextStatic(root);
      const file = await writeNextBuildFile(root, "abc1234");

      expect(file).toBe(path.join(root, "deploy-watch-abc1234.json"));
      expect(JSON.parse(readFileSync(file ?? "", "utf-8"))).toStrictEqual({
        id: "abc1234",
        client: before,
      });
      await expect(fingerprintNextStatic(root)).resolves.toBe(before);
    });

    it("an id that is not a plain file name gets no file", async () => {
      await expect(
        writeNextBuildFile(staticDir("BUILD1"), "feature/x")
      ).resolves.toBeNull();
    });
  });

  describe("deploy-watch-next", () => {
    it("copies the build's file to build.json in OpenNext's assets", async () => {
      const root = await assets();
      const { code, out } = await run();

      expect(code).toBe(0);
      expect(out).toContain(
        "Wrote .open-next/assets/build.json for build abc1234"
      );
      expect(readFileSync(path.join(root, "build.json"), "utf-8")).toBe(
        readFileSync(
          path.join(root, "_next/static/deploy-watch-abc1234.json"),
          "utf-8"
        )
      );
    });

    it("takes another directory, such as one under basePath", async () => {
      const root = await assets();
      const app = path.join(dir, "out", "app");
      mkdirSync(path.dirname(app), { recursive: true });
      renameSync(root, app);

      await expect(run("out/app")).resolves.toMatchObject({ code: 0 });
      expect(existsSync(path.join(app, "build.json"))).toBeTruthy();
    });

    it("writes nothing for a build without an id", async () => {
      write(dir, { ".open-next/assets/_next/static/chunks/x.js": "" });
      const { code, out } = await run();
      expect(code).toBe(0);
      expect(out).toContain("no id");
      expect(
        existsSync(path.join(dir, ".open-next/assets/build.json"))
      ).toBeFalsy();
    });

    it("fails on a directory without Next's files, or with two builds' files", async () => {
      await expect(run("nowhere")).resolves.toMatchObject({ code: 1 });

      const root = await assets();
      writeFileSync(
        path.join(root, "_next/static/deploy-watch-old.json"),
        '{"id":"old"}'
      );
      const { code, out } = await run();
      expect(code).toBe(1);
      expect(out).toContain("more than one build");
    });

    it("prints its usage, and refuses options it does not know", async () => {
      await expect(run("--help")).resolves.toMatchObject({ code: 0 });
      await expect(run("--assets", "x")).resolves.toMatchObject({ code: 2 });
    });
  });
});
