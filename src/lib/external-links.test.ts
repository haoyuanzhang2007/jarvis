import { afterEach, describe, expect, it, vi } from "vitest";
import { handleDesktopLink, linkDestination, listenDesktopLinks, openDesktopLink } from "./external-links";

const base = "http://127.0.0.1:3200/w/work/note";
const post = "https://x.com/author/status/924";
afterEach(() => vi.unstubAllGlobals());

function shell() {
  const assign = vi.fn();
  vi.stubGlobal("window", { location: { href: base, origin: new URL(base).origin, assign } });
  vi.stubGlobal("isTauri", true);
  return assign;
}

function click(href: string, options: Partial<MouseEvent> = {}, download = false, target = "") {
  // The target can be the path inside the X icon. Only its enclosing
  // anchor knows the URL.
  class Icon {
    closest(selector: string) {
      if (selector !== "a[href]") return null;
      return { target, getAttribute: () => href, hasAttribute: () => download, closest: () => null };
    }
  }
  vi.stubGlobal("Element", Icon);
  const event = {
    defaultPrevented: false,
    button: 0,
    target: new Icon(),
    preventDefault() { this.defaultPrevented = true; },
    ...options,
  };
  handleDesktopLink(event as unknown as MouseEvent);
  return event;
}

describe("desktop link dispatch", () => {
  it("routes one original-post click to the OS guard and cancels popup handling", () => {
    const assign = shell();
    const event = click(post);
    expect(event.defaultPrevented).toBe(true);
    handleDesktopLink(event as unknown as MouseEvent);
    expect(assign).toHaveBeenCalledExactlyOnceWith(post);
  });

  it("leaves the browser on native anchor handling, even on the development URL", () => {
    const assign = shell();
    vi.stubGlobal("isTauri", false);
    expect(listenDesktopLinks()).toBeUndefined();
    expect(openDesktopLink(new URL(post))).toBe(false);
    expect(assign).not.toHaveBeenCalled();
  });

  it("leaves internal links, right clicks, downloads and claimed clicks alone", () => {
    const assign = shell();
    for (const href of [base, "#heading", "/w/work/note", "/api/files/abc"]) {
      expect(click(href).defaultPrevented).toBe(false);
    }
    expect(click(post, { button: 2 }).defaultPrevented).toBe(false);
    expect(click(post, {}, true).defaultPrevented).toBe(false);
    click(post, { defaultPrevented: true });
    expect(assign).not.toHaveBeenCalled();
  });

  it("handles read-only page and anchor targets without launching a browser for the local server", () => {
    const assign = shell();
    expect(click("/w/work/b", {}, false, "_blank").defaultPrevented).toBe(true);
    expect(click("#section", {}, false, "_blank").defaultPrevented).toBe(true);
    expect(assign.mock.calls).toEqual([["http://127.0.0.1:3200/w/work/b"], [base + "#section"]]);
  });

  it.each(["mailto:hello@example.org?subject=Question", "tel:+1-555-0100", "https://example.org/a?a=1#x"])(
    "gives the native handler the complete address %s",
    (href) => {
      const assign = shell();
      expect(click(href).defaultPrevented).toBe(true);
      expect(assign).toHaveBeenCalledExactlyOnceWith(href);
    },
  );

  it.each([
    "//evil.test", "/\\evil.test", "https:evil.test", "javascript:alert(1)",
    "file:///tmp/notes", "data:text/html,bad", "https://user:pass@example.org",
    "http://tauri.localhost/", "ht\ntps://example.org", "https://[",
    "mailto://host/example@org", "mailto:user@example.com?subject=%0D%0Ax",
    "tel:*123#", "tel:", "tel:123?dial=1", "tel://host/123",
  ])("does not dispatch unsafe or ambiguous input %s", (value) => {
    expect(linkDestination(value, base)).toBeNull();
  });
});
