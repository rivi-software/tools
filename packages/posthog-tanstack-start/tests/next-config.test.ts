import type { withPostHogConfig } from "@posthog/nextjs-config";
import type { NextConfig } from "next";
import { afterEach, describe, expect, it, vi } from "vitest";

import { withPostHogSourcemaps } from "../src/next-config.js";
import type {
  NextConfigContext,
  NextConfigFunction,
} from "../src/next-config.js";

type PostHogNextOptions = Parameters<typeof withPostHogConfig>[1];

/** The PostHog options each `withPostHogConfig` call got. */
// SAFETY: the stand-in below pushes the arguments it was called with, and nothing else writes here.
const created = vi.hoisted(() => [] as { options: PostHogNextOptions }[]);

// oxlint-disable-next-line anti-slop/no-module-mocking -- the helper's only seam is the module it imports: `withPostHogSourcemaps` takes no injection point and the real one would upload
vi.mock(import("@posthog/nextjs-config"), () => ({
  withPostHogConfig: (userConfig, options) => {
    const config = async (phase: string, context: NextConfigContext) =>
      // SAFETY: `withPostHogSourcemaps` always hands over an async function config.
      await (userConfig as NextConfigFunction)(phase, context);

    created.push({ options });

    return async (phase, context) => ({
      ...(await config(phase, context)),
      productionBrowserSourceMaps: true,
    });
  },
}));

const nextConfig: NextConfig = { reactStrictMode: true };

// What Next.js passes a config function, which has to reach the app's own.
const defaultConfig: NextConfig = { distDir: ".next" };

const load = async (config: ReturnType<typeof withPostHogSourcemaps>) => {
  expect(config).toBeTypeOf("function");

  // SAFETY: checked just above; a build that uploads always gets a config function.
  return await (config as NextConfigFunction)("phase-production-build", {
    defaultConfig,
  });
};

describe(withPostHogSourcemaps, () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    created.length = 0;
  });

  it("hands the config back as it is without a personal API key, as in local and verify builds", () => {
    vi.stubEnv("POSTHOG_PERSONAL_API_KEY", "");
    expect(withPostHogSourcemaps(nextConfig, { releaseName: "web" })).toBe(
      nextConfig
    );
    expect(created).toStrictEqual([]);
  });

  it("uploads through PostHog's Next.js config under the release, and deletes every map after", async () => {
    vi.stubEnv("POSTHOG_PERSONAL_API_KEY", "phx_test");
    vi.stubEnv("POSTHOG_PROJECT_ID", "321986");
    vi.stubEnv("POSTHOG_API_HOST", "");
    vi.stubEnv("GITHUB_SHA", "abc123");

    await expect(
      load(withPostHogSourcemaps(nextConfig, { releaseName: "web" }))
    ).resolves.toStrictEqual({
      reactStrictMode: true,
      productionBrowserSourceMaps: true,
    });
    expect(created.map(({ options }) => options)).toStrictEqual([
      {
        personalApiKey: "phx_test",
        projectId: "321986",
        host: "https://us.posthog.com",
        sourcemaps: {
          releaseName: "web",
          releaseVersion: "abc123",
          deleteAfterUpload: true,
        },
      },
    ]);
  });

  it("takes the region's host, the Workers Builds commit, or a version of the app's own", async () => {
    vi.stubEnv("POSTHOG_PERSONAL_API_KEY", "phx_test");
    vi.stubEnv("POSTHOG_API_HOST", "https://eu.posthog.com");
    vi.stubEnv("GITHUB_SHA", "");
    vi.stubEnv("WORKERS_CI_COMMIT_SHA", "def456");
    await load(withPostHogSourcemaps(nextConfig, { releaseName: "web" }));
    await load(
      withPostHogSourcemaps(nextConfig, {
        releaseName: "web",
        releaseVersion: "1.2.3",
      })
    );
    expect(
      created.map(({ options }) => [
        options.host,
        options.sourcemaps?.releaseVersion,
      ])
    ).toStrictEqual([
      ["https://eu.posthog.com", "def456"],
      ["https://eu.posthog.com", "1.2.3"],
    ]);
  });

  it("runs a config function of the app's own with the phase Next.js loads it in", async () => {
    vi.stubEnv("POSTHOG_PERSONAL_API_KEY", "phx_test");

    const appConfig = vi.fn<NextConfigFunction>((phase) => ({
      output: phase === "phase-production-build" ? "standalone" : undefined,
    }));

    await expect(
      load(withPostHogSourcemaps(appConfig, { releaseName: "web" }))
    ).resolves.toStrictEqual({
      output: "standalone",
      productionBrowserSourceMaps: true,
    });
    expect(appConfig).toHaveBeenCalledWith("phase-production-build", {
      defaultConfig,
    });
  });
});
