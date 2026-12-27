import { blockTypeBindings } from "./block-type-keys";
import {
  DEFAULT_SHORTCUTS,
  formatCombo,
  type ShortcutBinding,
} from "./keyboard-shortcuts";

export type ShortcutSection = "global" | "desktop" | "editor" | "database";
export type ShortcutRow = ShortcutBinding & {
  section: ShortcutSection;
  keys: string[];
};

export function shortcutKeys(combo: string, isMac: boolean) {
  const label = formatCombo(combo, { isMac });
  if (!isMac) return label.split("+");
  const modifiers = label.match(/^[⌘⌃⌥⇧]+/)?.[0] ?? "";
  return [...modifiers, label.slice(modifiers.length)];
}

export function plainCombo(value: string) {
  return value
    .toLowerCase()
    .replace(/command|cmd|⌘/g, "mod")
    .replace(/option|⌥/g, "alt")
    .replace(/control|⌃/g, "ctrl")
    .replace(/⇧/g, "shift")
    .replace(/[+\s]/g, "");
}

export function shortcutReference(
  query: string,
  isMac: boolean,
  canCreate: boolean,
): ShortcutRow[] {
  const database: ShortcutBinding[] = [
    {
      id: "open-row",
      label: "Open row from its title",
      combo: "Shift+Enter",
      keywords: ["预览", "打开"],
    },
    {
      id: "previous-row",
      label: "Previous page in side peek",
      combo: isMac ? "Ctrl+Shift+K" : "Ctrl+K",
      keywords: ["上一条"],
    },
    {
      id: "next-row",
      label: "Next page in side peek",
      combo: isMac ? "Ctrl+Shift+J" : "Ctrl+J",
      keywords: ["下一条"],
    },
  ];
  const editing: ShortcutBinding[] = canCreate
    ? [
        ...blockTypeBindings(isMac),
        {
          id: "indent-block",
          label: "Nest under previous block",
          scope: "editor",
          combo: "Tab",
          keywords: ["indent", "缩进", "嵌套"],
        },
        {
          id: "outdent-block",
          label: "Move block out one level",
          scope: "editor",
          combo: "Shift+Tab",
          keywords: ["outdent", "减少缩进"],
        },
        {
          id: "selected-link",
          label: "Add a link to selected text",
          scope: "editor",
          combo: "Mod+K",
          keywords: ["链接", "选区"],
        },
        {
          id: "selection-comment",
          label: "Add a comment",
          scope: "editor",
          combo: "Mod+Shift+M",
          keywords: ["评论"],
        },
        {
          id: "rename",
          label: "Rename page",
          scope: "editor",
          combo: "Mod+Shift+R",
          keywords: ["重命名"],
        },
        {
          id: "insert-line",
          label: "Insert line of text",
          scope: "editor",
          combo: "Enter",
        },
        {
          id: "break-line",
          label: "Line break within text block",
          scope: "editor",
          combo: "Shift+Enter",
        },
        {
          id: "equation",
          label: "Turn selected text into an equation",
          scope: "editor",
          combo: "Mod+Shift+E",
          keywords: ["数学公式", "latex"],
        },
        {
          id: "clear-format",
          label: "Clear selected text formatting",
          scope: "editor",
          combo: "Mod+Alt+\\",
        },
        {
          id: "suggest",
          label: "Suggest edits to selected text",
          scope: "editor",
          combo: "Mod+Alt+Shift+X",
        },
        {
          id: "inline-code",
          label: "Inline code",
          scope: "editor",
          combo: "Mod+E",
          keywords: ["行内代码"],
        },
        {
          id: "strike",
          label: "Strikethrough",
          scope: "editor",
          combo: "Mod+Shift+X",
          keywords: ["删除线"],
        },
        {
          id: "repeat-color",
          label: "Apply last color",
          scope: "editor",
          combo: "Mod+Shift+H",
          keywords: ["颜色", "高亮", "highlight"],
        },
      ]
    : [];
  const result: ShortcutRow[] = [];
  const term = query.trim().toLowerCase();
  const chord = plainCombo(term);
  for (const binding of [...DEFAULT_SHORTCUTS, ...editing, ...database]) {
    if (
      !canCreate &&
      ["toggle-ai", "ask-inline", "new-page"].includes(binding.id)
    )
      continue;
    const section = binding.desktop ? "desktop" : (binding.scope ?? "database");
    const keys = shortcutKeys(binding.combo, isMac);
    if (binding.id === "select-tab") keys[keys.length - 1] = "1–8";
    const words = [
      binding.label,
      binding.id,
      section,
      ...(binding.keywords ?? []),
    ]
      .join(" ")
      .toLowerCase();
    if (
      term &&
      !words.includes(term) &&
      ![keys.join(""), binding.combo].some((value) =>
        plainCombo(value).includes(chord),
      )
    )
      continue;
    result.push({ ...binding, section, keys });
  }
  return result;
}
