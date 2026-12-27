import { describe, expect, it } from "vitest";
import {
  commandChoice,
  commandKeyLabel,
  commandResponse,
  COMMAND_SETTINGS,
  recordCommandShortcut,
} from "./command-search";

const key = {
  code: "KeyK",
  metaKey: true,
  shiftKey: true,
  ctrlKey: false,
  altKey: false,
};
describe("desktop command search", () => {
  it("records physical letters in canonical order and renders Mac shortcut hints", () => {
    expect(recordCommandShortcut(key)).toBe("Cmd+Shift+K");
    expect(
      recordCommandShortcut({
        ...key,
        altKey: true,
        ctrlKey: true,
        code: "Space",
      }),
    ).toBe("Cmd+Ctrl+Alt+Shift+Space");
    expect(commandKeyLabel("Cmd+Shift+K")).toBe("shift+⌘+K");
    expect(commandKeyLabel("Cmd+Alt+Shift+K", true)).toBe("⌥ ⇧ ⌘ K");
    for (const other of [
      { code: "KeyQ" },
      { code: "Escape" },
      { code: "ShiftLeft" },
      { metaKey: false },
      { shiftKey: false },
      { code: "KeyA+" },
    ]) {
      expect(recordCommandShortcut({ ...key, ...other })).toBeNull();
    }
  });
  it("recognizes only explicit actions and bounded relative workspace paths", () => {
    for (const path of [
      COMMAND_SETTINGS,
      "",
      "/inbox",
      "/trash?q=trash",
      "/search?q=hi&order=created",
      "/settings",
    ]) {
      const event = { kind: "route", path };
      expect(commandChoice(event)).toEqual(event);
    }
    const page = {
      kind: "page",
      id: "c01-page",
      separate: true,
      created: false,
    };
    expect(commandChoice(page)).toEqual(page);
    expect(commandChoice({ kind: "ask", prompt: "draft", send: true })).toEqual(
      { kind: "ask", prompt: "draft" },
    );
    for (const path of [
      "//test",
      "/w/other",
      "/settings?delete",
      "/search?x#link",
      "/search?x\\y",
      "/search?\n",
      "\0",
      "/search?" + "x".repeat(40000),
    ]) {
      expect(commandChoice({ kind: "route", path })).toBeNull();
    }
    for (const row of [
      null,
      false,
      [],
      {},
      { kind: "exec" },
      { ...page, id: "../settings" },
      { ...page, created: 1 },
      { kind: "ask", prompt: 1 },
    ]) {
      expect(commandChoice(row)).toBeNull();
    }
  });
  it("rejects incomplete native responses and surfaces OS conflicts", () => {
    const p = {
      enabled: true,
      shortcut: "Cmd+Shift+K",
      aiEnabled: false,
      assistant: "Cmd+Shift+J",
      menuBar: true,
    };
    expect(commandResponse({ preferences: p, error: "assistantBusy" })).toEqual(
      { preferences: p, error: "assistantBusy" },
    );
    expect(
      commandResponse({ preferences: { ...p, enabled: "true" } }),
    ).toBeNull();
    expect(commandResponse(undefined)).toBeNull();
  });
});
