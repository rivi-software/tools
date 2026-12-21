import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import type { CloudflareApi, KvEntry } from "./cloudflare-api.js";
import { requireCloudflareAccountId } from "./deploy-env.js";
import type { Env } from "./deploy-env.js";
import {
  ASSET_PATH_PREFIX,
  PREVIOUS_ASSETS_BINDING,
  assetKey,
  assetPathPrefix,
} from "./previous-assets.js";
import type { PreviousAssetMetadata } from "./previous-assets.js";

/**
 * The deploy half of skew protection (./previous-assets.ts): before a Worker version
 * goes live, its build's hashed client files go into the app's KV store, so they can still be
 * served once a later deploy has replaced them. A file stays until `RETAIN_DAYS` after the first
 * deploy without it went live; then the deploy removes it.
 */

/** How long a tab on a superseded build can still load that build's files. */
export const RETAIN_DAYS = 7;

/**
 * The store's record of its files: each key with the time the first deploy without it went live,
 * or `null` while the live build has it.
 */
export const RECORD_KEY = "record";

/**
 * The key of the record for the files under an asset path: `record` for `/assets/`, and
 * `record:<path without the leading slash>` for another (`record:_next/static/`), so builds that
 * keep different asset paths in one store never rewrite each other's record.
 */
export const recordKey = (prefix: string = ASSET_PATH_PREFIX) =>
  assetPathPrefix(prefix) === ASSET_PATH_PREFIX
    ? RECORD_KEY
    : `${RECORD_KEY}:${assetKey(prefix)}`;

/**
 * The asset path a record key belongs to: `/assets/` for `record`, `/<path>` for
 * `record:<path>/`, and `undefined` for a key that is no record. An asset path ends with `/`, so
 * a key that does not is no record.
 */
export const recordPrefix = (key: string) => {
  if (key === RECORD_KEY) {
    return ASSET_PATH_PREFIX;
  }

  return key.startsWith(`${RECORD_KEY}:`) && key.endsWith("/")
    ? `/${key.slice(RECORD_KEY.length + 1)}`
    : undefined;
};

/**
 * Refuses an asset path that nests with one another deploy keeps in the same store (`/assets/`
 * and `/assets/chunks/`): listing the shorter one also lists the longer one's files, so its
 * deploy would age and remove files the other build still serves.
 */
export const assertSeparateAssetPath = (
  prefix: string,
  recordKeys: string[]
) => {
  for (const key of recordKeys) {
    const other = recordPrefix(key);

    if (
      other !== undefined &&
      other !== prefix &&
      (other.startsWith(prefix) || prefix.startsWith(other))
    ) {
      throw new Error(
        `The asset path ${prefix} overlaps ${other}, which this store keeps too (${key}). Give each asset path a store of its own, or paths that do not contain each other.`
      );
    }
  }
};

export interface AssetRecord {
  /** The build the last deploy put live, for a person reading the store. */
  build: string;
  at: string;
  files: Record<string, string | null>;
}

export interface RetentionPlan {
  record: AssetRecord;
  /** The build's files the store does not hold yet. */
  upload: string[];
  /** Stored files no tab needs any more. */
  remove: string[];
}

const DAY_MS = 86_400_000;

/**
 * What the store holds after this deploy. A file of the build is live; a file that was live
 * stops being live now; a stored file the record does not know (the first deploy, a lost record,
 * a deploy that stopped before recording) counts from now too, so nothing a tab may need is
 * removed early. Content-hashed names give a key the same bytes in every build that has it.
 */
export const planRetention = (input: {
  record: AssetRecord | null;
  build: string;
  files: string[];
  stored: string[];
  now: Date;
  retainDays?: number;
}): RetentionPlan => {
  const at = input.now.toISOString();

  const cutoff =
    input.now.getTime() - (input.retainDays ?? RETAIN_DAYS) * DAY_MS;

  const live = new Set(input.files);
  const known = input.record?.files ?? {};
  const files: Record<string, string | null> = {};

  for (const key of new Set([
    ...Object.keys(known),
    ...input.stored,
    ...input.files,
  ])) {
    if (live.has(key)) {
      files[key] = null;
    } else {
      const since = known[key] ?? at;

      if (Date.parse(since) > cutoff) {
        files[key] = since;
      }
    }
  }

  const stored = new Set(input.stored);

  return {
    record: { build: input.build, at, files },
    upload: input.files.filter((key) => !stored.has(key)),
    remove: input.stored.filter((key) => !(key in files)),
  };
};

const isSince = (value: unknown): value is string | null =>
  value === null ||
  (typeof value === "string" && !Number.isNaN(Date.parse(value)));

const isAssetRecord = (value: unknown): value is AssetRecord => {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  // SAFETY: `value` is a parsed JSON object, so each field below is read as `unknown` and checked
  const record = value as Partial<AssetRecord>;

  return (
    typeof record.build === "string" &&
    typeof record.at === "string" &&
    typeof record.files === "object" &&
    record.files !== null &&
    Object.values(record.files).every(isSince)
  );
};

export const parseAssetRecord = (text: string): AssetRecord => {
  const value: unknown = JSON.parse(text);

  if (!isAssetRecord(value)) {
    throw new Error("The store's record is not an asset record");
  }

  return value;
};

const CONTENT_TYPES = new Map(
  Object.entries({
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".wasm": "application/wasm",
    ".woff2": "font/woff2",
    ".woff": "font/woff",
    ".ttf": "font/ttf",
    ".otf": "font/otf",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".avif": "image/avif",
    ".ico": "image/x-icon",
    ".mp3": "audio/mpeg",
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".txt": "text/plain; charset=utf-8",
  })
);

export const contentTypeOf = (key: string) =>
  CONTENT_TYPES.get(path.extname(key).toLowerCase()) ??
  "application/octet-stream";

/**
 * The store keys of a build's files: everything under the asset path in the build directory
 * (`<clientDir>/assets/`, or `<clientDir>/_next/static/` for the prefix `/_next/static/`) except
 * source maps, which are never served.
 */
export const readBuildFiles = async (
  clientDir: string,
  prefix: string = ASSET_PATH_PREFIX
) => {
  const root = path.join(clientDir, assetPathPrefix(prefix));

  const entries = await readdir(root, {
    recursive: true,
    withFileTypes: true,
  }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") {
      throw new Error(`No build files in ${root}`);
    }

    throw error;
  });

  return entries
    .filter((entry) => entry.isFile() && !entry.name.endsWith(".map"))
    .map((entry) => {
      const file = path.relative(
        clientDir,
        path.join(entry.parentPath, entry.name)
      );

      return assetKey(`/${file.split(path.sep).join("/")}`);
    })
    .toSorted();
};

/** The parts of a Wrangler deploy config (`dist/server/wrangler.json`) the store is found by. */
export interface AssetDeployConfig {
  account_id?: string;
  assets?: { directory?: string };
  kv_namespaces?: { binding: string; id?: string }[];
}

/**
 * The account, store and build directory of a deploy config, whose `assets.directory` is relative
 * to the config file. Refuses a config without the `PREVIOUS_ASSETS` namespace or static assets.
 */
export const previousAssetsTarget = (
  config: AssetDeployConfig,
  configPath: string,
  env: Env = process.env
) => {
  const namespaceId = config.kv_namespaces?.find(
    (entry) => entry.binding === PREVIOUS_ASSETS_BINDING
  )?.id;

  if (!namespaceId) {
    throw new Error(
      `${configPath} binds no ${PREVIOUS_ASSETS_BINDING} KV namespace by id`
    );
  }

  if (!config.assets?.directory) {
    throw new Error(`${configPath} serves no static assets`);
  }

  return {
    accountId: config.account_id ?? requireCloudflareAccountId(env),
    namespaceId,
    clientDir: path.resolve(path.dirname(configPath), config.assets.directory),
  };
};

const USAGE =
  "Usage: cloudflare-retain-assets --config <path to the deploy's wrangler.json> [--prefix <asset path, /assets/ by default>]";

const FLAGS = new Set(["--config", "--prefix"]);

/**
 * The arguments of `cloudflare-retain-assets`: `--config <path>`, and `--prefix <asset path>` when
 * given, each once as `--flag value` in any order. Anything else is a usage error.
 */
export const parseRetainAssetsArgs = (args: string[]) => {
  const values = new Map<string, string>();

  for (let index = 0; index < args.length; index += 2) {
    const [flag, value] = [args[index], args[index + 1]];

    if (
      !flag ||
      !FLAGS.has(flag) ||
      values.has(flag) ||
      !value ||
      value.startsWith("--")
    ) {
      throw new Error(USAGE);
    }

    values.set(flag, value);
  }

  const configPath = values.get("--config");

  if (!configPath) {
    throw new Error(USAGE);
  }

  return { configPath, prefix: values.get("--prefix") };
};

// The bulk API takes 10,000 pairs and 100 MB a request; Wrangler sends 1,000.
const BATCH_KEYS = 1000;
const BATCH_BYTES = 50_000_000;

/**
 * Keeps this build's client files in the store and removes those no tab needs any more. Run it
 * before the Worker version that serves the build goes live. Uploads come first and the record
 * last, so a run that stops halfway is repeated in full by the next one.
 */
export const retainBuildAssets = async (input: {
  api: Pick<CloudflareApi, "kv">;
  namespaceId: string;
  clientDir: string;
  /** A label for the build, such as its commit. */
  build: string;
  /**
   * The URL path of the build's hashed files, such as `/_next/static/` for Next.js; `/assets/`
   * by default. The deploy uploads, lists and removes only keys under it, in a record of its own.
   */
  prefix?: string;
  now?: Date;
  retainDays?: number;
  log?: (line: string) => void;
}): Promise<RetentionPlan> => {
  const { kv } = input.api;
  const prefix = assetPathPrefix(input.prefix);
  const record = recordKey(prefix);

  const [files, recordText, stored, recordKeys] = await Promise.all([
    readBuildFiles(input.clientDir, prefix),
    kv.getText(input.namespaceId, record),
    kv.listKeys(input.namespaceId, { prefix: assetKey(prefix) }),
    kv.listKeys(input.namespaceId, { prefix: RECORD_KEY }),
  ]);

  assertSeparateAssetPath(prefix, recordKeys);

  const plan = planRetention({
    record: recordText === undefined ? null : parseAssetRecord(recordText),
    build: input.build,
    files,
    stored,
    now: input.now ?? new Date(),
    retainDays: input.retainDays,
  });

  let batch: KvEntry[] = [];
  let bytes = 0;

  for (const key of plan.upload) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- files are read one at a time, so a large build never holds every file in memory at once
    const bytesRead = await readFile(path.join(input.clientDir, key));
    const value = bytesRead.toString("base64");

    if (
      batch.length === BATCH_KEYS ||
      (batch.length && bytes + value.length > BATCH_BYTES)
    ) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- a batch is sent before the next one is collected, to stay inside the bulk API's size limits
      await kv.putMany(input.namespaceId, batch);
      batch = [];
      bytes = 0;
    }

    const metadata: PreviousAssetMetadata = { contentType: contentTypeOf(key) };
    batch.push({ key, value, base64: true, metadata });
    bytes += value.length;
  }

  if (batch.length) {
    await kv.putMany(input.namespaceId, batch);
  }

  for (let index = 0; index < plan.remove.length; index += BATCH_KEYS) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- deletes go one batch at a time, to stay inside the bulk API's size limits
    await kv.deleteMany(
      input.namespaceId,
      plan.remove.slice(index, index + BATCH_KEYS)
    );
  }

  await kv.putMany(input.namespaceId, [
    { key: record, value: JSON.stringify(plan.record) },
  ]);

  const kept = Object.values(plan.record.files).filter(
    (since) => since !== null
  ).length;

  input.log?.(
    `Earlier builds' client files: ${files.length} in this build (${plan.upload.length} new), ` +
      `${kept} kept from earlier builds, ${plan.remove.length} removed.`
  );

  return plan;
};
