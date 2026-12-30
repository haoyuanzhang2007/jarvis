import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AUTOCORRECT_EVENT, FOCUS_PAGE_BODY_EVENT, OPEN_PAGE_SOURCE_EVENT,
  focusPageBody, openPageSource, pageCommandAllowed, readAutocorrectPreference,
  writeAutocorrectPreference,
} from "./editor-events";

afterEach(() => vi.unstubAllGlobals());

function workspace(peek = false) {
  const storage = new Map<string, string>();
  const win = Object.assign(new EventTarget(), {
    localStorage: { getItem: (key: string) => storage.get(key), setItem: (key: string, value: string) => storage.set(key, value) },
  });
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", {
    querySelector: (selector: string) => peek && selector.startsWith(".db-peek") ? {} : null,
  });
  return win;
}

const pane = (active: boolean) => ({
  closest: (selector: string) => !active && selector.includes("data-document-active") ? {} : null,
}) as unknown as HTMLElement;

describe("page commands in split views", () => {
  it("consumes a title arrow only if its own active editor can take focus", () => {
    const win = workspace();
    expect(focusPageBody("left")).toBe(false);
    win.addEventListener(FOCUS_PAGE_BODY_EVENT, event => {
      if (pageCommandAllowed(event, "left", false, pane(true))) event.preventDefault();
    });
    expect(focusPageBody("right")).toBe(false);
    expect(focusPageBody("left")).toBe(true);
  });

  it("routes title Enter to its active document and drops a deferred event after switching panes", () => {
    const win = workspace();
    const events: Event[] = [];
    win.addEventListener(FOCUS_PAGE_BODY_EVENT, e => events.push(e));
    focusPageBody("left");
    expect(events).toHaveLength(1);
    expect(pageCommandAllowed(events[0], "left", false, pane(true))).toBe(true);
    expect(pageCommandAllowed(events[0], "left", false, pane(false))).toBe(false);
    expect(pageCommandAllowed(events[0], "right", false, pane(true))).toBe(false);
  });

  it("keeps an untargeted source request in the visible database preview", () => {
    const win = workspace(true);
    const events: Event[] = [];
    win.addEventListener(OPEN_PAGE_SOURCE_EVENT, e => events.push(e));
    openPageSource();
    openPageSource("another");
    expect(pageCommandAllowed(events[0], "row", true, pane(true))).toBe(true);
    expect(pageCommandAllowed(events[0], "main", false, pane(true))).toBe(false);
    expect(pageCommandAllowed(events[1], "row", true, pane(true))).toBe(false);
  });

  it("persists a per-page correction preference and sends exactly one targeted notification", () => {
    const win = workspace();
    const events: unknown[] = [];
    win.addEventListener(AUTOCORRECT_EVENT, e => events.push((e as CustomEvent).detail));
    writeAutocorrectPreference("left", true);
    expect(events).toEqual([{ pageId: "left", enabled: true }]);
    expect(readAutocorrectPreference("left")).toBe(true);
    expect(readAutocorrectPreference("right")).toBe(false);
  });
});
