import { desktopLabel } from "@/lib/desktop-locale";
import { plainCombo, shortcutReference } from "@/lib/shortcut-reference";
import { slashTitles } from "./slash-catalogue";

export const categories = [
  "popular",
  "desktop",
  "create",
  "edit",
  "markdown",
  "commands",
  "slash",
] as const;
export type Category = (typeof categories)[number];
const titles: Record<Category, string> = {
  popular: "Popular",
  desktop: "Desktop",
  create: "Create & style",
  edit: "Edit & move",
  markdown: "Markdown style",
  commands: "Commands",
  slash: "Slash commands",
};
const caps: Record<string, string> = {
  "⌘": "Cmd",
  "⇧": "Shift",
  "⌃": "Ctrl",
  "⌥": "Option",
  "⇥": "Tab",
  "⎋": "Esc",
  "↑": "Up",
  "↓": "Down",
  "←": "Left",
  "→": "Right",
  "↵": "Enter",
  "↩": "Enter",
  "⌫": "Backspace",
  "⌦": "Delete",
};

export type GuideRow = { label: string; keys: string[]; terms: string };
export type GuideSection = {
  id: Category;
  title: string;
  tab: string;
  groups: { name: string; rows: GuideRow[] }[];
};

// Pairs use the editor's stable command names. The catalogue test checks
// the top result, so the displayed shortcut can be followed by Enter.
export const slashGuide: [string, [string, string][]][] = [
  [
    "Basic",
    [
      ["Text", "text"],
      ["Page", "page"],
      ["Bulleted list", "bullet"],
      ["Numbered list", "num"],
      ["To-do list", "todo"],
      ["Toggle", "toggle"],
      ["Divider", "div"],
      ["Quote", "quote"],
      ["Heading 1", "h1"],
      ["Heading 2", "h2"],
      ["Heading 3", "h3"],
      ["Heading 4", "####"],
      ["Table", "table"],
      ["Callout", "callout"],
      ["Link to page", "link"],
      ["Date", "date"],
      ["Emoji", "emoji"],
    ],
  ],
  [
    "Media",
    [
      ["Image", "image"],
      ["Video", "video"],
      ["Audio", "audio"],
      ["Code", "code"],
      ["File", "file"],
      ["Bookmark", "book"],
      ["PDF preview", "pdf"],
      ["Embed", "embed"],
      ["HTML", "html"],
    ],
  ],
  [
    "Databases",
    [
      ["Database", "db"],
      ["Table view", "table view"],
      ["Board view", "board"],
      ["Calendar view", "calendar"],
      ["Gallery view", "gallery"],
      ["Timeline view", "timeline"],
      ["Feed view", "feed"],
      ["Map view", "map"],
      ["Dashboard view", "dashboard"],
      ["Form view", "form"],
      ["Custom view", "custom"],
      ["Vertical bar chart", "bar"],
      ["Line chart", "line"],
      ["Donut chart", "donut"],
    ],
  ],
  [
    "Advanced",
    [
      ["Table of contents", "toc"],
      ["Equation", "latex"],
      ["LaTeX document", "tex"],
      ["Button", "button"],
      ["Custom block", "custom block"],
      ["Custom page", "custom page"],
      ["Tabs", "tabs"],
      ["Columns · 2", "2col"],
      ["Columns · 3", "3col"],
      ["Columns · 4", "4col"],
      ["Columns · 5", "5col"],
      ["Toggle heading 1", "th1"],
      ["Toggle heading 2", "th2"],
      ["Toggle heading 3", "th3"],
    ],
  ],
  [
    "AI",
    [
      ["Ask AI", "ai"],
      ["AI chat", "ai chat"],
      ["AI block", "ai block"],
      ["AI Meeting Notes", "meeting"],
      ["Import from ChatGPT", "chatgpt"],
    ],
  ],
  [
    "Actions",
    [
      ["Move to", "moveto"],
      ["Duplicate", "duplicate"],
      ["Delete", "delete"],
    ],
  ],
];
const markdown: string[][] = [
  ["Bold", "**text**"],
  ["Italic", "*text*"],
  ["Inline code", "`code`"],
  ["Strikethrough", "~~text~~"],
  ["Heading 1", "#", "Space"],
  ["Heading 2", "##", "Space"],
  ["Heading 3", "###", "Space"],
  ["Bulleted list", "-", "Space"],
  ["Numbered list", "1.", "Space"],
  ["To-do list", "[]", "Space"],
  ["Toggle", ">", "Space"],
  ["Quote", '"', "Space"],
  ["Divider", "---"],
  ["Code", "```"],
  ["Table", "| A | B |", "Enter"],
  ["Subscript", "H~2~O"],
  ["Superscript", "x^2^"],
  ["Emoji", ":smile:"],
];

export function shortcutGuide(
  locale: string,
  isMac: boolean,
  canCreate: boolean,
): GuideSection[] {
  const l = (label: string) => desktopLabel(locale, label);
  const binding = shortcutReference("", isMac, canCreate);
  const byId = new Map(binding.map((item) => [item.id, item]));
  const covered = new Set<string>();
  const sections: GuideSection[] = [];
  const row = (
    label: string,
    keys: string[],
    terms: string[] = [],
  ): GuideRow => ({
    label: l(label),
    keys,
    terms: [l(label), label, desktopLabel("zh", label), ...terms]
      .join(" ")
      .toLowerCase(),
  });
  const editorTip = (en: string, zh: string, keys: string[]) =>
    row(locale.startsWith("zh") ? zh : en, keys, [en, zh, keys.join("")]);
  const entries = (...ids: string[]) =>
    ids.flatMap((id) => {
      covered.add(id);
      const b = byId.get(id);
      if (!b) return [];
      return [
        row(
          b.label,
          b.keys.map((key) => caps[key] ?? key),
          [...(b.keywords ?? []), b.keys.join("")],
        ),
      ];
    });
  function section(id: Category, groups: [string, GuideRow[]][]) {
    const populated = groups
      .filter(([, rows]) => rows.length)
      .map(([name, rows]) => ({ name: l(name), rows }));
    if (populated.length)
      sections.push({
        id,
        title: l(titles[id]),
        tab: l(id === "markdown" ? "Markdown" : titles[id]),
        groups: populated,
      });
  }
  section("popular", [
    [
      "",
      entries(
        "find-in-page",
        "quick-find",
        "selected-link",
        "copy-page-name",
        "go-back",
        "go-forward",
        "previous-row",
        "next-row",
        "toggle-theme",
        "toggle-contrast",
        "toggle-sidebar",
        "toggle-ai",
        "help-shortcuts",
      ),
    ],
  ]);
  section("desktop", [
    [
      "",
      [
        ...entries(
          "new-page",
          "new-tab",
          "new-window",
          "close-tab",
          "restore-tab",
          "next-tab",
          "previous-tab",
          "select-tab",
          "last-tab",
          "close-window",
          "settings",
          "search-workspace",
        ),
        row("Open link in a new tab", [isMac ? "Cmd" : "Ctrl", "Click"]),
        row("Open in side peek", [isMac ? "Option" : "Alt", "Click"]),
      ],
    ],
  ]);
  if (canCreate) {
    section("create", [
      [
        "",
        entries(
          "insert-line",
          "break-line",
          "selection-comment",
          "bold",
          "italic",
          "underline",
          "strike",
          "selected-link",
          "inline-code",
          "clear-format",
          "indent-block",
          "outdent-block",
          "equation",
          "suggest",
          "repeat-color",
          "ask-inline",
        ),
      ],
      [
        "Turn into",
        entries(
          ...binding
            .filter((item) => item.id.startsWith("block-type-"))
            .map((item) => item.id),
        ),
      ],
    ]);
    section("edit", [
      [
        "",
        entries(
          "select-block",
          "expand-selection-up",
          "expand-selection-down",
          "duplicate-block",
          "block-actions",
          "move-to-page",
          "move-selection-up",
          "move-selection-down",
          "move-block-up",
          "move-block-down",
          "toggle-task",
          "toggle-all",
          "rename",
          "undo",
          "redo",
          "replace-in-page",
        ),
      ],
      [
        "Table",
        [
          editorTip("Fill selected cells down", "选中多格后向下填充", [isMac ? "Cmd" : "Ctrl", "D"]),
          editorTip("Fill selected cells right", "选中多格后向右填充", [isMac ? "Cmd" : "Ctrl", "R"]),
          editorTip("Duplicate a whole row or column", "复制选中的整行或整列", [isMac ? "Cmd" : "Ctrl", "D"]),
        ],
      ],
      [
        locale.startsWith("zh") ? "选中内容块后" : "With blocks selected",
        [
          editorTip("Preview or close a selected image", "预览选中的图片或关闭预览", ["Space"]),
          editorTip("Drag the block handle to copy", "拖动六点手柄复制内容块", [isMac ? "Option" : "Alt", locale.startsWith("zh") ? "拖动" : "Drag"]),
          editorTip("Write below the selection", "在选区下方继续输入", ["Shift", "Enter"]),
        ],
      ],
    ]);
    section("markdown", [
      ["", markdown.map(([label, ...keys]) => row(label, keys))],
    ]);
  }
  section("commands", [
    ...(canCreate
      ? ([
          [
            "At commands",
            [
              row("Mention an agent", ["@jarvis"]),
              row("Mention a page", ["@page"]),
              row("Mention a date", ["@today"]),
            ],
          ],
          [
            "Page links",
            [
              row("Link to a page", ["[[page name"]),
              row("Link to a page", ["+page name"]),
            ],
          ],
        ] as [string, GuideRow[]][])
      : []),
    [
      "Navigation",
      entries(
        ...binding
          .filter(
            (b) =>
              !covered.has(b.id) &&
              (canCreate ||
                b.scope !== "editor" ||
                ["find-next", "find-prev", "present-page"].includes(b.id)),
          )
          .map((b) => b.id),
      ),
    ],
    [
      "PDF",
      [
        row("Find in PDF", [isMac ? "Cmd" : "Ctrl", "F"]),
        row("Previous page", ["Left"]),
        row("Next page", ["Right"]),
        row("Zoom in", ["+"]),
        row("Zoom out", ["-"]),
      ],
    ],
  ]);
  if (canCreate)
    section(
      "slash",
      slashGuide.map(([name, items]) => [
        name,
        items.map(([id, command]) =>
          row(slashTitles[id] ?? id, ["/" + command], [id]),
        ),
      ]),
    );
  return sections;
}

export function filterGuide(sections: GuideSection[], query: string) {
  const term = query.trim().toLowerCase();
  if (!term) return sections;
  const normalized = plainCombo(term);
  return sections.flatMap((section) => {
    if (section.title.toLowerCase().includes(term)) return [section];
    const groups = section.groups.flatMap((group) => {
      if (group.name.toLowerCase().includes(term)) return [group];
      const rows = group.rows.filter(
        (row) =>
          (term !== "+" && row.terms.includes(term)) ||
          row.keys.some((k) => k.toLowerCase().includes(term)) ||
          (!!normalized && plainCombo(row.keys.join("")).includes(normalized)),
      );
      return rows.length ? [{ ...group, rows }] : [];
    });
    return groups.length ? [{ ...section, groups }] : [];
  });
}
