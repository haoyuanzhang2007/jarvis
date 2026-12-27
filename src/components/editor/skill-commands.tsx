"use client";

import { useCallback, useMemo } from "react";
import type { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import {
  MessageCircleQuestion,
  PenLine,
  SpellCheck,
  TextAlignStart,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import { chatCommands } from "@/lib/chat-skills";
import { pageSelection, type SelectionAnchor } from "@/lib/agent-selection";
import { liveEditors } from "@/lib/live-pages";
import { contentHashOf } from "@/lib/page-snapshots";
import { useSkills } from "../skill-context";
import { DropdownMenuItem } from "../ui/dropdown-menu";

export type EditorSkill = {
  id: string;
  label: string;
  hint: string;
  prompt: string;
  readOnly?: boolean;
  skillPageId?: string;
  icon: typeof Zap;
  aliases: string;
};
export type EditorRequest = {
  pageId: string;
  /** A blank insertion point still supplies the open page to the workspace agent. */
  withoutSelection?:boolean;
  meetingBlockId?:string;
  skill: EditorSkill;
  anchor: () => SelectionAnchor | undefined;
  release: () => void;
};
export type SkillTarget = { block: number } | { from: number; to: number };

const builtin = {
  improve: [PenLine, "improve writing 润色 改进写作"],
  proofread: [SpellCheck, "proofread grammar spell 校对 语法 拼写"],
  explain: [MessageCircleQuestion, "explain 解释 说明"],
  reformat: [TextAlignStart, "reformat 调整格式 排版"],
} as const;

export function editorPassage(editor: Editor, target?: SkillTarget) {
  const live = [...liveEditors.entries()].find(
    ([, item]) => item.editor === editor,
  );
  if (!live || editor.isDestroyed) return;
  const [pageId, item] = live;
  const { doc } = editor.state;
  if (!target) {
    const pick = item.selection?.();
    if (pick) return { pageId, item, doc, pick };
    return;
  }
  if ("block" in target) {
    const pos = target.block;
    const node = doc.nodeAt(pos);
    if (!node) return;
    if (node.isTextblock) {
      if (!node.textContent.trim()) return;
      target = { from: pos + 1, to: pos + 1 + node.content.size };
    } else {
      const at = doc.resolve(pos);
      if (at.depth && node.type.name==="interactiveVisual" && !at.textOffset) {
        const first=at.index(0);
        const visualPath=Array.from({length:at.depth},(_,index)=>at.index(index+1));
        const range={kind:"blocks" as const,first,last:first,visualPath};
        return {pageId,item,doc,pick:{pageId,range,count:1,excerpt:""}};
      }
      const blockId = node.attrs.id;
      if (!blockId) return;
      const pick = pageSelection(pageId, editor.state, [blockId]);
      if (pick) return { pageId, item, doc, pick };
      return;
    }
  }
  if (
    target.from >= target.to ||
    target.from < 0 ||
    target.to > doc.content.size
  )
    return;
  const selection = TextSelection.create(doc, target.from, target.to);
  const pick = pageSelection(pageId, { doc, selection });
  if (pick && pick.excerpt) return { pageId, item, doc, pick };
}

export function useEditorSkills(editor: Editor, locale: string) {
  const { available, skills, submit } = useSkills();
  const zh = locale.startsWith("zh");
  const commands = useMemo<EditorSkill[]>(() => {
    if (!available || !submit) return [];
    const items: EditorSkill[] = [];
    for (const choice of chatCommands(
      skills.filter((s) => s.inEditor),
      [],
      "",
      zh,
    )) {
      const { id, label } = choice;
      if (choice.kind === "skill") {
        items.push({
          id,
          label,
          skillPageId: choice.skill.pageId,
          aliases: choice.skill.description,
          hint:
            choice.skill.description ||
            (zh ? "对选中内容使用技能" : "Use on the selection"),
          prompt: zh
            ? "对选中内容运行这个技能。"
            : "Run this skill on my selection.",
          icon: Zap,
        });
      } else if (choice.kind === "builtin" && choice.key in builtin) {
        const [icon, aliases] = builtin[choice.key as keyof typeof builtin];
        const readOnly = choice.key === "explain";
        const scope = readOnly
          ? ""
          : zh
            ? "直接修改选中文本。"
            : "Edit the selection directly. ";
        items.push({
          id,
          label,
          aliases,
          hint: choice.body,
          icon,
          prompt: scope + choice.body,
          readOnly,
        });
      }
    }
    return items;
  }, [skills, available, zh, submit]);
  const apply = useCallback(
    (skill: EditorSkill, target?: SkillTarget) => {
      if (!submit || editor.isDestroyed) return;
      const passage = editorPassage(editor, target);
      if (!passage) {
        toast.message(
          zh
            ? "请先选择页面中的文字。"
            : "Select text on a page to use this skill.",
        );
        return;
      }
      const { pageId, item, doc, pick } = passage;
      const current = () =>
        !editor.isDestroyed &&
        liveEditors.get(pageId)?.editor === editor &&
        editor.state.doc === doc;
      editor.commands.setMeta("latent-format-selection", "hide");
      submit({
        skill,
        pageId,
        anchor() {
          if (!current() || item.pending()) return;
          return {
            pageId,
            range: pick.range,
            hash: contentHashOf(JSON.parse(item.saved())),
          };
        },
        release() {
          if (
            current() &&
            JSON.stringify(item.selection?.()?.range) ===
              JSON.stringify(pick.range)
          )
            item.clearSelection?.();
        },
      });
    },
    [submit, editor, zh],
  );
  return { commands, apply };
}

export function SkillRows({
  commands,
  choose,
}: {
  commands: EditorSkill[];
  choose: (item: EditorSkill) => void;
}) {
  return commands.map((item) => (
    <DropdownMenuItem
      key={item.id}
      onSelect={() => choose(item)}
      title={item.hint}
    >
      <item.icon className="size-4 shrink-0 text-muted" />
      <span className="truncate">{item.label}</span>
    </DropdownMenuItem>
  ));
}
