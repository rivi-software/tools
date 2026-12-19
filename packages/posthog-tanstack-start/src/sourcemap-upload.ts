export interface PostHogSourcemapOptions {
  /** The release the maps belong to in PostHog, such as the app's name. */
  releaseName: string;
  /**
   * The release's version: by default the commit CI builds, `GITHUB_SHA`, or
   * `WORKERS_CI_COMMIT_SHA` on Cloudflare Workers Builds.
   */
  releaseVersion?: string;
}

/** What PostHog's build plugins take to upload, from the build's environment. */
export interface SourcemapUpload {
  personalApiKey: string;
  projectId: string | undefined;
  host: string;
  release: { releaseName: string; releaseVersion: string | undefined };
}

/**
 * The upload's settings from the build's environment, or null without POSTHOG_PERSONAL_API_KEY:
 * a local or verify build uploads nothing. POSTHOG_PROJECT_ID names the project and
 * POSTHOG_API_HOST its app host, US Cloud by default.
 */
export const sourcemapUpload = ({
  releaseName,
  releaseVersion = process.env.GITHUB_SHA || process.env.WORKERS_CI_COMMIT_SHA,
}: PostHogSourcemapOptions): SourcemapUpload | null => {
  const personalApiKey = process.env.POSTHOG_PERSONAL_API_KEY;

  if (!personalApiKey) {
    return null;
  }

  return {
    personalApiKey,
    projectId: process.env.POSTHOG_PROJECT_ID,
    host: process.env.POSTHOG_API_HOST || "https://us.posthog.com",
    release: { releaseName, releaseVersion },
  };
};
