import { execFile } from "node:child_process";
import { cpSync, existsSync, readFileSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildNextApp, createNextApp } from "./next-app.js";

const run = promisify(execFile);

const ID = "0123456789abcdef0123456789abcdef01234567";

/**
 * A Next.js app that uses each part of the package: the config, `BuildMeta` and `pageBuildId` in
 * the root layout (a server component), a notice and an error screen (client components), and the
 * watch in `instrumentation-client.js`.
 */
const APP = {
  "next.config.mjs": [
    'import { withDeployWatch } from "@rivi-software/deploy-watch/next";',
    "export default withDeployWatch({});",
  ].join("\n"),
  "app/layout.jsx": [
    'import { pageBuildId } from "@rivi-software/deploy-watch";',
    'import { BuildMeta } from "@rivi-software/deploy-watch/react";',
    'import { Notice } from "./notice.jsx";',
    "export default function RootLayout({ children }) {",
    "  return (",
    '    <html lang="en">',
    "      <head><BuildMeta /></head>",
    '      <body><p id="server-id">{pageBuildId() || "none"}</p><Notice />{children}</body>',
    "    </html>",
    "  );",
    "}",
  ].join("\n"),
  "app/notice.jsx": [
    '"use client";',
    'import { useNewBuildNotice } from "@rivi-software/deploy-watch/react";',
    "export function Notice() {",
    "  const notice = useNewBuildNotice();",
    '  return notice.show ? <aside role="status">A new version is available.</aside> : null;',
    "}",
  ].join("\n"),
  "app/error.jsx": [
    '"use client";',
    'import { useChunkErrorRecovery } from "@rivi-software/deploy-watch/react";',
    "export default function ErrorScreen({ error }) {",
    "  return useChunkErrorRecovery(error) ? null : <p>Something went wrong.</p>;",
    "}",
  ].join("\n"),
  "app/page.jsx":
    "export default function Home() { return <main>Home</main>; }",
  "instrumentation-client.js": [
    "import {",
    "  followNewBuildOnLinks,",
    "  followNewBuildOnTransition,",
    "  startDeployWatch,",
    '} from "@rivi-software/deploy-watch";',
    "startDeployWatch();",
    "followNewBuildOnLinks();",
    "export const onRouterTransitionStart = followNewBuildOnTransition();",
  ].join("\n"),
};

/** Every file under `dir` whose content holds `text`, as paths from `dir`. */
const filesWith = (dir: string, text: string): string[] =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .filter((file) => readFileSync(file, "utf-8").includes(text))
    .map((file) => path.relative(dir, file));

let root: string;

describe("the Next.js config in a real build", () => {
  beforeAll(async () => {
    root = await createNextApp(APP);
    await buildNextApp(root, ID);
  }, 240_000);

  // A setup that failed made no app, and its error is the one to show.
  afterAll(() => {
    if (root) {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("the server gets the build's id, in a server component and in BuildMeta's tag", () => {
    const html = readFileSync(
      path.join(root, ".next", "server", "app", "index.html"),
      "utf-8"
    );

    expect(html).toContain(`<meta name="deploy-watch-build" content="${ID}"/>`);
    expect(html).toMatch(new RegExp(`<p id="server-id">${ID}</p>`, "u"));
    expect(filesWith(path.join(root, ".next", "server"), ID)).not.toHaveLength(
      0
    );
  });

  it("the browser's files never hold the id, but the build's own file names it", () => {
    const staticDir = path.join(root, ".next", "static");
    const own = `deploy-watch-${ID}.json`;

    expect(filesWith(staticDir, ID)).toStrictEqual([own]);
    expect(
      JSON.parse(readFileSync(path.join(staticDir, own), "utf-8"))
    ).toStrictEqual({
      id: ID,
      client: expect.stringMatching(/^[\da-f]{16}$/u),
    });
    expect(filesWith(staticDir, "/build.json")).not.toHaveLength(0);
  });

  it("deploy-watch-next copies the build's file to build.json", async () => {
    // OpenNext's assets, as it copies Next.js's static directory.
    const assets = path.join(root, ".open-next", "assets");
    cpSync(
      path.join(root, ".next", "static"),
      path.join(assets, "_next", "static"),
      { recursive: true }
    );

    await run(
      process.execPath,
      [
        path.join(
          root,
          "node_modules/@rivi-software/deploy-watch/dist/next-cli.js"
        ),
      ],
      { cwd: root }
    );

    expect(existsSync(path.join(assets, "build.json"))).toBeTruthy();
    expect(
      JSON.parse(readFileSync(path.join(assets, "build.json"), "utf-8"))
    ).toMatchObject({ id: ID });
  });
});
