import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DeferredBacklinks, scheduleReferenceLookup } from "./deferred-backlinks";

const props = {
  workspaceSlug: "ws",
  locale: "zh-CN",
  unlinked: [{ id: "plain", title: "Plain text", icon: null }],
};

it("hides plain mentions even if a previous server returned suggestions", () => {
  expect(renderToStaticMarkup(<DeferredBacklinks {...props} items={[]} />)).toBe("");
});

it("counts only explicit backlinks when both types are present", () => {
  const items = [{ id: "link", title: "Source", icon: null }];
  const html = renderToStaticMarkup(<DeferredBacklinks {...props} items={items} />);
  expect(html).toContain("1 个反向链接");
  expect(html).not.toContain("未链接提及");
});

describe("local reference scheduling", () => {
  const load = vi.fn();
  const click = new Set<(event: object) => void>();
  class StubElement {
    constructor(readonly pathname: string) {}
    closest(selector: string) { return selector.includes("data-page-row") ? this : null; }
  }
  function navigate(path = "/w/ws/next", metaKey = false) {
    for (const handle of click) handle({ button: 0, metaKey, target: new StubElement(path) });
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("Element", StubElement);
    vi.stubGlobal("window", {
      location: { pathname: "/w/ws/current" },
      setTimeout, clearTimeout,
      addEventListener: (_: string, handle: (event: object) => void) => click.add(handle),
      removeEventListener: (_: string, handle: (event: object) => void) => click.delete(handle),
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    click.clear();
    load.mockClear();
  });

  it("does not start a lookup while changing pages, even on a slow route", () => {
    const stop = scheduleReferenceLookup(load, false);
    vi.advanceTimersByTime(200);
    navigate();
    vi.advanceTimersByTime(3000);
    stop();
    vi.runAllTimers();
    expect(load).not.toHaveBeenCalled();
    expect(click.size).toBe(0);
  });

  it("resumes after cancelled navigation and removes the listener after the first fetch", () => {
    scheduleReferenceLookup(load, false);
    navigate();
    vi.runAllTimers();
    navigate();
    vi.runAllTimers();
    expect(load).toHaveBeenCalledOnce();
    expect(click.size).toBe(0);
  });

  it("fetches on settled pages and retries immediately", () => {
    scheduleReferenceLookup(load, false);
    navigate("/w/ws/current");
    navigate("/w/ws/other", true);
    vi.advanceTimersByTime(500);
    expect(load).toHaveBeenCalledOnce();
    scheduleReferenceLookup(load, true);
    vi.advanceTimersByTime(0);
    expect(load).toHaveBeenCalledTimes(2);
  });
});
