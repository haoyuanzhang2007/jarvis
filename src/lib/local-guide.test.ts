import { supportsDesktopServices, windowsHost } from "@/lib/desktop-host";
import { describe, expect, it } from "vitest";
import { defaultLocalNames, guideStep, initialLocale, validGuideName } from "./local-guide";
import { localGuidePage } from "./local-guide-page";
import { guidePolicy } from "./local-guide-codex";
import { availablePolicy, parsePolicy } from "./codex-routing";
import { CODEX_DEFAULT_MODEL, type CodexModel } from "./codex-model";

describe("local setup", () => {
  it("opens only for a known unfinished step", () => {
    for (const input of [null, undefined, true, "", "done", "unknown", ["editor"]])
      expect(guideStep(input)).toBeNull();
    expect(guideStep("editor")).toBe("editor");
  });

  it("picks a supported language in order of preference", () => {
    expect(initialLocale("zh-Hans-CN, en-US;q=0.9")).toBe("zh");
    expect(initialLocale("fr;q=0.8, zh-CN, de;q=1")).toBe("zh");
    expect(initialLocale("fr;q=0, ja, es-ES;q=0.4")).toBe("es");
    expect(initialLocale("xx, *")).toBe("en");
    expect(initialLocale(null)).toBe("en");
    expect(defaultLocalNames("zh").workspace).toBe("我的工作区");
  });

  it("uses the same text limits as local display names", () => {
    for (const name of ["", "  ", "x".repeat(81), "a\u0000b", "\nhello"]) expect(validGuideName(name)).toBe(false);
    expect(validGuideName("我的工作区")).toBe(true);
    expect(validGuideName("  Lin  ")).toBe(true);
  });

  it.each(["zh", "en"])("provides an editable, searchable %s note with no live mentions", (locale) => {
    const { title, content, searchText } = localGuidePage(locale);
    expect(content.type).toBe("doc");
    const ids = content.content.map(block => block.attrs?.id);
    expect(ids.every(id => typeof id === "string" && id.length > 0)).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(localGuidePage("zh").content.content.map(block => block.attrs?.id));
    expect(localGuidePage(locale, true).content.content.every(block => !block.attrs?.id)).toBe(true);
    expect(searchText.startsWith(title)).toBe(true);
    const original = localGuidePage(locale, "beforeSync");
    expect(original.searchText).not.toContain("OneDrive");
    expect(content.content.filter(block => !String(block.attrs?.id).startsWith("blk_guide_sync_")))
      .toEqual(original.content.content);
    if (supportsDesktopServices()) {
      expect(searchText).toContain("OneDrive");
      expect(searchText).toContain(locale === "zh" ? "恢复码" : "recovery code");
    }
    for (const command of ["@jarvis", windowsHost() ? "Ctrl K" : "⌘ K", "/meeting", "/database"]) {
      expect(searchText).toContain(command);
      expect(content.content.flatMap((p) => p.content ?? [])).toContainEqual({
        type: "text",
        marks: [{ type: "code" }],
        text: command,
      });
    }
    expect(content.content.some((p) => p.type === "paragraph" && !p.content)).toBe(true);
  });

  it("offers Light by default, with a valid Auto alternative from the live catalogue", () => {
    const models: CodexModel[] = [
      { id: "small-mini", label: "Mini", efforts: ["low"] },
      { id: CODEX_DEFAULT_MODEL, label: "Astra", efforts: ["low", "medium"] },
    ];
    const selected = guidePolicy(models)!;
    expect(selected.primary).toEqual({ model: CODEX_DEFAULT_MODEL, effort: "low" });
    expect(selected.levels.quick.model).toBe("small-mini");
    expect(parsePolicy(selected)).toEqual(selected);
    expect(availablePolicy({ ...selected, primary: "auto" }, models)).toBe(true);
    expect(guidePolicy(models.slice(0, 1))?.primary).toEqual({ model: "small-mini", effort: "low" });
    expect(guidePolicy([{ ...models[1], efforts: ["high"] }])).toBeNull();
    expect(guidePolicy([])).toBeNull();
  });
});
