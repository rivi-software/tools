import posthogRollupPlugin from "@posthog/rollup-plugin";
import type { Plugin } from "vite";

import { sourcemapUpload } from "./sourcemap-upload.js";
import type { PostHogSourcemapOptions } from "./sourcemap-upload.js";

export type { PostHogSourcemapOptions } from "./sourcemap-upload.js";

/**
 * Source maps for PostHog error tracking, uploaded when POSTHOG_PERSONAL_API_KEY is set (on the
 * build that deploys; a local or verify build without it uploads nothing) under `releaseName` and
 * `releaseVersion`. POSTHOG_PROJECT_ID names the project and POSTHOG_API_HOST its app host, US Cloud
 * by default. The browser's maps are deleted after the upload so they are never served; the
 * server's maps stay on disk, because Wrangler uploads a Worker's too (`upload_source_maps`).
 */
export const posthogSourcemaps = (
  sourcemapOptions: PostHogSourcemapOptions
): Plugin[] => {
  const upload = sourcemapUpload(sourcemapOptions);

  if (!upload) {
    return [];
  }

  const { release, ...options } = upload;

  return [
    {
      // SAFETY: the rollup plugin is a Vite plugin too; its own types do not say so.
      ...(posthogRollupPlugin({
        ...options,
        sourcemaps: { ...release, deleteAfterUpload: true },
      }) as Plugin),
      applyToEnvironment: (environment) =>
        environment.config.consumer === "client",
    },
    {
      // SAFETY: the rollup plugin is a Vite plugin too; its own types do not say so.
      ...(posthogRollupPlugin({
        ...options,
        sourcemaps: { ...release, deleteAfterUpload: false },
      }) as Plugin),
      applyToEnvironment: (environment) =>
        environment.config.consumer === "server",
    },
  ];
};
