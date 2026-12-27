"use client";

import {
  createContext,
  useContext,
  useState,
  useMemo,
  useRef,
  useCallback,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import { saveSkillAction, type SkillRequest } from "@/server/actions/skills";
import { SKILL_UPLOAD_BYTES, type AgentSkill } from "@/lib/agent-skills";
import type { EditorRequest } from "./editor/skill-commands";
import { useWorkspacePages } from "./workspace-pages";

type State = {
  available: boolean;
  slug: string;
  zh: boolean;
  skills: AgentSkill[];
  busy: boolean;
  submit?: (request: EditorRequest) => void;
  save: (input: SkillRequest, file?: File) => Promise<string | undefined>;
};
const fallback: State = {
  available: false,
  zh: false,
  slug: "",
  skills: [],
  busy: false,
  save: async () => undefined,
};
const SkillContext = createContext<State>(fallback);
export const useSkills = () => useContext(SkillContext);

export function SkillProvider({
  initial,
  workspaceId,
  slug,
  locale,
  children,
  submit,
}: {
  submit: (request: EditorRequest) => void;
  initial?: AgentSkill[];
  workspaceId: string;
  slug: string;
  locale: string;
  children: ReactNode;
}) {
  const zh = locale.startsWith("zh");
  const pages = useWorkspacePages();
  const [snapshot, setSnapshot] = useState({ initial, skills: initial });
  if (snapshot.initial !== initial) setSnapshot({ initial, skills: initial });
  const skills = useMemo(
    () =>
      (snapshot.skills ?? []).map((s) => {
        const page = pages.get(s.pageId);
        return page ? { ...s, title: page.title, icon: page.icon } : s;
      }),
    [snapshot.skills, pages],
  );
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const save = useCallback(
    async (input: SkillRequest, file?: File) => {
      if (!initial) return;
      if (pending.current) {
        toast.message(
          zh
            ? "正在保存上一个更改，请稍后重试。"
            : "Saving the previous change. Try again in a moment.",
        );
        return;
      }
      if (file && file.size > SKILL_UPLOAD_BYTES) {
        toast.error(
          zh
            ? "请选择 768 KB 以内的文件。"
            : "Choose a file no larger than 768 KB.",
        );
        return;
      }
      pending.current = true;
      setBusy(true);
      try {
        const upload = file ? new FormData() : undefined;
        if (file) upload?.set("file", file);
        const result = await saveSkillAction(workspaceId, input, upload);
        if (!result.ok) {
          toast.error(result.error);
          return;
        }
        setSnapshot((current) => ({ ...current, skills: result.skills }));
        if (result.skipped)
          toast.message(
            zh
              ? `跳过了 ${result.skipped} 个不支持的文件`
              : `Skipped ${result.skipped} unsupported file${result.skipped === 1 ? "" : "s"}`,
          );
        if (input.kind === "link")
          toast.success(zh ? "已添加到技能库" : "Added to your skills");
        if (input.kind === "unlink")
          toast.success(
            zh
              ? "已从技能库移除，原页面已保留。"
              : "Removed from skills. The page was kept.",
          );
        return result.pageId;
      } catch {
        toast.error(
          zh
            ? "无法保存技能，请重试。"
            : "Could not save this skill. Try again.",
        );
      } finally {
        pending.current = false;
        setBusy(false);
      }
    },
    [initial, workspaceId, zh],
  );
  const value = useMemo(
    () => ({ available: !!initial, slug, zh, skills, busy, save, submit }),
    [initial, slug, zh, skills, busy, save, submit],
  );
  return (
    <SkillContext.Provider value={value}>{children}</SkillContext.Provider>
  );
}
