import { describe, expect, it } from "vitest";
import {
  activeSettingsEntry,
  settingsGroups,
  settingsReturnPath,
  sharesSettingsIndex,
} from "./settings-nav";
import { findSettings } from "./settings-search";

const groups = settingsGroups("paper", "en", {
  local: true,
  manage: true,
  directory: true,
});
const base = "/w/paper/settings";
const search = (q: string, locale = "en") =>
  findSettings(groups, locale, q, true);

describe("local settings", () => {
  it("surfaces global shortcuts only in the native shell", () => {
    expect(search("Command Search shortcut")).toEqual([]);
    const desktop = (q: string) => findSettings(groups, "en", q, true, true, true);
    expect(desktop("Command Search shortcut")).toEqual(expect.arrayContaining([expect.objectContaining({key: "searchShortcut"})]));
    expect(desktop("全局搜索")).toEqual(expect.arrayContaining([expect.objectContaining({key: "commandSearch"})]));
    expect(desktop("菜单栏")).toEqual(expect.arrayContaining([expect.objectContaining({key: "menuBar"})]));
  });
  it("keeps local identity and data controls without account administration", () => {
    const ids = groups.flatMap(group => group.items.map(item => item.id));
    expect(ids).toEqual(expect.arrayContaining(["data", "notifications", "profile", "preferences"]));
    for (const id of ["security", "billing", "sso", "members", "teamspaces", "email"])
      expect(ids).not.toContain(id);
    expect(search("billing")).toEqual([]);
    expect(settingsGroups("paper", "en", { local: true, manage: false, directory: true })
      .every(group => group.items.length)).toBe(true);
  });
  it("opens preferences from the menu and supports explicit workspace bookmarks", () => {
    expect(activeSettingsEntry(groups, base, null).id).toBe("preferences");
    expect(activeSettingsEntry(groups, base, "general").id).toBe("general");
    expect(activeSettingsEntry(groups, base, "meetings").id).toBe("meetings");
    expect(activeSettingsEntry(groups, base + "/notifications", "ai").id).toBe(
      "notifications",
    );
    expect(activeSettingsEntry(groups, base, "sso").id).toBe("general");
    expect(sharesSettingsIndex(true, "preferences", "ai")).toBe(true);
    expect(sharesSettingsIndex(true, "meetings", "ai")).toBe(true);
    for (const id of ["notifications", "sidebar", "import"]) {
      expect(activeSettingsEntry(groups, base, id).id).toBe(id);
      expect(activeSettingsEntry(groups, base + "/" + id, null).id).toBe(id);
      expect(sharesSettingsIndex(true, "preferences", id)).toBe(true);
    }
    const viewer = settingsGroups("paper", "en", { local: true, manage: false, directory: false });
    expect(activeSettingsEntry(viewer, base, "sidebar").id).not.toBe("sidebar");
    expect(sharesSettingsIndex(true, "members", "ai")).toBe(false);
    expect(sharesSettingsIndex(true, "general", "activity")).toBe(false);
  });
  it("finds a control across locales without growing a separate permission surface", () => {
    expect(search("theme", "zh").map((h) => h.title)).toEqual([
      "偏好设置",
      "主题",
    ]);
    expect(search("XeLaTeX","zh").find(h=>h.key)?.title).toBe("本机 LaTeX");
    expect(search("回车").find((h) => h.key)?.key).toBe("newline");
    expect(search("转写").find((h) => h.key)?.key).toBe("speech");
    expect(search("ａＵＴＯ").find((h) => h.key)?.key).toBe("auto");
    expect(search("会议整理").find((h) => h.key)?.key).toBe("task-meeting");
    expect(search("记忆").find(h => h.key)?.key).toBe("memories");
    expect(search("accessories").find(h => h.key)?.key).toBe("personalize");
    expect(search("指令页").find(h => h.key)?.key).toBe("instructions");
    expect(search("标签页预设").find(h => h.key)?.key).toBe("presets");
    expect(search("   ")).toEqual([]);
    expect(search("unmatched-setting")).toEqual([]);
    const guest = settingsGroups("paper", "en", {
      local: false,
      manage: false,
      directory: false,
    });
    expect(
      findSettings(guest, "en", "transcription language", false),
    ).toHaveLength(0);
    expect(findSettings(guest, "en", "models by task", false)).toHaveLength(0);
    expect(findSettings(guest, "en", "audit", false)).toHaveLength(0);
    expect(findSettings(guest,"en","LaTeX",false)).toHaveLength(0);
  });
  it("allows closing a reload onto a local page with its view and block but not another origin or workspace", () => {
    const dest = "/w/paper/field?v=day#sample";
    expect(settingsReturnPath("paper", dest)).toBe(dest);
    for (const url of [
      null,
      {},
      42,
      "https://localhost/w/paper/item",
      "//bad/w/paper",
      "/w/paper2/x",
      base + "?section=general",
      base + "/members",
      "/w/paper/../another/field",
    ]) {
      expect(settingsReturnPath("paper", url)).toBe("/w/paper");
    }
  });
});
