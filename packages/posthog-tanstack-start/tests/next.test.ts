import type { Instrumentation } from "next";
import { afterEach, describe, expect, expectTypeOf, it } from "vitest";

import { onRequestError, posthogBrowserConfig } from "../src/next.js";
import { installPostHogForTests, setSecretPaths } from "../src/server.js";

interface Sent {
  exception: unknown;
  distinctId?: string;
  properties?: unknown;
}

const sent: Sent[] = [];

const record = () => {
  installPostHogForTests({
    captureImmediate: () => Promise.resolve(),
    captureAiImmediate: () => Promise.resolve(undefined),
    captureExceptionImmediate: (exception, { distinctId, properties } = {}) => {
      sent.push({ exception, distinctId, properties });

      return Promise.resolve();
    },
  });
};

const appRouterRender = {
  routerKind: "App Router",
  routePath: "/t/[token]",
  routeType: "render",
  renderSource: "react-server-components",
  revalidateReason: undefined,
} as const;

describe(onRequestError, () => {
  afterEach(() => {
    sent.length = 0;
    installPostHogForTests(null);
    setSecretPaths([]);
  });

  it("is the onRequestError Next.js calls from instrumentation.ts", () => {
    expectTypeOf(onRequestError).toExtend<Instrumentation.onRequestError>();
  });

  it("reports the error on the app's address, without the query, with Next.js' route and the browser's person", () => {
    record();
    setSecretPaths(["/t/$token"]);
    const error = new Error("render");
    onRequestError(
      error,
      {
        path: "/t/k3y0f4t1ck3t?opened=true",
        method: "GET",
        headers: {
          host: "app.example.com",
          "x-posthog-distinct-id": "usr_1",
          "x-posthog-session-id": "ses_1",
        },
      },
      appRouterRender
    );
    expect(sent).toStrictEqual([
      {
        exception: error,
        distinctId: "usr_1",
        properties: {
          $current_url: "https://app.example.com/t/$token",
          $pathname: "/t/$token",
          request_method: "GET",
          $session_id: "ses_1",
          next_router_kind: "App Router",
          next_route_path: "/t/[token]",
          next_route_type: "render",
          next_render_source: "react-server-components",
        },
      },
    ]);
  });

  it("reads the person from posthog-js' cookie on a page load, and a forwarded protocol", () => {
    record();
    onRequestError(
      new Error("action"),
      {
        path: "/settings",
        method: "POST",
        headers: {
          host: "localhost:3000",
          "x-forwarded-proto": "http",
          cookie: [
            "theme=dark",
            `ph_phc_test_posthog=${encodeURIComponent(JSON.stringify({ distinct_id: "usr_2", $sesid: [0, "ses_2", 0] }))}`,
          ],
        },
      },
      {
        routerKind: "App Router",
        routePath: "/settings",
        routeType: "action",
        revalidateReason: undefined,
      }
    );
    expect(sent).toStrictEqual([
      {
        exception: expect.any(Error),
        distinctId: "usr_2",
        properties: {
          $current_url: "http://localhost:3000/settings",
          $pathname: "/settings",
          request_method: "POST",
          $session_id: "ses_2",
          next_router_kind: "App Router",
          next_route_path: "/settings",
          next_route_type: "action",
        },
      },
    ]);
  });

  it("still reports the error without a Host header, or without the request when none can be made of it", () => {
    record();
    onRequestError(
      new Error("no host"),
      { path: "/api/ping", method: "GET", headers: {} },
      { ...appRouterRender, routePath: "/api/ping", routeType: "route" }
    );
    onRequestError(
      new Error("odd method"),
      {
        path: "/api/ping",
        method: "CONNECT",
        headers: { host: "app.example.com" },
      },
      { ...appRouterRender, routePath: "/api/ping", routeType: "route" }
    );
    onRequestError(
      new Error("odd path"),
      { path: "//[", method: "GET", headers: { host: "app.example.com" } },
      { ...appRouterRender, routePath: "/", routeType: "render" }
    );
    onRequestError(
      new Error("odd header"),
      {
        path: "/api/ping",
        method: "GET",
        headers: { host: "app.example.com", "bad header": "x" },
      },
      { ...appRouterRender, routePath: "/api/ping", routeType: "route" }
    );
    expect(sent.map(({ properties }) => properties)).toStrictEqual([
      expect.objectContaining({
        $current_url: "http://localhost/api/ping",
        request_method: "GET",
      }),
      expect.not.objectContaining({ request_method: expect.anything() }),
      expect.not.objectContaining({ request_method: expect.anything() }),
      expect.not.objectContaining({ request_method: expect.anything() }),
    ]);
  });

  it("sends nothing while PostHog is off", () => {
    installPostHogForTests(null);
    expect(() =>
      onRequestError(
        new Error("off"),
        { path: "/", method: "GET", headers: {} },
        appRouterRender
      )
    ).not.toThrow();
    expect(sent).toStrictEqual([]);
  });
});

describe(posthogBrowserConfig, () => {
  it("hands a root layout the Worker vars' browser config, or null while PostHog is off", () => {
    expect(
      posthogBrowserConfig({
        POSTHOG_PROJECT_TOKEN: "phc_1",
        POSTHOG_HOST: "https://eu.i.posthog.com",
      })
    ).toStrictEqual({ token: "phc_1", host: "https://eu.i.posthog.com" });
    expect(posthogBrowserConfig({ POSTHOG_PROJECT_TOKEN: "" })).toBeNull();
  });
});
