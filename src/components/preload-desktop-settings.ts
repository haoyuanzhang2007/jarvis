"use client";

// The intercepted route has both shared modules and its own client bundle.
// Desktop routes have zero stale time, so opening still gets live settings.
// No settings components mount and no form or model actions run here.
export function preloadDesktopSettings(warmRoute?: () => void) {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (connection?.saveData) return;
  warmRoute?.();
  return Promise.all([
    import("@/app/w/[slug]/settings/settings-frame"),
    import("@/app/w/[slug]/settings/preferences"),
    import("@/app/w/[slug]/settings/local-device-panes"),
    import("./ai-settings"),
    import("./local-profile"),
    import("./local-workspace-settings"),
    import("./workspace-emoji-settings"),
  ]).then(() => undefined, () => undefined);
}
