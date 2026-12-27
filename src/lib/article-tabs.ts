export type TabInfo = { key: string; title: string; icon: string | null };

export function tabName(index: number, locale: string) {
  return (locale.startsWith("zh") ? "标签 " : "Tab ") + (index + 1);
}

export function tabInfo(
  attrs: Record<string, unknown> | undefined,
  index: number,
  locale = "en",
): TabInfo {
  const title =
    typeof attrs?.label === "string" ? attrs.label.trim().slice(0, 160) : "";
  const stored = typeof attrs?.tabId === "string" ? attrs.tabId : "";
  return {
    key: /^[\w-]{1,96}$/.test(stored) ? stored : "panel-" + index,
    title: title || tabName(index, locale),
    icon:
      typeof attrs?.icon === "string" && attrs.icon.length <= 2048
        ? attrs.icon
        : null,
  };
}

export function nextTabLabel(titles: readonly string[], locale: string) {
  const used = new Set(titles);
  let index = titles.length;
  while (used.has(tabName(index, locale))) index++;
  return tabName(index, locale);
}

export function linkedTab(
  url: string,
  block: string,
  tabs: readonly TabInfo[],
) {
  try {
    const target = new URL(url);
    if (!block || decodeURIComponent(target.hash.slice(1)) !== block) return -1;
    const key = target.searchParams.get("tab");
    return key ? tabs.findIndex((item) => item.key === key) : -1;
  } catch {
    return -1;
  }
}

export function tabArrow(
  key: string,
  index: number,
  count: number,
  rtl: boolean,
) {
  if (!count) return null;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  if (key !== "ArrowLeft" && key !== "ArrowRight") return null;
  return (count + index + ((key === "ArrowRight") !== rtl ? 1 : -1)) % count;
}

/** A single-line, literal Markdown label. A tab title may contain Markdown or HTML. */
export function tabHeading(
  attrs: Record<string, unknown> | undefined,
  index: number,
) {
  const name = tabInfo(attrs, index).title.replace(/[\r\n]+/g, " ");
  return "**" + name.replace(/[\\`*_[\]<>~|]/g, "\\$&") + "**";
}
