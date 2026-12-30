import { describe, expect, it } from "vitest";
import {
  activeSettingsEntry,
  settingsGroups,
  isActiveSettingsPath,
  settingsNavItems,
  settingsPath,
  settingsSectionPath,
} from "./settings-nav";

/**
 * Pure mapping behind the settings nav: the section list and the active test
 * that drives `aria-current="page"` on the live pathname.
 */

describe("settings nav mapping", () => {
  it("lists the index first (exact) and every member-reachable section", () => {
    const items = settingsNavItems("acme", "en");
    expect(items[0]).toMatchObject({ href: "/w/acme/settings", exact: true });
    expect(items.map((item) => item.href)).toEqual([
      "/w/acme/settings",
      "/w/acme/settings/billing",
      "/w/acme/settings/move",
      "/w/acme/settings/prompts",
      "/w/acme/settings/import",
      "/w/acme/settings/notifications",
      "/w/acme/settings/data",
      "/w/acme/settings/tokens",
    ]);
    // The manager-only audit log is linked from the Activity block instead.
    expect(items.some((item) => item.href.endsWith("/audit"))).toBe(false);
    for (const item of items) {
      expect(item.label.length).toBeGreaterThan(0);
      expect(item.description.length).toBeGreaterThan(0);
      expect(item.group.length).toBeGreaterThan(0);
    }
  });

  it("builds canonical paths", () => {
    expect(settingsPath("acme")).toBe("/w/acme/settings");
    expect(settingsSectionPath("acme", "tokens")).toBe("/w/acme/settings/tokens");
  });

  it("marks exactly the section you are on", () => {
    // The index is exact: it never wins on a child route.
    expect(isActiveSettingsPath("/w/acme/settings", "/w/acme/settings", true)).toBe(true);
    expect(isActiveSettingsPath("/w/acme/settings/tokens", "/w/acme/settings", true)).toBe(
      false,
    );

    // Sections match themselves and their descendants.
    expect(isActiveSettingsPath("/w/acme/settings/tokens", "/w/acme/settings/tokens")).toBe(
      true,
    );
    expect(
      isActiveSettingsPath("/w/acme/settings/tokens/extra", "/w/acme/settings/tokens"),
    ).toBe(true);

    // A sibling prefix must not match.
    expect(isActiveSettingsPath("/w/acme/settingsx", "/w/acme/settings")).toBe(false);
    expect(isActiveSettingsPath("", "/w/acme/settings")).toBe(false);
  });
});

describe("settings window", () => {
  it("separates administrative and account-only entries by access", () => {
    const visible = (manage: boolean, directory: boolean, local: boolean) =>
      settingsGroups("acme", "en", { manage, directory, local }).flatMap(group => group.items.map(item => item.id));
    const guest = visible(false, false, false);
    expect(guest).not.toContain("members");
    expect(guest).not.toContain("audit");
    expect(visible(false, true, false)).not.toContain("sidebar");
    expect(visible(false, true, false)).toContain("members");
    expect(visible(true, true, true)).not.toContain("security");
    expect(visible(true, true, true)).not.toContain("sso");
    expect(visible(true, true, false)).toEqual(expect.arrayContaining(["sso", "audit", "activity", "teamspaces"]));
  });
  it("shows OneDrive only in the local Mac owner's settings", () => {
    const entry = (local: boolean, oneDrive: boolean, manage = true) =>
      settingsGroups("space", "zh-CN", { manage, local, oneDrive, directory: true })
        .flatMap(group => group.items).find(item => item.id === "onedrive");
    expect(entry(true, true)).toMatchObject({ href: "/w/space/settings?section=onedrive", label: "OneDrive 同步" });
    expect(entry(false, true)).toBeUndefined();
    expect(entry(true, false)).toBeUndefined();
    expect(entry(true, true, false)).toBeUndefined();
  });
  it("opens the requested pane and handles invalid or inaccessible deep links", () => {
    const groups = settingsGroups("acme", "en", { manage: true, directory: true, local: false });
    const base = settingsPath("acme");
    expect(activeSettingsEntry(groups, base, "ai").id).toBe("ai");
    expect(activeSettingsEntry(groups, base, "audit").id).toBe("general");
    expect(activeSettingsEntry(groups, base + "/sidebar", null).id).toBe("sidebar");
    expect(activeSettingsEntry(groups, base + "/sso/id", null).id).toBe("sso");
    expect(activeSettingsEntry(groups, base + "/notifications", "ai").id).toBe("notifications");
    expect(activeSettingsEntry(groups, base, "unknown").id).toBe("general");
  });
});
