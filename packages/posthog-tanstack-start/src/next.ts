import { captureServerException } from "./server.js";

export { posthogBrowserConfig } from "./config.js";

/** The request Next.js hands `onRequestError`: its path holds the query, its headers are Node's. */
export interface NextErrorRequest {
  path: string;
  method: string;
  headers: Readonly<Record<string, string | string[] | undefined>>;
}

/** What Next.js says about where the error came from. */
export interface NextErrorContext {
  routerKind: string;
  routePath: string;
  routeType: string;
  renderSource?: string;
  revalidateReason?: string;
}

// The address a request without a usable Host header is read against: only its path reaches PostHog then.
const FALLBACK_ORIGIN = "http://localhost";

const firstValue = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;

/**
 * A `Request` for `captureServerException`, rebuilt from what Next.js hands `onRequestError`: its address on
 * the Host header the app was asked on, and the headers that say who asked (posthog-js' tracing headers, its
 * cookie). Null when no `Request` can be made of it, such as for a malformed path or a method a `Request`
 * cannot have: the error still goes, without the request.
 */
const toRequest = ({ path, method, headers }: NextErrorRequest) => {
  const host = firstValue(headers.host);
  const protocol = firstValue(headers["x-forwarded-proto"]) ?? "https";

  const url =
    (host && URL.parse(path, `${protocol}://${host}`)) ||
    URL.parse(path, FALLBACK_ORIGIN);

  if (!url) {
    return null;
  }

  try {
    const requestHeaders = new Headers();

    for (const [name, value] of Object.entries(headers)) {
      if (value !== undefined) {
        // Node splits a repeated header into an array; a cookie header's parts join with "; ".
        requestHeaders.set(
          name,
          Array.isArray(value)
            ? value.join(name === "cookie" ? "; " : ", ")
            : value
        );
      }
    }

    return new Request(url, { method, headers: requestHeaders });
  } catch {
    return null;
  }
};

/**
 * Next.js' `onRequestError` for `instrumentation.ts`: what a server component, a route handler, a server action
 * or the proxy throws, which Next.js answers itself before the Worker's `fetch` sees it. It goes to PostHog as
 * `captureServerException` sends it: the address without its query and with the secret paths (`setSecretPaths`)
 * as their pattern, the browser's person and session, and Next.js' route (`next_route_path`, such as
 * `/t/[token]`), router, route type and render source. Next.js leaves out `redirect()` and `notFound()`.
 */
export const onRequestError = (
  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- whatever the route threw, which PostHog error tracking takes as it is
  error: unknown,
  request: Readonly<NextErrorRequest>,
  context: Readonly<NextErrorContext>
) => {
  captureServerException(error, {
    request: toRequest(request) ?? undefined,
    properties: {
      next_router_kind: context.routerKind,
      next_route_path: context.routePath,
      next_route_type: context.routeType,
      ...(context.renderSource && { next_render_source: context.renderSource }),
    },
  });
};
