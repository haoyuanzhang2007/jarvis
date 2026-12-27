import { describe, it, expect } from "vitest";
import { sendsMessage, contrastPreference } from "./device-preferences";
import { meetingDefaults } from "@/lib/meeting-options";
import { meetingPageContent } from "@/lib/templates";
describe("desktop defaults", () => {
  it("respects newline, command shortcuts, shift and composition", () => {
    const enter = {
      key: "Enter",
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      keyCode: 13,
      nativeEvent: { isComposing: false },
    };
    expect(sendsMessage(enter, false)).toBe(true);
    expect(sendsMessage(enter, true)).toBe(false);
    for (const value of [true, false]) {
      expect(sendsMessage({ ...enter, metaKey: true }, value)).toBe(true);
      expect(sendsMessage({ ...enter, ctrlKey: true }, value)).toBe(true);
      for (const change of [
        { keyCode: 229 },
        { nativeEvent: { isComposing: true } },
        { shiftKey: true },
        { altKey: true },
        { key: "Tab" },
      ]) {
        expect(sendsMessage({ ...enter, ...change }, value)).toBe(false);
      }
    }
  });
  it("distinguishes a legacy unset contrast from an explicit opt-out", () => {
    expect(contrastPreference("0")).toBe("system");
    expect(contrastPreference(null)).toBe("system");
    expect(contrastPreference("off")).toBe("off");
    expect(contrastPreference("1")).toBe("1");
  });
  it("only applies language and format to new notes", () => {
    const defaults = { style: "interview", language: "zh-HK" } as const;
    expect(
      meetingDefaults({ ...defaults, summary: "old", transcript: [1] }),
    ).toEqual(defaults);
    expect(meetingPageContent(defaults)[0]).toEqual({
      type: "meetingNotes",
      attrs: defaults,
    });
    expect(
      meetingPageContent(meetingDefaults({ language: null, style: "bad" })),
    ).toEqual(meetingPageContent());
    expect(meetingDefaults(undefined)).toEqual({
      style: "standard",
      language: "auto",
    });
  });
});
