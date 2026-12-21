/**
 * Skew protection for a Worker's static assets. A Worker version serves only its own
 * build's files, so after a deploy a tab still running the previous build cannot load a lazily
 * imported chunk of it. Each deploy therefore copies its build's hashed client files into a KV
 * namespace first (`retainBuildAssets`, ./retain-assets.ts), and the Worker answers a request
 * under the asset path (`/assets/` for Vite, `/_next/static/` for Next.js) from that store.
 *
 * Workers Assets serves the current build's files before the Worker runs (no
 * `run_worker_first`), so only a file the current build lacks reaches this code. It uses only web
 * APIs: import it as `@rivi-software/cloudflare-deploy/previous-assets` from Worker code.
 */

/** The binding of the store in each app's Worker config. */
export const PREVIOUS_ASSETS_BINDING = "PREVIOUS_ASSETS";

/**
 * Where Vite writes a build's hashed client files (`build.assetsDir`), as a URL path: the asset
 * path unless another is named.
 */
export const ASSET_PATH_PREFIX = "/assets/";

// The store's records are `record` and `record:<asset path>`, so no asset path's keys start so.
const RECORD_PATH = "/record";

/** A path segment the asset path may not have: it would widen or leave the build directory. */
const UNSAFE_SEGMENTS = new Set(["", ".", ".."]);

/**
 * The asset path as given, once it is checked: a URL path that starts and ends with `/` and is not
 * the root, such as `/_next/static/`. The root would put every key in the store, the record
 * included, in reach of a deploy's pruning. An empty, `.` or `..` segment (`//`, `/./`, `/../`)
 * is refused too, since the deploy also reads the build directory at that path, and so is a path
 * that starts with `/record`, whose files' keys would mix with the store's records.
 */
export const assetPathPrefix = (prefix: string = ASSET_PATH_PREFIX) => {
  if (
    prefix.length < 3 ||
    !prefix.startsWith("/") ||
    !prefix.endsWith("/") ||
    prefix
      .slice(1, -1)
      .split("/")
      .some((segment) => UNSAFE_SEGMENTS.has(segment)) ||
    prefix.startsWith(RECORD_PATH)
  ) {
    throw new Error(
      `The asset path ${JSON.stringify(prefix)} is not a URL path below the root that starts and ends with /, without empty, . or .. segments and not under /record, such as /_next/static/`
    );
  }

  return prefix;
};

/** What the deploy stores beside each file's bytes. */
export interface PreviousAssetMetadata {
  contentType: string;
}

/** The part of a KV namespace binding the Worker reads with. */
export interface PreviousAssetStore {
  getWithMetadata: (
    key: string,
    type: "arrayBuffer"
  ) => Promise<{ value: ArrayBuffer | null; metadata: unknown }>;
}

/** A file's key in the store: its URL path without the leading slash (`assets/index-abc.js`). */
export const assetKey = (pathname: string) => pathname.slice(1);

// KV refuses a key longer than 512 bytes; no build file has one.
const MAX_KEY_BYTES = 512;

const notFound = () =>
  new Response("Not found", {
    status: 404,
    headers: {
      "cache-control": "no-store",
      "content-type": "text/plain; charset=utf-8",
    },
  });

/** Where `isAssetRequest` looks: the asset path, and the request's URL when it is parsed already. */
export interface AssetRequestOptions {
  /** The asset path, such as `/_next/static/` for Next.js; `/assets/` by default. */
  prefix?: string;
  url?: URL;
}

/**
 * Whether the request reads a build file under the asset path (`/assets/` unless `prefix` names
 * another, such as `/_next/static/`), which only the store may still hold. The second argument is
 * the request's parsed URL or the options.
 */
export const isAssetRequest = (
  request: Request,
  options: URL | AssetRequestOptions = {}
) => {
  const { url = new URL(request.url), prefix } =
    options instanceof URL ? { url: options } : options;

  return (
    (request.method === "GET" || request.method === "HEAD") &&
    url.pathname.startsWith(assetPathPrefix(prefix))
  );
};

/**
 * The answer to a request under the asset path that reached the Worker: the file of an earlier build
 * when the store holds it, else a 404. A build file's name carries its content hash, so a stored
 * file never changes and is cached for a year. Without a store (local development, Previews)
 * every such request is a 404.
 */
export const servePreviousAsset = async (
  request: Request,
  store: PreviousAssetStore | undefined
): Promise<Response> => {
  // The store keys a file by its name as the build wrote it, a request names it percent-encoded
  // (`Über page-1.js` as `%C3%9Cber%20page-1.js`), and a malformed escape names no file at all.
  let key: string;

  try {
    key = assetKey(decodeURIComponent(new URL(request.url).pathname));
  } catch {
    return notFound();
  }

  const found =
    store && new TextEncoder().encode(key).length <= MAX_KEY_BYTES
      ? await store.getWithMetadata(key, "arrayBuffer")
      : null;

  if (!found?.value) {
    return notFound();
  }

  // SAFETY: the deploy writes a PreviousAssetMetadata beside every file; a store written by an
  // older deploy may lack fields, which `Partial` and the fallback below allow for.
  const metadata = found.metadata as Partial<PreviousAssetMetadata> | null;

  return new Response(request.method === "HEAD" ? null : found.value, {
    headers: {
      "content-type": metadata?.contentType ?? "application/octet-stream",
      "cache-control": "public, max-age=31536000, immutable",
    },
  });
};
