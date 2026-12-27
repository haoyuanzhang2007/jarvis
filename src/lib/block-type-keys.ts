import type { KeyEventLike, ShortcutBinding } from "./keyboard-shortcuts";

export const blockTypesByDigit = [
  ["Text", "正文", "文本 段落 paragraph"],
  ["Heading 1", "一级标题", "标题1 h1"],
  ["Heading 2", "二级标题", "标题2 h2"],
  ["Heading 3", "三级标题", "标题3 h3"],
  ["To-do list", "待办列表", "待办 清单 task checkbox"],
  ["Bulleted list", "项目符号列表", "无序列表 bullet"],
  ["Numbered list", "编号列表", "有序列表 ordered"],
  ["Toggle", "折叠列表", "折叠 toggle list"],
  ["Code", "代码块", "code block"],
  ["Page", "子页面", "新页面 turn into page"],
] as const;

export function blockTypeBindings(isMac: boolean): ShortcutBinding[] {
  return blockTypesByDigit.map(([label, chinese, aliases], digit) => ({
    id: `block-type-${digit}`,
    scope: "editor",
    label,
    keywords: [chinese, aliases],
    combo: (isMac ? "Mod+Alt+" : "Ctrl+Shift+") + digit,
  }));
}

export function blockShortcut(label: string, isMac: boolean) {
  const digit = blockTypesByDigit.findIndex(([name]) => name === label);
  return digit < 0 ? undefined : (isMac ? "⌘ ⌥ " : "Ctrl ⇧ ") + digit;
}

type BlockKey = KeyEventLike & {
  code?: string;
  defaultPrevented?: boolean;
  isComposing?: boolean;
  keyCode?: number;
};

export function blockTypeDigit(event: BlockKey): number | null {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229)
    return null;
  const mac =
    event.metaKey && event.altKey && !event.ctrlKey && !event.shiftKey;
  const pc = event.ctrlKey && event.shiftKey && !event.metaKey && !event.altKey;
  if (!mac && !pc) return null;
  // Option and Shift produce symbols, so prefer the physical number row.
  const digit =
    event.code && event.code !== "Unidentified"
      ? /^Digit(\d)$/.exec(event.code)?.[1]
      : /^\d$/.exec(event.key)?.[0];
  return digit === undefined ? null : Number(digit);
}
