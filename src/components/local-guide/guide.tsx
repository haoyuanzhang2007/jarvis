"use client";

import { shortcutText, useIsMac } from "@/lib/use-is-mac";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Title, Description } from "@radix-ui/react-dialog";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  Cloud,
  Compass,
  FilePlus2,
  FileUp,
  GripVertical,
  MessageSquareText,
  Mic,
  Monitor,
  Moon,
  Search,
  Slash,
  Sun,
  Undo2,
} from "lucide-react";
import { useTheme } from "next-themes";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { LOCALES, t } from "@/lib/i18n";
import { defaultLocalNames, guideSteps, validGuideName, type GuideStep } from "@/lib/local-guide";
import type { ChatModelInfo } from "@/lib/chat-model";
import { saveLocalGuideAction } from "@/server/actions/local-guide";
import { createPageAction } from "@/server/actions/pages";
import { CodexSetup, type Connection } from "./codex-setup";
import { Portrait, EditorPractice, CommentPractice, DestinationPreview } from "./practice";
import { WorkspaceTour } from "./workspace-tour";
import "./guide.css";

type Props = {
  first: GuideStep | null;
  canSyncOneDrive: boolean;
  workspace: { id: string; name: string; slug: string };
  name: string;
  locale: string;
  model: ChatModelInfo;
  onClose: () => void;
};

export type Destination = "tour" | "page" | "import" | "meetings" | "onedrive";
type Target = Destination | "settings" | "dismiss";

function Tip({ icon: Icon, title, children }: { icon: typeof Search; title: ReactNode; children: ReactNode }) {
  return (
    <li>
      <Icon aria-hidden />
      <div>
        <strong>{title}</strong>
        <p>{children}</p>
      </div>
    </li>
  );
}

export function LocalGuide({ first, canSyncOneDrive, workspace, name, locale, model, onClose }: Props) {
  const router = useRouter();
  const { theme, systemTheme, setTheme } = useTheme();
  const [open, setOpen] = useState(true);
  const [step, setStep] = useState<GuideStep>(first ?? "profile");
  const [backwards, setBackwards] = useState(false);
  const [tour, setTour] = useState(false);
  const [destination, setDestination] = useState<Destination>("tour");
  const [connection, setConnection] = useState<Connection>({ state: "idle" });
  const [draft, setDraft] = useState({ name, workspace: workspace.name, locale });
  const saved = useRef(draft);
  const [appearance, chooseAppearance] = useState(theme ?? "system");
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const [error, setError] = useState<"invalid" | "stale" | "save" | "unavailable">();
  const heading = useRef<HTMLHeadingElement>(null);
  const finished = useRef(false);
  const nextRoute = useRef<string | null>(null);
  const appleKeys = useIsMac();
  const zh = draft.locale.startsWith("zh");
  const base = "/w/" + workspace.slug;
  const index = guideSteps.indexOf(step);
  const connecting = connection.state === "saving";
  const locked = busy || connecting;

  useEffect(() => {
    if (tour) return;
    heading.current?.focus({ preventScroll: true });
  }, [step, tour]);

  const messages = {
    invalid: zh ? "请填写称呼和工作区名称，每项最多 80 个字符。" : "Enter both names, up to 80 characters each.",
    save: zh ? "保存失败。你的输入还在，请重试。" : "Couldn’t save. Your entries are still here. Try again.",
    stale: zh
      ? "另一窗口已更改设置。请关闭引导后重新打开。"
      : "Setup changed in another window. Close the guide and reopen it.",
    unavailable: zh
      ? "只有本机工作区所有者可以更改这些设置。"
      : "Only the local workspace owner can change these settings.",
  };

  async function change(to: GuideStep | null, target: Target = "dismiss") {
    if (submitting.current || connecting || finished.current) return;
    const profile = step === "profile" && to === "editor";
    const after = { name: draft.name.trim(), workspace: draft.workspace.trim(), locale: draft.locale };
    if (profile && (!validGuideName(draft.name) || !validGuideName(draft.workspace))) {
      setError("invalid");
      const key = validGuideName(draft.name) ? "workspace" : "name";
      document.querySelector<HTMLInputElement>("#guide-profile input[name=" + key + "]")?.focus();
      return;
    }
    const old = saved.current;
    const edited =
      profile && (after.name !== old.name || after.workspace !== old.workspace || after.locale !== old.locale);
    submitting.current = true;
    setBusy(true);
    setError(undefined);
    try {
      if (first || edited) {
        const result = await saveLocalGuideAction({
          workspaceId: workspace.id,
          from: first ? step : null,
          to: first ? to : null,
          ...(edited && { settings: { before: old, after } }),
        });
        if ("error" in result) {
          setError(result.error);
          return;
        }
      }
      if (profile) {
        saved.current = after;
        setDraft(after);
        if (appearance !== theme) setTheme(appearance);
      }
      if (to) {
        setBackwards(guideSteps.indexOf(to) < index);
        setStep(to);
        return;
      }
      // Navigation is intentional and happens only after the user selected
      // a destination. Never create sample notes or request audio permission.
      if (target === "page") {
        try {
          const page = await createPageAction({ workspaceId: workspace.id, type: "PAGE", parentId: null });
          if ("error" in page) throw new Error();
          nextRoute.current = base + "/" + page.id;
        } catch {
          toast.error(
            zh ? "无法创建页面。请在侧边栏中重试。" : "Couldn’t create a page. Try again from the sidebar.",
          );
        }
      } else if (target === "import") nextRoute.current = base + "/settings/import";
      else if (target === "onedrive" && canSyncOneDrive) nextRoute.current = base + "/settings?section=onedrive";
      else if (target === "meetings") nextRoute.current = base + "/meetings";
      else if (target === "settings") nextRoute.current = base + "/settings?section=ai";
      finished.current = true;
      setOpen(false);
    } catch {
      setError("save");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  const skip = () => {
    if (locked) return;
    if (error === "stale" || error === "unavailable" || error === "save") {
      // A broken connection should never lock someone out of their notes.
      finished.current = true;
      setOpen(false);
      router.refresh();
      return;
    }
    void change(null);
  };

  const primary = [
    zh ? "保存并继续" : "Save and continue",
    zh ? "继续" : "Continue",
    zh ? "继续" : "Continue",
    {
      tour: zh ? "开始参观" : "Start tour",
      page: zh ? "新建页面" : "Create page",
      import: zh ? "打开导入" : "Open import",
      meetings: zh ? "打开会议" : "Open meetings",
      onedrive: zh ? "打开同步设置" : "Open sync settings",
    }[destination],
  ][index];
  const choices = [
    [
      "tour",
      Compass,
      zh ? "参观工作区" : "Tour the workspace",
      zh ? "在真实界面上找到常用工具。" : "Find the main controls in your workspace.",
    ],
    [
      "page",
      FilePlus2,
      zh ? "写一篇笔记" : "Write a note",
      zh ? "新建一个空白页面，直接开始写。" : "Create a blank page and start writing.",
    ],
    [
      "import",
      FileUp,
      zh ? "导入已有资料" : "Bring in your files",
      zh ? "将文档或对话整理成可编辑的页面。" : "Turn files or conversations into pages.",
    ],
    [
      "meetings",
      Mic,
      zh ? "记录一次会议" : "Take meeting notes",
      zh ? "选择语言和音频来源，手动开始转写。" : "Choose a language and source before recording.",
    ],
    [
      "onedrive",
      Cloud,
      zh ? "用 OneDrive 同步" : "Sync with OneDrive",
      zh ? "同步这台电脑，或连接已有工作区。" : "Set up this computer or join a workspace.",
    ],
  ] as const;

  const forward = () => {
    if (step !== "start") void change(guideSteps[index + 1]);
    else if (destination === "tour") setTour(true);
    else void change(null, destination);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!value) skip();
      }}
    >
      <DialogContent
        data-local-guide={tour ? "tour" : step}
        data-backwards={backwards || undefined}
        className={tour ? "guide-tour" : "local-guide"}
        overlayClassName={tour ? "guide-tour-backdrop" : "guide-backdrop"}
        onPointerDownOutside={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => {
          if (
            event.isComposing ||
            (event.target instanceof Element && event.target.matches('.guide-example [aria-expanded="true"]'))
          )
            event.preventDefault();
        }}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          heading.current?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={() => {
          if (!finished.current) return;
          onClose();
          if (nextRoute.current) router.push(nextRoute.current);
        }}
        onKeyDown={(event) => {
          if (event.key !== "Escape") event.stopPropagation();
        }}
      >
        {tour ? (
          <WorkspaceTour
            zh={zh}
            busy={locked}
            onExit={skip}
            onBack={() => {
              setBackwards(true);
              setTour(false);
            }}
            error={error && messages[error]}
          />
        ) : (
          <>
            <div className="guide-main">
              <div className="guide-progress">
                <span
                  role="progressbar"
                  aria-label={zh ? "入门进度" : "Setup progress"}
                  aria-valuenow={index + 1}
                  aria-valuemin={1}
                  aria-valuemax={guideSteps.length}
                >
                  {guideSteps.map((id, i) => (
                    <i key={id} data-active={i <= index || undefined} />
                  ))}
                </span>
                <span aria-hidden>
                  {index + 1} / {guideSteps.length}
                </span>
                <button type="button" onClick={skip} disabled={locked}>
                  {error && error !== "invalid"
                    ? zh
                      ? "关闭"
                      : "Close"
                    : step === "start"
                      ? zh
                        ? "直接使用"
                        : "Finish"
                      : zh
                        ? "跳过引导"
                        : "Skip tour"}
                </button>
              </div>
              <div key={step} className="guide-copy">
                <Title ref={heading} tabIndex={-1}>
                  {
                    [
                      zh ? "欢迎使用 Jarvis" : "Welcome to Jarvis",
                      zh ? "从一个区块开始" : "Start with a block",
                      zh ? "邀请 Jarvis 帮忙" : "Ask Jarvis for help",
                      zh ? "想从哪里开始？" : "Where would you like to start?",
                    ][index]
                  }
                </Title>
                <Description>
                  {
                    [
                      canSyncOneDrive
                        ? zh
                          ? "笔记和附件默认保存在这台电脑上。最后一步可以选择用 OneDrive 同步。"
                          : "Notes and files are saved on this computer. You can choose OneDrive sync in the last step."
                        : zh
                          ? "笔记和附件保存在本机。先给你的工作区取个名字。"
                          : "Notes and files stay on this device. Give your workspace a name to get started.",
                      zh
                        ? "每段文字、图片和待办都是独立的区块。你可以在练习页试一试，不会改动笔记。"
                        : "Text, images and to-dos are blocks. Try the practice page without changing your notes.",
                      zh
                        ? shortcutText("点右下角的头像讨论整篇笔记。也可以选中文字，按 ⌘ ⇧ M 添加批注，再输入 @jarvis。", appleKeys)
                        : shortcutText("Open chat from the bottom right. Or select text, press ⌘ ⇧ M to comment and mention @jarvis.", appleKeys),
                      zh
                        ? "以后随时可以从侧边栏左下角的「？」重新打开新手引导。"
                        : "Replay setup anytime from the question mark at the bottom of the sidebar.",
                    ][index]
                  }
                </Description>
                {step === "profile" && (
                  <form
                    id="guide-profile"
                    onSubmit={(event) => {
                      event.preventDefault();
                      forward();
                    }}
                    noValidate
                  >
                    {(["name", "workspace"] as const).map((key) => (
                      <label key={key}>
                        {key === "name"
                          ? zh
                            ? "怎么称呼你？"
                            : "Your name"
                          : zh
                            ? "工作区名称"
                            : "Workspace name"}
                        <input
                          autoComplete="off"
                          maxLength={80}
                          value={draft[key]}
                          name={key}
                          onFocus={(event) => event.currentTarget.select()}
                          disabled={busy}
                          aria-invalid={error === "invalid" && !validGuideName(draft[key])}
                          placeholder={
                            key === "name"
                              ? zh
                                ? "你的名字"
                                : "Your name"
                              : zh
                                ? "例如，课程笔记"
                                : "e.g. Study notes"
                          }
                          onChange={(event) => {
                            setError(undefined);
                            setDraft({ ...draft, [key]: event.target.value });
                          }}
                        />
                      </label>
                    ))}
                    <label>
                      {t(draft.locale, "language")}
                      <span className="guide-select">
                        <select
                          value={draft.locale}
                          disabled={busy}
                          onChange={(event) => {
                            const next = event.target.value;
                            const names = defaultLocalNames(draft.locale);
                            const defaults = defaultLocalNames(next);
                            setDraft({
                              locale: next,
                              name: first && draft.name === names.name ? defaults.name : draft.name,
                              workspace:
                                first && draft.workspace === names.workspace
                                  ? defaults.workspace
                                  : draft.workspace,
                            });
                          }}
                        >
                          {LOCALES.map((item) => (
                            <option key={item.code} value={item.code}>
                              {item.label}
                            </option>
                          ))}
                        </select>
                        <ChevronDown aria-hidden />
                      </span>
                    </label>
                    <fieldset disabled={busy}>
                      <legend>{zh ? "外观" : "Appearance"}</legend>
                      <div className="guide-themes">
                        {(
                          [
                            ["system", Monitor, zh ? "跟随系统" : "System"],
                            ["light", Sun, zh ? "浅色" : "Light"],
                            ["dark", Moon, zh ? "深色" : "Dark"],
                          ] as const
                        ).map(([key, Icon, label]) => (
                          <button
                            type="button"
                            key={key}
                            aria-pressed={appearance === key}
                            onClick={() => chooseAppearance(key)}
                          >
                            <Icon />
                            {label}
                          </button>
                        ))}
                      </div>
                    </fieldset>
                  </form>
                )}
                {step === "editor" && (
                  <ul className="guide-tips">
                    <Tip icon={Slash} title={zh ? "输入 / 插入区块" : "Type / to insert"}>
                      {zh
                        ? "在练习页输入 /，试着插入一项待办、一个标题或公式。"
                        : "Try a to-do, heading or equation on the practice page."}
                    </Tip>
                    <Tip icon={GripVertical} title={zh ? "拖动六点手柄" : "Drag the six dots"}>
                      {zh
                        ? "把指针移到段落左边，按住手柄调整顺序。"
                        : "Hover over the left edge of a block and drag its handle to reorder it."}
                    </Tip>
                    <Tip icon={Search} title={zh ? shortcutText("按 ⌘ K 查找内容", appleKeys) : shortcutText("Press ⌘ K to search", appleKeys)}>
                      {zh
                        ? "搜索页面或笔记内容。还可以用子页面整理课程与项目。"
                        : "Find a page quickly. Nest pages in the sidebar to organize a course or project."}
                    </Tip>
                  </ul>
                )}
                {step === "assistant" && (
                  <>
                    <ul className="guide-tips">
                      <Tip
                        icon={MessageSquareText}
                        title={zh ? "从一段话改到整篇笔记" : "A comment anchors your request"}
                      >
                        {zh
                          ? "Jarvis 能按你的要求读取和修改工作区里的其他页面。"
                          : "Jarvis can read and edit the entire workspace on request, including other pages."}
                      </Tip>
                      <Tip icon={Undo2} title={zh ? "改动会直接写入" : "Edits apply directly"}>
                        {zh ? "在工作记录里可以查看和撤销修改。" : "Review and undo changes in the work log."}
                      </Tip>
                    </ul>
                    <CodexSetup
                      workspaceId={workspace.id}
                      model={model}
                      zh={zh}
                      connection={connection}
                      setConnection={setConnection}
                      settings={() => void change(null, "settings")}
                    />
                  </>
                )}
                {step === "start" && (
                  <fieldset className="guide-choices" disabled={busy}>
                    <legend className="sr-only">{zh ? "选择下一步" : "Next step"}</legend>
                    {choices.filter(([value]) => value !== "onedrive" || canSyncOneDrive).map(([value, Icon, title, text]) => (
                      <label key={value} data-selected={destination === value || undefined}>
                        <input
                          type="radio"
                          name="guide-action"
                          value={value}
                          checked={destination === value}
                          onChange={() => setDestination(value)}
                        />
                        <Icon />
                        <span>
                          <strong>{title}</strong>
                          <small>{text}</small>
                        </span>
                        {destination === value && <Check className="guide-check" />}
                      </label>
                    ))}
                  </fieldset>
                )}
              </div>
              {error && (
                <p className="guide-error" role="alert">
                  {messages[error]}
                </p>
              )}
              <div className="guide-footer">
                {index > 0 && (
                  <button
                    type="button"
                    disabled={locked}
                    className="guide-back"
                    onClick={() => void change(guideSteps[index - 1])}
                  >
                    <ArrowLeft />
                    {zh ? "上一步" : "Back"}
                  </button>
                )}
                <button
                  type={step === "profile" ? "submit" : "button"}
                  form={step === "profile" ? "guide-profile" : undefined}
                  className="guide-primary"
                  onClick={step === "profile" ? undefined : forward}
                  disabled={locked}
                >
                  {busy ? (zh ? "保存中…" : "Saving…") : primary}
                </button>
              </div>
            </div>
            <div className="guide-stage" key={step}>
              {step === "profile" && (
                <Portrait
                  zh={zh}
                  draft={draft}
                  dark={(appearance === "system" ? systemTheme : appearance) === "dark"}
                />
              )}
              {step === "editor" && <EditorPractice zh={zh} />}
              {step === "assistant" && <CommentPractice zh={zh} />}
              {step === "start" && (
                <DestinationPreview zh={zh} destination={destination} workspace={draft.workspace} />
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
