import type { NextConfig } from "next";

import { sourcemapUpload } from "./sourcemap-upload.js";
import type { PostHogSourcemapOptions } from "./sourcemap-upload.js";

export type { PostHogSourcemapOptions } from "./sourcemap-upload.js";

/** What Next.js passes a config function. */
export interface NextConfigContext {
  defaultConfig: NextConfig;
}

/** A Next.js config function, as `next.config.ts` may export one. */
export type NextConfigFunction = (
  phase: string,
  context: NextConfigContext
) => NextConfig | Promise<NextConfig>;

/**
 * Source maps for PostHog error tracking in a Next.js build, uploaded when POSTHOG_PERSONAL_API_KEY
 * is set (on the build that deploys; a local or verify build without it gets `nextConfig` back as
 * it is, and loads nothing of PostHog's) under `releaseName` and `releaseVersion`.
 * POSTHOG_PROJECT_ID names the project and POSTHOG_API_HOST its app host, US Cloud by default.
 *
 * With the key, it hands the config to `withPostHogConfig` from `@posthog/nextjs-config`, which
 * turns on the browser's source maps and, under Turbopack, its debug ids, and uploads the maps in
 * `next build` itself, right after the compile. Every map is deleted after the upload, before
 * anything copies the build's files (OpenNext's `.open-next/assets`), so none is ever served.
 */
export const withPostHogSourcemaps = (
  nextConfig: NextConfig | NextConfigFunction,
  sourcemapOptions: PostHogSourcemapOptions
): NextConfig | NextConfigFunction => {
  const upload = sourcemapUpload(sourcemapOptions);

  if (!upload) {
    return nextConfig;
  }

  const { release, ...options } = upload;

  const appConfig: NextConfigFunction =
    // oxlint-disable-next-line anti-slop/no-runtime-typeof -- Next.js itself takes a config as an object or a function, and tells them apart the same way
    typeof nextConfig === "function" ? nextConfig : () => nextConfig;

  return async (phase, context) => {
    // Loaded only on a build that uploads, so the package is needed nowhere else.
    const { withPostHogConfig } = await import("@posthog/nextjs-config");

    return withPostHogConfig(
      async (configPhase, configContext) =>
        await appConfig(configPhase, configContext),
      { ...options, sourcemaps: { ...release, deleteAfterUpload: true } }
    )(phase, context);
  };
};
