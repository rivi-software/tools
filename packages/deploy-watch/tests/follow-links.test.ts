// @vitest-environment happy-dom
// @vitest-environment-options {"url": "https://app.test/inbox"}
import { setTimeout as sleep } from "node:timers/promises";

import { afterEach, describe, expect, it, vi } from "vitest";

const ORIGIN = "https://app.test";

// Whether the last click's default was prevented once every handler of the page had run; null
// when one stopped its propagation.
let prevented: boolean | null = null;

// A click that nothing prevented would make happy-dom load its address, so the test's tab prevents
// it once the page is done with it, and stays at its address.
window.addEventListener("click", (event) => {
  prevented = event.defaultPrevented;

  if (!event.defaultPrevented) {
    event.preventDefault();
  }
});

// What each test started on the shared document, stopped after it.
const stops: (() => void)[] = [];

/**
 * A tab on build `a`, at `path`, whose `/build.json` answers `live`, with the package loaded
 * fresh. `loads` records each whole-page load, an address or `undefined` for a reload.
 */
const openTab = async ({
  live = { id: "b" },
  path = "/inbox",
}: { live?: object; path?: string } = {}) => {
  history.replaceState(null, "", path);
  document.head.innerHTML = '<meta name="deploy-watch-build" content="a">';
  document.body.innerHTML = "";
  sessionStorage.clear();

  const loads: (string | undefined)[] = [];
  vi.spyOn(window.location, "assign").mockImplementation((href) => {
    loads.push(String(href));
  });
  vi.spyOn(window.location, "reload").mockImplementation(() => {
    loads.push(undefined);
  });
  // oxlint-disable-next-line eslint/require-await -- `fetch` answers with a promise, and the watch awaits what this stand-in returns
  vi.stubGlobal("fetch", async () => Response.json(live));
  vi.resetModules();
  const deployWatch = await import("../src/index.js");

  return {
    ...deployWatch,
    loads,
    /** Follows links, until the test is over. */
    followNewBuildOnLinks() {
      const stop = deployWatch.followNewBuildOnLinks();
      stops.push(stop);

      return stop;
    },
    /** Starts the watch and waits until it has read `/build.json`. */
    async start({ expectNew = true } = {}) {
      deployWatch.startDeployWatch();
      // A chunk that failed to load checks at once.
      window.dispatchEvent(new Event("vite:preloadError"));
      await vi.waitFor(() =>
        expect(deployWatch.isNewBuildLive()).toBe(expectNew)
      );
    },
  };
};

/** A link in the page with `attributes`, and inside it the element a click lands on. */
const link = (attributes: Record<string, string>) => {
  const anchor = document.createElement("a");

  for (const [name, value] of Object.entries(attributes)) {
    anchor.setAttribute(name, value);
  }

  const label = document.createElement("span");
  label.textContent = "Go";
  anchor.append(label);
  document.body.append(anchor);

  return { anchor, label };
};

/** Clicks `target` as a person would, with `init`; whether the page prevented its default. */
const click = (target: Element, init: MouseEventInit = {}) => {
  const event = new MouseEvent("click", {
    bubbles: true,
    cancelable: true,
    button: 0,
    ...init,
  });

  prevented = null;
  target.dispatchEvent(event);

  return prevented ?? event.defaultPrevented;
};

/** Waits until the click is over and anything it left for later has run. */
const settle = () => sleep(5);

/** A handler that handles a click before the watch hears it. */
const handleFirst = (event: Event) => event.preventDefault();

describe("following a new build in a client router", () => {
  afterEach(() => {
    for (const stop of stops.splice(0)) {
      stop();
    }

    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe("following a new build on links", () => {
    it("once a newer build is live, a link click loads the whole page instead of the router's move", async () => {
      const tab = await openTab();
      await tab.start();
      tab.followNewBuildOnLinks();
      const { anchor, label } = link({ href: "/settings?tab=team" });
      // A client router's link handler: it moves only when no one handled the click before it.
      let routerMoved = false;
      anchor.addEventListener("click", (event) => {
        if (!event.defaultPrevented) {
          event.preventDefault();
          routerMoved = true;
        }
      });

      expect(click(label)).toBeTruthy();
      await settle();
      expect(routerMoved).toBeFalsy();
      expect(tab.loads).toStrictEqual([`${ORIGIN}/settings?tab=team`]);
      // The loop guard is written before the load.
      expect(sessionStorage.getItem(tab.RELOADED_FOR_KEY)).toContain('"b"');
    });

    it("an app handler that handles the click itself keeps the tab where it is", async () => {
      const tab = await openTab();
      await tab.start();
      tab.followNewBuildOnLinks();
      const { anchor } = link({ href: "/photos/1" });
      anchor.addEventListener("click", (event) => {
        event.stopPropagation();
        event.preventDefault();
      });

      click(anchor);
      await settle();
      expect(tab.loads).toStrictEqual([]);
    });

    it("an app handler that only stops the click's propagation does not stop the load", async () => {
      const tab = await openTab();
      await tab.start();
      tab.followNewBuildOnLinks();
      const { anchor } = link({ href: "/settings" });
      anchor.addEventListener("click", (event) => event.stopPropagation());

      click(anchor);
      await settle();
      expect(tab.loads).toStrictEqual([`${ORIGIN}/settings`]);
    });

    it("leaves every click that is not a plain move to another page of the app as it is", async () => {
      const tab = await openTab();
      await tab.start();
      tab.followNewBuildOnLinks();

      const cases: [Record<string, string>, MouseEventInit][] = [
        [{ href: "/settings" }, { metaKey: true }],
        [{ href: "/settings" }, { ctrlKey: true }],
        [{ href: "/settings" }, { shiftKey: true }],
        [{ href: "/settings" }, { altKey: true }],
        [{ href: "/settings" }, { button: 1 }],
        [{ href: "/settings", target: "_blank" }, {}],
        [{ href: "/report.csv", download: "" }, {}],
        [{ href: "https://elsewhere.test/settings" }, {}],
        [{ href: "mailto:team@app.test" }, {}],
        [{ href: "/inbox?filter=unread" }, {}],
        [{ href: "#top" }, {}],
        [{}, {}],
      ];

      for (const [attributes, init] of cases) {
        expect(click(link(attributes).anchor, init)).toBeFalsy();
      }

      // A click someone handled before the watch heard it.
      window.addEventListener("click", handleFirst, true);
      click(link({ href: "/settings" }).anchor);
      window.removeEventListener("click", handleFirst, true);

      await settle();
      expect(tab.loads).toStrictEqual([]);
      // `_self` is the tab itself.
      click(link({ href: "/settings", target: "_self" }).anchor);
      await settle();
      expect(tab.loads).toStrictEqual([`${ORIGIN}/settings`]);
    });

    it("while no newer build is live, a click stays the router's", async () => {
      const tab = await openTab({ live: { id: "a" } });
      await tab.start({ expectNew: false });
      tab.followNewBuildOnLinks();

      expect(click(link({ href: "/settings" }).anchor)).toBeFalsy();
      await settle();
      expect(tab.loads).toStrictEqual([]);
    });

    it("follows links whether it starts before or after the watch, and stops when asked", async () => {
      const tab = await openTab();
      const stop = tab.followNewBuildOnLinks();
      await tab.start();
      const { anchor } = link({ href: "/settings" });

      click(anchor);
      await settle();
      expect(tab.loads).toHaveLength(1);

      stop();
      expect(click(anchor)).toBeFalsy();
    });
  });

  describe("following a new build on router transitions", () => {
    it("a move from the app's code loads the address it names", async () => {
      const tab = await openTab();
      const onRouterTransitionStart = tab.followNewBuildOnTransition();
      await tab.start();

      onRouterTransitionStart("/inbox?filter=unread", "push");
      expect(tab.loads).toStrictEqual([]);
      onRouterTransitionStart("/settings", "replace");
      expect(tab.loads).toStrictEqual([`${ORIGIN}/settings`]);
    });

    it("back and forward load the address the browser moved to", async () => {
      const tab = await openTab();
      const onRouterTransitionStart = tab.followNewBuildOnTransition();
      await tab.start();

      // The browser has moved the address before the router hears of it.
      history.replaceState(null, "", "/inbox#message-3");
      onRouterTransitionStart(`${ORIGIN}/inbox#message-3`, "traverse");
      expect(tab.loads).toStrictEqual([]);

      history.replaceState(null, "", "/settings");
      onRouterTransitionStart(`${ORIGIN}/settings`, "traverse");
      expect(tab.loads).toStrictEqual([undefined]);
    });

    it("while no newer build is live, the router moves as it would, and nothing runs on the server", async () => {
      const tab = await openTab({ live: { id: "a" } });
      const onRouterTransitionStart = tab.followNewBuildOnTransition();
      await tab.start({ expectNew: false });

      onRouterTransitionStart("/settings", "push");
      expect(tab.loads).toStrictEqual([]);

      vi.stubGlobal("window", undefined);
      vi.stubGlobal("document", undefined);
      vi.resetModules();
      const server = await import("../src/index.js");
      expect(() =>
        server.followNewBuildOnTransition()("/x", "push")
      ).not.toThrow();
      expect(() => server.followNewBuildOnLinks()()).not.toThrow();
    });
  });
});
