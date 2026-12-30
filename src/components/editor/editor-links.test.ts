import { afterEach, describe, expect, it, vi } from "vitest";
import { handleDesktopLink } from "@/lib/external-links";
import { clickEditorLink } from "./editor-links";

afterEach(() => vi.unstubAllGlobals());

const origin = "http://127.0.0.1:3200";
const page = "/w/demo/page";
const web = "https://example.org/read?q=notes#section";

function click(href: string, { desktop = true, selected = false, card = false, detail = 1, mention = false, download = false, compact = false } = {}) {
  const location = { origin, href: origin + page, assign: vi.fn() };
  const open = vi.fn();
  const navigate = vi.fn();
  const reveal = vi.fn(() => true);
  vi.stubGlobal("isTauri", desktop);
  vi.stubGlobal("window", {
    location, open,
    getSelection: () => ({ isCollapsed: !selected, containsNode: () => selected }),
  });
  class Target {
    closest(selector: string) {
      return selector === "a[href]" ? {
        getAttribute: () => href,
        hasAttribute: () => download,
        matches: (selector: string) => card && selector === ".latent-bookmark-link",
        closest: () => mention,
      } : null;
    }
  }
  vi.stubGlobal("Element", Target);
  const event = {
    target: new Target(), button: 0, detail, defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; },
  };
  const handled = clickEditorLink(event as unknown as MouseEvent, compact ? { navigate } : {
    pageId: "page", workspaceSlug: "demo", reveal, navigate,
  });
  if (desktop) handleDesktopLink(event as unknown as MouseEvent);
  return { handled, open, navigate, reveal, assign: location.assign, event };
}

describe("editor links", () => {
  it.each([web, "tel:+12025550100", "mailto:hello@example.org", "https://x.com/author/status/12"])(
    "opens %s exactly once even when the click reaches the global listener",
    (href) => {
      const result = click(href);
      expect(result.assign).toHaveBeenCalledExactlyOnceWith(href);
      expect(result.open).not.toHaveBeenCalled();
      expect(result.navigate).not.toHaveBeenCalled();
      expect(result.event.defaultPrevented).toBe(true);
    },
  );

  it("preserves browser popup isolation and prevents a second click from native navigation", () => {
    const { open, assign, event } = click(web, { desktop: false });
    expect(open).toHaveBeenCalledExactlyOnceWith(web, "_blank", "noopener,noreferrer");
    expect(assign).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(true);
  });

  it("opens a bookmark once even when mouseup selected its node", () => {
    const { assign, open, navigate } = click(web, { selected: true, card: true });
    expect(assign).toHaveBeenCalledExactlyOnceWith(web);
    expect(open).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it("opens links in a compact editor without assuming it owns a page", () => {
    expect(click(web, { compact: true }).assign).toHaveBeenCalledExactlyOnceWith(web);
    expect(click(web, { compact: true, selected: true }).assign).not.toHaveBeenCalled();
    const target = page + "#item";
    const { navigate, reveal, assign } = click(target, { compact: true });
    expect(navigate).toHaveBeenCalledExactlyOnceWith(target);
    expect(reveal).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
  });

  it("handles internal deep links, including a block inside a preview", () => {
    for (const href of ["#a%20b", page + "#a%20b", origin + page + "?q=1#a%20b"]) {
      const { reveal, navigate, assign } = click(href);
      expect(reveal).toHaveBeenCalledExactlyOnceWith("a b");
      expect(navigate).not.toHaveBeenCalled();
      expect(assign).not.toHaveBeenCalled();
    }
    const other = "/w/demo/other?from=doc#part";
    expect(click(origin + other).navigate).toHaveBeenCalledExactlyOnceWith(other);
  });

  it("does not open a link when selecting text or steal mention and download clicks", () => {
    expect(click(web, { selected: true }).assign).not.toHaveBeenCalled();
    expect(click(web, { selected: true, detail: 0 }).assign).toHaveBeenCalledExactlyOnceWith(web);
    expect(click(web, { download: true }).handled).toBe(false);
    expect(click(page, { mention: true }).handled).toBe(false);
  });

  it.each(["javascript:alert(1)", "file:///tmp/file", "//host", origin + "//host", "http://["])(
    "drops the invalid target %s before invoking any handler",
    (href) => {
      const { event, assign, open, navigate } = click(href);
      expect(event.defaultPrevented).toBe(true);
      for (const dispatch of [assign, open, navigate]) expect(dispatch).not.toHaveBeenCalled();
    },
  );
});
