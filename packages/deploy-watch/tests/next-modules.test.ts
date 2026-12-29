import { readFileSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildNextApp, createNextApp, writeFiles } from "./next-app.js";

const ID = "0123456789abcdef0123456789abcdef01234567";
const NEXT_ID = "89abcdef0123456789abcdef0123456789abcdef";

const config = ({ sourceMaps = true } = {}) => ({
  "next.config.mjs": [
    'import { appendFileSync, readdirSync, rmSync } from "node:fs";',
    'import path from "node:path";',
    'import { withDeployWatch } from "@rivi-software/deploy-watch/next";',
    "const SECTIONS = {",
    '  "src/planning/module.jsx": "planning",',
    '  "src/inbox/module.jsx": "inbox",',
    '  "src/reports/module.jsx": ["reports", "exports"],',
    "};",
    "export default withDeployWatch({",
    `  productionBrowserSourceMaps: ${sourceMaps},`,
    "  compiler: {",
    // An error reporter's upload step, which deletes the source maps it has sent.
    "    runAfterProductionCompile: async ({ distDir }) => {",
    '      const chunks = path.join(distDir, "static", "chunks");',
    '      for (const file of readdirSync(chunks).filter((name) => name.endsWith(".map"))) rmSync(path.join(chunks, file));',
    "    },",
    "  },",
    "}, {",
    "  modules: (file) => {",
    '    appendFileSync("seen.jsonl", JSON.stringify(file) + "\\n");',
    "    return file.importers.flatMap((importer) => SECTIONS[importer] ?? []);",
    "  },",
    "});",
  ].join("\n"),
});

/**
 * A workspace on one page, whose sections load lazily. They reach
 * what a build does to lazy code: `next/dynamic` and `lazy`, a lazy file with a dependency
 * Turbopack merges into it, one two sections share, a nested lazy file, a style, an image, a
 * JSON file and an import whose path is an expression.
 */
const APP = {
  ...config(),
  "app/layout.jsx":
    'export default function RootLayout({ children }) { return <html lang="en"><body>{children}</body></html>; }',
  "app/page.jsx": [
    'import { Workspace } from "../src/workspace.jsx";',
    "export default function Home() { return <Workspace />; }",
  ].join("\n"),
  "src/workspace.jsx": [
    '"use client";',
    'import { useState } from "react";',
    'import { greet } from "./shared.js";',
    'import { Inbox } from "./inbox/module.jsx";',
    'import { Planning } from "./planning/module.jsx";',
    'import { exportAs } from "./reports/module.jsx";',
    "export function Workspace() {",
    '  const [section, show] = useState("");',
    "  return (",
    '    <main onClick={() => show("planning")} onBlur={() => show("inbox")} onCopy={() => exportAs("csv")}>',
    '      {greet("shell")}',
    '      {section === "planning" && <Planning />}',
    '      {section === "inbox" && <Inbox />}',
    "    </main>",
    "  );",
    "}",
  ].join("\n"),
  // oxlint-disable-next-line eslint/no-template-curly-in-string -- the fixture's own source, written to a file as it stands
  "src/shared.js": "export const greet = (who) => `hello ${who}`;",
  "src/planning/module.jsx": [
    'import dynamic from "next/dynamic";',
    'export const Planning = dynamic(() => import("./screen.jsx"));',
  ].join("\n"),
  "src/planning/screen.jsx": [
    'import { lazy } from "react";',
    'import { greet } from "../shared.js";',
    'import { format } from "../format.js";',
    'import { day } from "./day.js";',
    'import "./screen.css";',
    'const Dialog = lazy(() => import("./dialog.jsx"));',
    "export default function Screen() {",
    '  return <section className="planning">{greet("planning")}{format(day())}<Dialog /></section>;',
    "}",
  ].join("\n"),
  "src/planning/day.js":
    // oxlint-disable-next-line eslint/no-template-curly-in-string -- the fixture's own source, written to a file as it stands
    "export const day = () => `Day ${new Date().getDay()}`;",
  "src/planning/screen.css": ".planning { background: url(./grid.svg); }",
  "src/planning/grid.svg": '<svg xmlns="http://www.w3.org/2000/svg" />',
  "src/planning/dialog.jsx":
    "export default function Dialog() { return <dialog>New show</dialog>; }",
  "src/inbox/module.jsx": [
    'import { lazy } from "react";',
    'export const Inbox = lazy(() => import("./screen.jsx"));',
  ].join("\n"),
  "src/inbox/screen.jsx": [
    'import { format } from "../format.js";',
    'export default function Screen() { return <section>{format("Inbox")}</section>; }',
  ].join("\n"),
  // oxlint-disable-next-line eslint/no-template-curly-in-string -- the fixture's own source, written to a file as it stands
  "src/format.js": "export const format = (text) => `[${text}] ${Date.now()}`;",
  "src/reports/module.jsx": [
    // oxlint-disable-next-line eslint/no-template-curly-in-string -- the fixture's own source, written to a file as it stands
    "export const exportAs = (format) => import(`./formats/${format}.js`);",
    'export const columns = () => import("./columns.json");',
    "globalThis.columns = columns;",
  ].join("\n"),
  "src/reports/formats/csv.js": 'export const separator = ",";',
  "src/reports/formats/tsv.js": 'export const separator = "\\t";',
  "src/reports/columns.json": '["show", "host"]',
};

interface BuildFileBody {
  id: string;
  client: string;
  modules?: Record<string, string>;
}

interface Change {
  what: string;
  changes: Record<string, string>;
  modules: string[];
}

const CHANGES: Change[] = [
  {
    what: "a section's own file",
    changes: {
      "src/inbox/screen.jsx":
        'import { format } from "../format.js"; export default function Screen() { return <section>{format("Messages")}</section>; }',
    },
    modules: ["inbox"],
  },
  {
    what: "a dependency merged into a section",
    changes: { "src/planning/day.js": 'export const day = () => "Today";' },
    modules: ["planning"],
  },
  {
    what: "a file a section loads lazily in turn",
    changes: {
      "src/planning/dialog.jsx":
        "export default function Dialog() { return <dialog>Another show</dialog>; }",
    },
    modules: ["planning"],
  },
  {
    what: "an image a section's style names",
    changes: {
      "src/planning/grid.svg":
        '<svg xmlns="http://www.w3.org/2000/svg" width="8" />',
    },
    modules: ["planning"],
  },
  {
    what: "code two sections share",
    changes: {
      "src/format.js":
        // oxlint-disable-next-line eslint/no-template-curly-in-string -- the fixture's own source, written to a file as it stands
        "export const format = (text) => `(${text}) ${Date.now()}`;",
    },
    modules: ["inbox", "planning"],
  },
  {
    what: "code every page has",
    changes: {
      // oxlint-disable-next-line eslint/no-template-curly-in-string -- the fixture's own source, written to a file as it stands
      "src/shared.js": "export const greet = (who) => `welcome ${who}`;",
    },
    modules: [],
  },
];

let root: string;

/** The inbox's code with the build's commit, whole and short, written into it. */
const releasing = (commit: string) => ({
  // oxlint-disable-next-line eslint/no-template-curly-in-string -- the fixture's own source, written to a file as it stands
  "src/inbox/screen.jsx": `export default function Screen() { return <section title="v1+${commit}">${commit.slice(0, 7)}</section>; }`,
});

/** Builds `APP` with `changes` at `commit`: its build file, what `modules` saw, and the output. */
const buildApp = async (
  changes: Record<string, string> = {},
  commit = ID,
  bundler?: "--turbopack" | "--webpack"
) => {
  rmSync(path.join(root, "seen.jsonl"), { force: true });
  writeFiles(root, { ...APP, "seen.jsonl": "", ...changes });
  const output = await buildNextApp(root, commit, bundler);
  const staticDir = path.join(root, ".next", "static");

  const file: BuildFileBody = JSON.parse(
    readFileSync(path.join(staticDir, `deploy-watch-${commit}.json`), "utf-8")
  );

  const seen: { id: string; importers: string[] }[] = readFileSync(
    path.join(root, "seen.jsonl"),
    "utf-8"
  )
    .split("\n")
    .flatMap((line) => (line ? [JSON.parse(line)] : []))
    .toSorted((one, other) => one.id.localeCompare(other.id));

  return { file, seen, output, chunks: readdirSync(`${staticDir}/chunks`) };
};

/** The modules whose fingerprint differs between two builds. */
const changed = (before: BuildFileBody, after: BuildFileBody) =>
  Object.keys({ ...before.modules, ...after.modules }).filter(
    (name) => before.modules?.[name] !== after.modules?.[name]
  );

describe("the modules of a real Next.js build", () => {
  let base: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    root = await createNextApp(APP);
    base = await buildApp();
  }, 240_000);

  // A setup that failed made no app, and its error is the one to show.
  afterAll(() => {
    if (root) {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("calls modules for each lazily loaded file, with the files that import it", () => {
    expect(base.seen).toStrictEqual([
      { id: "src/inbox/screen.jsx", importers: ["src/inbox/module.jsx"] },
      { id: "src/planning/dialog.jsx", importers: ["src/planning/screen.jsx"] },
      { id: "src/planning/screen.jsx", importers: ["src/planning/module.jsx"] },
      { id: "src/reports/columns.json", importers: ["src/reports/module.jsx"] },
      {
        id: "src/reports/formats/csv.js",
        importers: ["src/reports/module.jsx"],
      },
      {
        id: "src/reports/formats/tsv.js",
        importers: ["src/reports/module.jsx"],
      },
    ]);
  });

  it("gives each named module a fingerprint, before the app's own step deletes the source maps", () => {
    const fingerprint = expect.stringMatching(/^[\da-f]{16}$/u);

    expect(base.file).toStrictEqual({
      id: ID,
      client: fingerprint,
      modules: {
        exports: fingerprint,
        inbox: fingerprint,
        planning: fingerprint,
        reports: fingerprint,
      },
    });
    expect(base.file.modules?.exports).toBe(base.file.modules?.reports);
    expect(base.chunks.filter((name) => name.endsWith(".map"))).toHaveLength(0);
  });

  it.each(CHANGES)(
    "a change to $what changes $modules",
    async ({ changes, modules }) => {
      const { file } = await buildApp(changes);

      expect(file.client).not.toBe(base.file.client);
      expect(changed(base.file, file)).toStrictEqual(modules);
    },
    120_000
  );

  it("a new commit alone changes no module, also when a section's code holds it", async () => {
    const before = await buildApp(releasing(ID));
    const after = await buildApp(releasing(NEXT_ID), NEXT_ID);

    expect(after.file.client).not.toBe(before.file.client);
    expect(changed(before.file, after.file)).toStrictEqual([]);
  }, 120_000);

  it("reads chunks that register on a global the config names", async () => {
    const named = APP["next.config.mjs"].replace(
      "  compiler: {",
      '  turbopack: { chunkLoadingGlobal: "shop" },\n  compiler: {'
    );

    const { file, chunks } = await buildApp({ "next.config.mjs": named });

    const code = chunks
      .filter((name) => name.endsWith(".js"))
      .map((name) =>
        readFileSync(path.join(root, ".next/static/chunks", name), "utf-8")
      );

    expect(code.join("\n")).toContain("globalThis.TURBOPACK_shop");
    expect(changed(base.file, file)).toStrictEqual([]);
  }, 120_000);

  it("without source maps, it warns and leaves the modules out", async () => {
    const { file, seen, output } = await buildApp(
      config({ sourceMaps: false })
    );

    expect(Object.keys(file)).toStrictEqual(["id", "client"]);
    expect(seen).toStrictEqual([]);
    expect(output).toContain("Set `productionBrowserSourceMaps: true`");
  }, 120_000);

  it("a webpack build warns and leaves the modules out", async () => {
    const { file, output } = await buildApp({}, ID, "--webpack");

    expect(Object.keys(file)).toStrictEqual(["id", "client"]);
    expect(output).toContain("it needs a Turbopack build");
  }, 120_000);
});
