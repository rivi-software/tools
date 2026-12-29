import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { SourceMap } from "node:module";
import type { SourceMapPayload } from "node:module";
import path from "node:path";
import { createContext, runInContext } from "node:vm";

import {
  combine,
  digest,
  moduleNames,
  namedIn,
  withoutNames,
} from "./build.js";
import type { NameModules } from "./build.js";

/**
 * The `modules` fingerprints of a Turbopack build. Turbopack gives a build hook no module graph,
 * so this reads it from the browser's chunks:
 *
 * - A chunk registers its modules as `push([script, id, factory, id, factory, …])` on one global.
 *   Run against a global that only records them, it gives every factory's exact code and calls none.
 * - A lazy import is a loader module, `a => a.v(b => Promise.all([…files].map(…)).then(() =>
 *   b(target)))`, which its importer calls as `a.A(loader)`, or through `a.f([request, loader, …])`
 *   for an import whose path is an expression. The files are what the import brings beyond what the
 *   page that starts it already has: Turbopack leaves out the modules that page has.
 * - Module ids are numbers, so the source maps say which file a factory came from.
 */

export interface TurbopackBuild {
  /** The app's directory. */
  projectDir: string;
  /**
   * The build's static files, as full paths, without those Next.js names after its own build id.
   * Turbopack gives every other one a name of its own, whatever its directory.
   */
  files: readonly string[];
  /** The build's deploy-watch id. */
  id: string;
  modules: NameModules;
  /** The global the chunks register on. */
  chunkGlobal: string;
}

/** What reading a build's modules gives, or why it could not. */
export type TurbopackModules =
  | { status: "fingerprinted"; modules: Record<string, string> }
  | { status: "not-turbopack" }
  | { status: "no-source-maps" };

/** A module's id in a chunk: a number, or its path in a build that keeps names. */
type ModuleId = number | string;

/** A module's code as a chunk registers it. Turbopack may merge several modules into one. */
interface Factory {
  ids: readonly ModuleId[];
  code: string;
  /** Where the code starts in its chunk. */
  start: number;
  chunk: Chunk;
}

interface Chunk {
  text: string;
  factories: Factory[];
}

/** A lazy import's loader module: the module it loads, and the files it loads for it. */
interface Loader {
  target: ModuleId;
  files: readonly string[];
}

/** A place in a factory's code. */
interface Place {
  factory: Factory;
  /** Counted from the factory's start. */
  at: number;
}

/** The source file a place came from, as the source map names it; null when it names none. */
type SourceReader = (place: Place) => string | null;

/** One lazily loaded file, from every loader that loads it. */
interface Lazy {
  importers: Set<string>;
  files: Set<string>;
}

// A module id as code writes it.
const ID = String.raw`\d+|"(?:[^"\\]|\\.)*"`;

const LOADER_START =
  /^\(?[\w$]+\)?\s*=>\s*\{\s*[\w$]+\.v\(\(?(?<load>[\w$]+)\)?\s*=>/u;

const LOADER_END = new RegExp(
  String.raw`(?<load>[\w$]+)\((?<target>${ID})\)[\s;)}]*$`,
  "u"
);

// `next/dynamic` loads a module that only re-exports the one it names: `a.n(a.i(id))`.
const REEXPORT = new RegExp(
  String.raw`^(?:function\s*)?\(?(?<context>[\w$]+)\)?\s*(?:=>\s*)?\{\s*\k<context>\.n\(\k<context>\.i\((?<target>${ID})\)\);?\s*\}$`,
  "u"
);

const LAZY_IMPORT = new RegExp(String.raw`\.A\((?<loader>${ID})\)`, "gu");

const LAZY_IMPORT_MAP =
  /\.f\(\s*\[(?<entries>(?:"(?:[^"\\]|\\.)*"|[^"\]])*)\]/gu;

const ANY_ID = new RegExp(ID, "gu");

// How a module merged with others ends: with its exports, `a.s([…], id)`.
const EXPORTS = new RegExp(String.raw`\]\s*,\s*(?<id>${ID})\s*\)`, "gu");

const SOURCE_MAP = /^\/\/# sourceMappingURL=(?<url>\S+)\s*$/mu;

// How a source map names a file of the project, and what Turbopack adds to the name of a module it
// made from one (`board.module.css [app-client] (css module)`, `nl.json.[json].cjs/…`).
const PROJECT = "turbopack:///[project]/";
const MADE_FROM = / \[[^\]]+\] \([^)]*\)$|\.\[json\]\.cjs\/.*$/u;

const parseId = (id: string): ModuleId =>
  id.startsWith('"')
    ? id.slice(1, -1).replaceAll(/\\(?<char>.)/gu, "$<char>")
    : Number(id);

/** What a chunk registers: the script it runs in, then module ids, each before its factory. */
type Registered = ModuleId | (() => void) | undefined;

const isModuleId = (entry: Registered): entry is ModuleId =>
  typeof entry === "number" || typeof entry === "string";

const isFactory = (entry: Registered): entry is () => void =>
  typeof entry === "function";

/** The factories `text` registers on `chunkGlobal`, in order. None for a file that is no chunk. */
const readChunk = (text: string, chunkGlobal: string): Chunk => {
  const chunk: Chunk = { text, factories: [] };
  const registered: (Registered | readonly Registered[])[] = [];

  // Not an array, so the runtime's own chunk, which starts the app, sees nothing to start.
  const recorder = {
    push: (entries: typeof registered) => {
      registered.push(...entries);
    },
  };

  try {
    runInContext(text, createContext({ [chunkGlobal]: recorder }));
  } catch {
    // The polyfills run at once and need a browser. They register nothing.
  }

  let ids: ModuleId[] = [];
  let end = 0;

  for (const entry of registered.flat()) {
    if (isModuleId(entry)) {
      ids.push(entry);
    } else if (isFactory(entry)) {
      const code = Function.prototype.toString.call(entry);
      const start = text.indexOf(code, end);
      end = start + code.length;
      chunk.factories.push({ ids, code, start, chunk });
      ids = [];
    }
  }

  return chunk;
};

/** `code` as a lazy import's loader, or null for any other module. */
const asLoader = (code: string, names: ReadonlySet<string>): Loader | null => {
  const start = LOADER_START.exec(code)?.groups;
  const end = LOADER_END.exec(code)?.groups;

  if (!start || !end?.target || start.load !== end.load) {
    return null;
  }

  return { target: parseId(end.target), files: namedIn(code, names) };
};

/**
 * The loaders `code` calls, each with where it does: at the call's name, which the source map gives
 * the import's own file, also where the minifier moved the import into another file's code.
 */
const lazyImportsIn = (code: string): { loader: ModuleId; at: number }[] => [
  ...[...code.matchAll(LAZY_IMPORT)].map((match) => ({
    loader: parseId(match.groups?.loader ?? ""),
    at: match.index + 1,
  })),
  ...[...code.matchAll(LAZY_IMPORT_MAP)].flatMap((match) =>
    [...(match.groups?.entries ?? "").matchAll(ANY_ID)].map(([id]) => ({
      loader: parseId(id),
      at: match.index + 1,
    }))
  ),
];

/** The part of a chunk's source map this reads itself; `SourceMap` reads the rest. */
interface ChunkMap extends SourceMapPayload {
  /** One map for each part of the chunk that has a source, by where the part starts. */
  sections?: readonly {
    offset: { line: number; column: number };
    map: { sources: readonly string[] };
  }[];
}

/** Reads a chunk's source map; null for a chunk without one. */
const sourceReader = async (
  { text }: Chunk,
  pathOf: ReadonlyMap<string, string>
): Promise<SourceReader | null> => {
  const url = SOURCE_MAP.exec(text)?.groups?.url;
  const file = pathOf.get(path.posix.basename(url ?? ""));

  if (!file) {
    return null;
  }

  const payload: ChunkMap = JSON.parse(await readFile(file, "utf-8"));
  const map = new SourceMap(payload);
  const lines = [0];

  for (
    let at = text.indexOf("\n");
    at !== -1;
    at = text.indexOf("\n", at + 1)
  ) {
    lines.push(at + 1);
  }

  /** The line and column of an offset, both from 0. */
  const position = (offset: number) => {
    const line = lines.findLastIndex((start) => start <= offset);

    return { line, column: offset - (lines[line] ?? 0) };
  };

  /** The place as the offset it was, to compare it with a factory's. */
  const offset = (line: number, column: number) => (lines[line] ?? 0) + column;

  // Turbopack writes a JSON file's module without a mapping for any place in it.
  const unmapped = (payload.sections ?? []).flatMap(
    ({ offset: { line, column }, map: { sources } }) =>
      sources.length === 1 ? [{ start: offset(line, column), sources }] : []
  );

  return ({ factory: { start, code }, at }) => {
    const place = position(start + at);
    const entry = map.findEntry(place.line, place.column);

    // The entry is the last one before the place, which for code Turbopack wrote itself may lie in
    // the module before this one.
    if (
      "originalSource" in entry &&
      offset(entry.generatedLine, entry.generatedColumn) >= start
    ) {
      return entry.originalSource;
    }

    return (
      unmapped.find(
        (section) =>
          section.start >= start && section.start < start + code.length
      )?.sources[0] ?? null
    );
  };
};

/** A source map's name for a file of the project as a path from Turbopack's root; null for any other. */
const inProject = (source: string): string | null =>
  source.startsWith(PROJECT)
    ? source.slice(PROJECT.length).replace(MADE_FROM, "")
    : null;

/**
 * Turns a source map's file names into paths from the app's directory. They start at Turbopack's
 * root, which Next.js infers (a monorepo's root, say) and tells no hook: it is the directory above
 * the app, or the app's own, that holds the most of `sources`.
 */
const pathsFromApp = (
  projectDir: string,
  sources: readonly string[]
): ((source: string) => string) => {
  const files = sources.flatMap((source) => inProject(source) ?? []);
  let root = projectDir;
  let most = 0;

  for (let dir = projectDir; ; dir = path.dirname(dir)) {
    const found = files.filter((file) => existsSync(path.join(dir, file)));

    if (found.length > most) {
      root = dir;
      most = found.length;
    }

    if (dir === path.dirname(dir)) {
      break;
    }
  }

  return (source) => {
    const file = inProject(source);

    if (file === null) {
      return source;
    }

    const absolute = path.join(root, file);
    const local = path.relative(projectDir, absolute);

    return (local.startsWith("..") ? absolute : local)
      .split(path.sep)
      .join("/");
  };
};

/** The text of every file of the build that can load others, for its fingerprint. */
const readTexts = async (
  chunks: ReadonlyMap<string, Chunk>,
  pathOf: ReadonlyMap<string, string>
): Promise<ReadonlyMap<string, string>> => {
  const styles = await Promise.all(
    [...pathOf].flatMap(([name, file]) =>
      name.endsWith(".css")
        ? [readFile(file, "utf-8").then((text) => [name, text] as const)]
        : []
    )
  );

  return new Map([
    ...styles,
    // What a build step writes around a chunk's modules (a debug id, a source map's name) is new
    // with every build, and is no part of them.
    ...[...chunks].map(
      ([name, { factories }]) =>
        [
          name,
          factories
            .map(({ ids, code }) => `${ids.join(",")}:${code}`)
            .join("\n"),
        ] as const
    ),
  ]);
};

/** `start` and every file its files name, directly or through others. */
const reachable = (
  start: Iterable<string>,
  texts: ReadonlyMap<string, string>,
  names: ReadonlySet<string>
): ReadonlySet<string> => {
  const seen = new Set(start);

  // A Set's iteration also visits what is added to it on the way.
  for (const name of seen) {
    for (const other of namedIn(texts.get(name) ?? "", names)) {
      seen.add(other);
    }
  }

  return seen;
};

/** Every loader of the build that loads files, by its own module id. */
const loadersIn = (
  factories: readonly Factory[],
  names: ReadonlySet<string>
): ReadonlyMap<ModuleId, Loader> => {
  const loaders = new Map<ModuleId, Loader>();

  for (const { ids, code } of factories) {
    const loader = asLoader(code, names);

    // A loader without files loads a module the page already has.
    if (loader && loader.files.length > 0) {
      for (const id of ids) {
        loaders.set(id, loader);
      }
    }
  }

  return loaders;
};

/** The code a loader loads: its factory, and the last place in it that its own file wrote. */
const targetOf = (
  { target, files }: Loader,
  chunks: ReadonlyMap<string, Chunk>
): Place | null => {
  const factoryOf = (id: ModuleId) =>
    files
      .flatMap((name) => chunks.get(name)?.factories ?? [])
      .find(({ ids }) => ids.includes(id));

  const first = factoryOf(target);
  const reexported = REEXPORT.exec(first?.code ?? "")?.groups?.target;
  const id = reexported ? parseId(reexported) : target;
  const factory = reexported ? factoryOf(id) : first;

  if (!factory) {
    return null;
  }

  // Merged modules follow one another, each after those it imports. A module without exports of
  // its own is the last one, or the only one.
  const exports = [...factory.code.matchAll(EXPORTS)].find(
    (match) => parseId(match.groups?.id ?? "") === id
  );

  return { factory, at: exports?.index ?? factory.code.length - 1 };
};

/**
 * Every file the build loads lazily, by its name in the source maps, with the files that import it
 * and the files of the build it brings. Null when a chunk this needs has no source map.
 */
const lazyFiles = async (
  chunks: ReadonlyMap<string, Chunk>,
  pathOf: ReadonlyMap<string, string>,
  names: ReadonlySet<string>
): Promise<ReadonlyMap<string, Lazy> | null> => {
  const factories = [...chunks.values()].flatMap((chunk) => chunk.factories);
  const loaders = loadersIn(factories, names);

  const imports = factories.flatMap((factory) =>
    lazyImportsIn(factory.code).flatMap(({ loader, at }) =>
      loaders.has(loader) ? [{ loader, place: { factory, at } }] : []
    )
  );

  const targets = [...loaders].map(([id, loader]) => ({
    id,
    loader,
    place: targetOf(loader, chunks),
  }));

  const needed = new Set(
    [...imports, ...targets].flatMap(({ place }) => place?.factory.chunk ?? [])
  );

  const readers = new Map<Chunk, SourceReader>();

  for (const chunk of needed) {
    // One at a time: a large app's source maps do not all fit in memory well.
    // oxlint-disable-next-line no-await-in-loop -- see above
    const reader = await sourceReader(chunk, pathOf);

    if (!reader) {
      return null;
    }

    readers.set(chunk, reader);
  }

  const sourceAt = (place: Place | null) =>
    place && (readers.get(place.factory.chunk)?.(place) ?? null);

  const importersOf = Map.groupBy(
    imports.flatMap(({ loader, place }) => {
      const source = sourceAt(place);

      return source === null ? [] : [{ loader, source }];
    }),
    ({ loader }) => loader
  );

  const lazy = new Map<string, Lazy>();

  for (const { id, loader, place } of targets) {
    // Code without a source (a build step's own) is still a file `modules` can name by its
    // importers. Like a bundler's virtual module, its name starts with a null character.
    const source = sourceAt(place) ?? `\0turbopack:${String(loader.target)}`;
    const file = lazy.get(source) ?? { importers: new Set(), files: new Set() };
    lazy.set(source, file);

    for (const importer of importersOf.get(id) ?? []) {
      file.importers.add(importer.source);
    }

    for (const name of loader.files) {
      file.files.add(name);
    }
  }

  return lazy;
};

/**
 * Fingerprints each module `modules` names, from the files its lazily loaded files bring, with
 * those they load lazily in turn. As in the Vite plugin, a fingerprint only decides whether a
 * notice shows, so it reads what the code does: no file names, no build id, and of a chunk only
 * its modules' code, not what is written around it.
 */
export const fingerprintTurbopackModules = async ({
  projectDir,
  files,
  id,
  modules,
  chunkGlobal,
}: TurbopackBuild): Promise<TurbopackModules> => {
  const pathOf = new Map(files.map((file) => [path.basename(file), file]));
  const allNames = new Set(pathOf.keys());

  // What a chunk or a stylesheet may load. Source maps are no code.
  const names = new Set(
    files.flatMap((file) =>
      file.endsWith(".map") ? [] : [path.basename(file)]
    )
  );

  const chunks = new Map<string, Chunk>();

  for (const name of names) {
    if (name.endsWith(".js")) {
      // oxlint-disable-next-line no-await-in-loop -- each file is run right after it is read
      const text = await readFile(pathOf.get(name) ?? "", "utf-8");
      const chunk = readChunk(text, chunkGlobal);

      if (chunk.factories.length > 0) {
        chunks.set(name, chunk);
      }
    }
  }

  if (chunks.size === 0) {
    return { status: "not-turbopack" };
  }

  const lazy = await lazyFiles(chunks, pathOf, names);

  if (!lazy) {
    return { status: "no-source-maps" };
  }

  const fromApp = pathsFromApp(projectDir, [
    ...new Set(
      [...lazy].flatMap(([source, file]) => [source, ...file.importers])
    ),
  ]);

  const filesOf = new Map<string, Set<string>>();

  for (const [source, file] of lazy) {
    const named = modules({
      id: fromApp(source),
      importers: [...file.importers].map(fromApp).toSorted(),
    });

    for (const name of moduleNames(named)) {
      filesOf.set(name, new Set([...(filesOf.get(name) ?? []), ...file.files]));
    }
  }

  const texts = await readTexts(chunks, pathOf);

  const digestOf = async (name: string) => {
    const text = texts.get(name);

    return digest(
      text === undefined
        ? await readFile(pathOf.get(name) ?? "")
        : withoutNames(text, { names: allNames, id })
    );
  };

  const fingerprints = await Promise.all(
    [...filesOf.keys()].toSorted().map(async (name) => {
      const brought = reachable(filesOf.get(name) ?? [], texts, names);

      return [
        name,
        combine(await Promise.all([...brought].map(digestOf))),
      ] as const;
    })
  );

  return {
    status: "fingerprinted",
    modules: Object.fromEntries(fingerprints),
  };
};
