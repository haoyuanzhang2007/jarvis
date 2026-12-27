"use client";

import type { Editor } from "@tiptap/core";
import {
  Check,
  ChevronRight,
  CodeXml,
  FileText,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  Heading5,
  Heading6,
  List,
  ListOrdered,
  ListTodo,
  Quote,
  SquareSigma,
  createLucideIcon,
  Type,
  type LucideIcon,
} from "lucide-react";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { desktopLabel } from "@/lib/desktop-locale";
import { t } from "@/lib/i18n";
import type { BlockType } from "@/lib/block-conversion";
import { currentLine } from "./turn-page";
import { TurnPagePicker } from "./turn-page-picker";
import { equationBlock, requestBlockEquation } from "./turn-equation";
import { TOGGLE_LEVELS, formatHeading } from "./block-format";
import { prepareTransform } from "./toggle-edit";

const SquareType = createLucideIcon("SquareType", [
  [
    "rect",
    { x: "2.5", y: "2.5", width: "19", height: "19", rx: "3", key: "frame" },
  ],
  ["path", { d: "M7.5 9V7.5h9V9M12 8v9m-2 0h4", key: "type" }],
]);

const blocks = {
  paragraph: [Type, "blockText"],
  h1: [Heading1, "blockHeading1"],
  h2: [Heading2, "blockHeading2"],
  h3: [Heading3, "blockHeading3"],
  h4: [Heading4, "blockHeading4"],
  h5: [Heading5, "blockHeading5"],
  h6: [Heading6, "blockHeading6"],
  bulletedList: [List, "blockBulletedList"],
  numberedList: [ListOrdered, "blockNumberedList"],
  todoList: [ListTodo, "blockTodoList"],
  toggle: [ChevronRight, "blockToggleList"],
  code: [CodeXml, "code"],
  quote: [Quote, "blockQuote"],
  callout: [SquareType, "blockCallout"],
} satisfies Partial<Record<BlockType, [LucideIcon, Parameters<typeof t>[1]]>>;

export type TurnKind = keyof typeof blocks;
export const numberTargets: Partial<Record<BlockType, number>> = {
  paragraph: 0,
  h1: 1,
  h2: 2,
  h3: 3,
  todoList: 4,
  bulletedList: 5,
  numberedList: 6,
  toggle: 7,
  code: 8,
};

export function selectionType(editor: Editor, locale: string) {
  const select = (key: TurnKind) => {
    const [icon, label] = blocks[key];
    const text =
      key === "paragraph"
        ? locale.startsWith("zh")
          ? "正文"
          : "Normal text"
        : t(locale, label);
    return { key, icon, label: text };
  };
  for (const level of [1, 2, 3, 4, 5, 6] as const) {
    if (!editor.isActive("heading", { level })) continue;
    const current = select(`h${level}` as TurnKind);
    if (editor.getAttributes("heading").toggleHeading)
      current.label = desktopLabel(locale, "Toggle heading " + level);
    return current;
  }
  for (const [node, key] of [
    ["bulletList", "bulletedList"],
    ["orderedList", "numberedList"],
    ["taskList", "todoList"],
    ["toggle", "toggle"],
    ["callout", "callout"],
    ["codeBlock", "code"],
    ["blockquote", "quote"],
  ] as const) {
    if (editor.isActive(node)) return select(key);
  }
  return select("paragraph");
}

export function TurnChoices({
  editor,
  locale,
  pageId,
  at,
  allowed,
  current,
  convert,
  create,
  extras = false,
}: {
  editor: Editor;
  locale: string;
  pageId?: string;
  at?: number;
  allowed?: ReadonlySet<BlockType>;
  current?: BlockType | "page" | null;
  convert: (key: TurnKind) => void;
  create?: (destination?: string | null) => void;
  extras?: boolean;
}) {
  if (
    editor.isDestroyed ||
    (at !== undefined && (at < 0 || at >= editor.state.doc.content.size))
  )
    return null;
  const line = create ? currentLine(editor, at) : null;
  const equation = equationBlock(editor.state, at);
  const offset =
    at ??
    (editor.state.selection.$from.depth
      ? editor.state.selection.$from.before()
      : -1);
  const node = offset >= 0 ? editor.state.doc.nodeAt(offset) : null;
  const toggle = node?.attrs.toggleHeading;
  const row = (key: TurnKind) => {
    const selected = current === key && !toggle;
    if (!selected && allowed && !allowed.has(key)) return null;
    const [Icon, id] = blocks[key];
    return (
      <DropdownMenuItem
        key={key}
        onSelect={() => {
          if (selected) editor.view.focus();
          else convert(key);
        }}
      >
        <Icon aria-hidden />
        {t(locale, id)}
        {selected && <Check aria-hidden className="ms-auto" />}
      </DropdownMenuItem>
    );
  };
  return (
    <>
      {row("paragraph")}
      {row("h1")}
      {row("h2")}
      {row("h3")}
      {row("h4")}
      {current === "page" ? (
        <DropdownMenuItem data-command="page" onSelect={() => editor.view.focus()}>
          <FileText aria-hidden />
          {desktopLabel(locale, "Page")}
          <Check aria-hidden className="ms-auto" />
        </DropdownMenuItem>
      ) : line && create && (
        <DropdownMenuItem data-command="page" onSelect={() => create()}>
          <FileText aria-hidden />
          {desktopLabel(locale, "Page")}
        </DropdownMenuItem>
      )}
      {line?.title && create && (
        <TurnPagePicker locale={locale} pageId={pageId} choose={create} />
      )}
      {row("bulletedList")}
      {row("numberedList")}
      {row("todoList")}
      {row("toggle")}
      {row("code")}
      {row("quote")}
      {row("callout")}
      {equation && (
        <DropdownMenuItem
          data-command="block-equation"
          onSelect={() => requestBlockEquation(editor.view, at)}
        >
          <SquareSigma aria-hidden />
          {locale.startsWith("zh") ? "块级公式" : "Block equation"}
        </DropdownMenuItem>
      )}
      {node?.isTextblock &&
        TOGGLE_LEVELS.map((level) => {
          const Icon = [Heading1, Heading2, Heading3][level - 1];
          const selected = toggle && node.attrs.level === level;
          return (
            <DropdownMenuItem
              key={level}
              onSelect={() => {
                if (selected) {
                  editor.view.focus();
                  return;
                }
                const chain = editor.chain().focus();
                if (at !== undefined) chain.setNodeSelection(at);
                chain
                  .command(prepareTransform)
                  .command(formatHeading(level, true))
                  .run();
              }}
            >
              <span className="turn-fold-icon">
                <ChevronRight />
                <Icon />
              </span>
              {desktopLabel(locale, "Toggle heading " + level)}
              {selected && <Check className="ms-auto" />}
            </DropdownMenuItem>
          );
        })}
      {extras && (
        <>
          <DropdownMenuSeparator />
          {row("h5")}
          {row("h6")}
        </>
      )}
    </>
  );
}
