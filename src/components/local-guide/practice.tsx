import { shortcutText, useIsMac } from "@/lib/use-is-mac";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import {
  ArrowUp,
  BookOpen,
  CalendarDays,
  ChevronDown,
  Clock,
  Cloud,
  CloudCheck,
  FileText,
  KeyRound,
  Monitor,
  FileUp,
  GripVertical,
  Heading2,
  LayoutTemplate,
  ListTodo,
  MessageCircle,
  Mic,
  PanelLeft,
  Plus,
  RotateCcw,
  Search,
  Sigma,
  Star,
  Undo2,
} from "lucide-react";
import { JarvisMark } from "@/components/brand/jarvis-mark";
import { defaultLocalNames, type GuidePreferences } from "@/lib/local-guide";
import type { Destination } from "./guide";

type Language = { zh: boolean };

// A continuous ink drawing. Reuse the real mark for the nod, eyes and bow.
function AtTheDesk() {
  return (
    <div className="guide-drawing" aria-hidden>
      <JarvisMark motion="done" />
      <svg
        viewBox="0 0 360 214"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M9 183Q145 185 344 182m-307 8 50-.3m180 0 56-1M26 190h3m237 8h-26" />
        {/* Reading lamp and books */}
        <path d="M50 119 37 67l40-27m-18 78L42 70l36-24m-3-7 5-5q5-1 8 6l-4 5" />
        <path fill="currentColor" d="M67 70q-1-36 25-25 9 3 13 9Z" />
        <path d="M82 65q9 10 13-5M83 78l-1 8m17-17 6 6m-11-1 2 8" />
        <path d="m28 124 57-10q-3 6 2 13l-57 11q-10-1-2-14Zm4 6 31-6m11-2 2-.5" />
        <path d="m27 138 56 4q10 5 2 13l-58-4q5-7 0-13Zm10 7 36 3" fill="var(--desk)" />
        <path fill="currentColor" d="m22 158 64-2-.5 7-63 2Zm0 11 75 2-1 10-74 1q-6-6 0-13Z" />
        <path stroke="var(--desk)" d="m30 175 21 0m7 0h2" />
        {/* Cup, curled steam and pen */}
        <path d="M277 146q1 26 12 32h20q12-13 10-32m-42 0q21-8 42 0-17 8-42 0Zm43 5q19-7 13 6-4 8-16 9m-46 12q19 6 57 0" />
        <path className="guide-steam" d="M294 132c12-12-17-16-2-30" />
        <path className="guide-steam guide-steam-short" d="M308 132c10-8-8-11 3-20" />
        <path d="m224 179 4-9 26-25q5-4 9 3l-28 27-11 4Zm5-10 6 5m14-24 6 5" />
        {/* Open notebook */}
        <path fill="var(--desk)" d="M105 177l14-15q39-6 59 6 25-10 54-5l-13 15q-23-2-44 5-34-8-70-6Z" />
        <path d="m175 181 3-13m-55-1 20-1m-25 5q25-3 43 1m29-3 21-3m-23 9 23-4" />
        <g strokeWidth="2.1" className="guide-stars">
          <path d="M255 29q8 3 10 12 1-10 10-12-10-2-10-12-2 10-10 12Z" />
          <path d="M277 56h13m-6 6V50" />
          <path d="M112 106h11m-6 5v-11" />
        </g>
      </svg>
    </div>
  );
}

export function Portrait({ draft, zh, dark }: Language & { draft: GuidePreferences; dark: boolean }) {
  const name = draft.name.trim() === defaultLocalNames(draft.locale).name ? "" : draft.name.trim();
  return (
    <div className="guide-portrait" data-ink={dark ? "dark" : "light"}>
      <AtTheDesk />
      <strong>
        {name ? (
          <>
            {zh ? "你好，" : "Hello, "}
            <bdi>{name}</bdi>
          </>
        ) : zh ? (
          "你好，我是 Jarvis"
        ) : (
          "Hi, I’m Jarvis"
        )}
      </strong>
      <span>
        <bdi>{draft.workspace.trim() || (zh ? "我的工作区" : "My Workspace")}</bdi>
      </span>
    </div>
  );
}

type BlockKind = "text" | "todo" | "heading" | "equation";
const commands = [
  ["todo", ListTodo, "待办事项", "To-do list"],
  ["heading", Heading2, "标题 2", "Heading 2"],
  ["equation", Sigma, "公式", "Equation"],
] as const;

export function EditorPractice({ zh }: Language) {
  const menu = useId();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(0);
  const [kind, setKind] = useState<BlockKind | null>(null);
  const [text, setText] = useState("");
  const [checked, setChecked] = useState(false);
  const [reverse, setReverse] = useState(false);
  const pull = useRef<{ top: number; height: number; initial: boolean } | null>(null);
  const group = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const prompt = zh ? "输入 / 试试" : "Try typing /";
  const reset = () => {
    setKind(null);
    setText("");
    setOpen(false);
    setReverse(false);
    setChecked(false);
    setSelected(0);
    input.current?.focus();
  };
  function insert(type: BlockKind) {
    setKind(type);
    setOpen(false);
    setText(
      {
        text: "",
        todo: zh ? "补充一个实例" : "Add an example",
        heading: zh ? "核心概念" : "Key concepts",
        equation: "a² + b² = c²",
      }[type],
    );
    input.current?.focus();
  }
  function onKey(event: KeyboardEvent<HTMLInputElement>) {
    if (!open || event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const increment = event.key === "ArrowUp" ? -1 : 1;
      setSelected((value) => (value + increment + commands.length) % commands.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      insert(commands[selected][0]);
    } else if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
      setText("");
    }
  }

  return (
    <div className="guide-practice">
      <div className="guide-paper">
        <div className="guide-paper-top">
          <BookOpen />
          <span>{zh ? "练习页" : "Practice page"}</span>
          <button type="button" onClick={reset}>
            <RotateCcw />
            {zh ? "重置" : "Reset"}
          </button>
        </div>
        <div className="guide-paper-body">
          <h3>{zh ? "课堂笔记" : "Lecture notes"}</h3>
          <div ref={group} className="guide-blocks" data-reverse={reverse || undefined}>
            {(["note", "sample"] as const).map((id) => (
              <div key={id} className="guide-block">
                <button
                  type="button"
                  className="guide-grip"
                  aria-label={zh ? "拖动或按上下键调整顺序" : "Drag or use arrow keys to reorder"}
                  onPointerDown={(event) => {
                    if (event.button !== 0 || !event.isPrimary || !group.current) return;
                    const rect = group.current.getBoundingClientRect();
                    const row = event.currentTarget.parentElement!;
                    const height = rect.height / 2;
                    pull.current = { top: rect.top + height / 2, height, initial: reverse };
                    event.currentTarget.setPointerCapture(event.pointerId);
                    row.setAttribute("data-grabbed", "");
                    row.classList.add("u-no-transition");
                  }}
                  onPointerMove={(event) => {
                    const start = pull.current;
                    if (!start || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
                    // Only the handle owns a drag. Follow the pointer without animating
                    // under it and let the other block slide into the empty slot.
                    const slot = Math.max(0, Math.min(start.height, event.clientY - start.top));
                    const offset = id === "sample" ? slot - start.height : slot;
                    event.currentTarget.parentElement!.style.setProperty("--pull", offset + "px");
                    setReverse(slot < start.height / 2 === (id === "sample"));
                  }}
                  onPointerCancel={() => {
                    if (pull.current) setReverse(pull.current.initial);
                  }}
                  onLostPointerCapture={(event) => {
                    pull.current = null;
                    const row = event.currentTarget.parentElement!;
                    row.removeAttribute("data-grabbed");
                    row.classList.remove("u-no-transition");
                    row.style.removeProperty("--pull");
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                    event.preventDefault();
                    setReverse((event.key === "ArrowUp") === (id === "sample"));
                  }}
                >
                  <GripVertical />
                </button>
                {id === "note" ? (
                  <span>{zh ? "今天学到的一个想法" : "One idea from today"}</span>
                ) : (
                  <div
                    className="guide-example"
                    data-kind={kind}
                    data-checked={(checked && kind === "todo") || undefined}
                  >
                    {kind === "todo" && (
                      <input
                        aria-label={zh ? "完成待办" : "Complete task"}
                        type="checkbox"
                        checked={checked}
                        onChange={(event) => setChecked(event.target.checked)}
                      />
                    )}
                    <input
                      ref={input}
                      type="text"
                      value={text}
                      aria-label={prompt}
                      placeholder={prompt}
                      maxLength={80}
                      autoComplete="off"
                      role="combobox"
                      aria-autocomplete="list"
                      aria-expanded={open}
                      aria-controls={open ? menu : undefined}
                      aria-activedescendant={open ? menu + selected : undefined}
                      onBlur={() => setOpen(false)}
                      onKeyDown={onKey}
                      onChange={(event) => {
                        const value = event.target.value;
                        setText(value);
                        setOpen(value === "/");
                        if (!value || value === "/") {
                          setKind(null);
                          setSelected(0);
                          setChecked(false);
                        }
                      }}
                    />
                    {!kind && !open && (
                      <button
                        type="button"
                        className="guide-slash"
                        aria-label={zh ? "打开区块菜单" : "Open block menu"}
                        onClick={() => {
                          setOpen(true);
                          setText("/");
                          input.current?.focus();
                        }}
                      >
                        /
                      </button>
                    )}
                    {open && (
                      <div id={menu} role="listbox" className="guide-menu" aria-label={zh ? "区块" : "Blocks"}>
                        {commands.map(([key, Icon, chinese, english], i) => (
                          <div
                            key={key}
                            role="option"
                            id={menu + i}
                            aria-selected={selected === i}
                            onPointerMove={() => setSelected(i)}
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => insert(key)}
                          >
                            <Icon />
                            {zh ? chinese : english}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
          {!open && (
            <small className="guide-hint" role="status">
              {kind === "todo"
                ? checked
                  ? zh
                    ? "完成了！试试左侧手柄。"
                    : "Done! Try the handle on the left."
                  : zh
                    ? "勾选方框，完成这项待办。"
                    : "Tick the box to finish this task."
                : kind
                  ? zh
                    ? "试试拖动左侧的六点手柄。"
                    : "Drag the six dots to move your new block."
                  : zh
                    ? "也可以点击 / 打开菜单。"
                    : "Or click / to open the menu."}
            </small>
          )}
        </div>
      </div>
    </div>
  );
}

export function CommentPractice({ zh }: Language) {
  const [phase, setPhase] = useState<"idle" | "thinking" | "replying" | "done">("idle");
  const pending = phase === "thinking" || phase === "replying";
  useEffect(() => {
    if (!pending) return;
    const timer = window.setTimeout(
      () => setPhase(phase === "thinking" ? "replying" : "done"),
      phase === "thinking" ? 480 : 380,
    );
    return () => window.clearTimeout(timer);
  }, [pending, phase]);
  const edited = phase === "replying" || phase === "done";
  return (
    <div className="guide-practice">
      <div className="guide-paper">
        <div className="guide-paper-top">
          <MessageCircle />
          <span>{zh ? "批注演示" : "Comment demo"}</span>
        </div>
        <div className="guide-paper-body">
          <h3>{zh ? "小组报告" : "Group report"}</h3>
          <div className="guide-passage" aria-live="polite" data-phase={phase}>
            {edited ? (
              <span key="after" className="guide-changed">
                <span>{zh ? "周五 15:00 · 图书馆" : "Friday, 3 PM · Library"}</span>
                <br />
                <span>{zh ? "完成报告引言。" : "Finish the introduction."}</span>
              </span>
            ) : (
              <mark key="before">
                {zh
                  ? "我们周五下午三点在图书馆碰面，一起把报告的开头写完。"
                  : "Let’s meet at the library at three on Friday to finish writing the introduction."}
              </mark>
            )}
          </div>
          <div className="guide-comment">
            <p>
              <b>@jarvis</b> {zh ? "把时间、地点和任务写简洁些。" : "Pull out the time, place and task."}
            </p>
            <div>
              <JarvisMark motion={phase} small />
              <span aria-live="polite">
                {pending ? (zh ? "正在改写…" : "Editing…") : edited ? (zh ? "已改写" : "Edited") : "Jarvis"}
              </span>
              <button
                type="button"
                className="guide-secondary"
                aria-disabled={pending}
                onClick={() => {
                  if (pending) return;
                  setPhase(
                    edited
                      ? "idle"
                      : window.matchMedia("(prefers-reduced-motion: reduce)").matches
                        ? "done"
                        : "thinking",
                  );
                }}
              >
                {edited ? (
                  <>
                    <Undo2 />
                    {zh ? "撤销" : "Undo"}
                  </>
                ) : (
                  <>
                    {zh ? "试试改写" : "Try rewrite"}
                    <ArrowUp />
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
      <small>{zh ? "本地演示，不调用模型，不消耗额度。" : "Local demo. No model calls or credit usage."}</small>
    </div>
  );
}

export function DestinationPreview({
  destination,
  workspace,
  zh,
}: Language & {
  destination: Destination;
  workspace: string;
}) {
  const appleKeys = useIsMac();
  return (
    <div className="guide-practice" key={destination} aria-hidden={destination !== "onedrive"}>
      {destination === "tour" ? (
        <div className="guide-mini">
          <div className="guide-mini-nav">
            <span>
              <PanelLeft />
              <Plus />
            </span>
            <strong>
              <Search />
              {zh ? "搜索或提问" : "Search or ask"}
              <kbd>{shortcutText("⌘ K", appleKeys)}</kbd>
            </strong>
            <span>
              <LayoutTemplate />
              {zh ? "主页" : "Home"}
              <MessageCircle />
              <CalendarDays />
            </span>
            <small>{zh ? "收藏" : "Favorites"}</small>
            <span>
              <Star />
              {zh ? "学习计划" : "Study plan"}
            </span>
            <small>{zh ? "页面" : "Pages"}</small>
            <span>
              <FileText />
              {zh ? "课堂笔记" : "Lecture notes"}
            </span>
            <span>
              <BookOpen />
              {zh ? "阅读清单" : "Reading list"}
            </span>
            <span>
              <Mic />
              {zh ? "会议记录" : "Meeting notes"}
            </span>
            <span>
              <bdi>{workspace}</bdi>
              <ChevronDown />
            </span>
          </div>
          <div className="guide-mini-content">
            <span>
              <Star />
            </span>
            <i />
            <i />
            <i />
            <i />
            <JarvisMark small />
          </div>
        </div>
      ) : (
        <div className="guide-paper">
          <div className="guide-paper-top">
            <PanelLeft />
            <span>{workspace}</span>
            <ChevronDown />
          </div>
          <div className="guide-paper-body guide-preview">
            {destination === "page" ? (
              <>
                <FileText />
                <h3>{zh ? "无标题" : "Untitled"}</h3>
                <p>{zh ? "输入 / 插入区块" : "Type / for blocks"}</p>
              </>
            ) : destination === "onedrive" ? (
              <section className="guide-drive" aria-live="polite">
                <Cloud aria-hidden />
                <h3>{zh ? "OneDrive 同步" : "OneDrive sync"}</h3>
                <dl>
                  <dt><Monitor aria-hidden />{zh ? "第一台设备" : "On your first device"}</dt>
                  <dd>{zh
                    ? "选好 OneDrive 目录，点「开始同步」。把恢复码单独存好，再启用加密同步。"
                    : "Choose your OneDrive folder and select Set up sync. Save the recovery code separately before enabling sync."}</dd>
                  <dt><KeyRound aria-hidden />{zh ? "另一台设备" : "On another device"}</dt>
                  <dd>{zh
                    ? "用同一账号和连接方式，点「连接已有工作区」。输入恢复码，核对页面数后合并。"
                    : "Use the same account and connection. Choose Join existing workspace, enter your code and check the page count before merging."}</dd>
                  <dt><CloudCheck aria-hidden />{zh ? "切换设备前" : "Before switching"}</dt>
                  <dd>{zh
                    ? "点页面右上角的云朵查看状态。使用同步目录时，请再确认 OneDrive 客户端已上传完成。"
                    : "Check the cloud icon on the page. For folder sync, confirm the upload in OneDrive on your computer."}</dd>
                </dl>
              </section>
            ) : destination === "import" ? (
              <>
                <FileUp />
                <h3>{zh ? "导入" : "Import"}</h3>
                <span>
                  <FileText />
                  Markdown
                </span>
                <span>
                  <MessageCircle />
                  ChatGPT
                </span>
                <span>
                  <LayoutTemplate />
                  Notion
                </span>
              </>
            ) : (
              <>
                <Mic />
                <h3>{zh ? "会议记录" : "Meeting notes"}</h3>
                <span>
                  <Clock />
                  00:00
                </span>
                <div className="guide-wave">
                  {[2, 4, 6, 3, 4, 9, 14, 7, 3, 6, 10, 5, 4, 3, 5, 6, 12, 16, 10, 15, 7, 3, 4, 9, 5, 3, 6, 2].map(
                    (height, i) => (
                      <i key={i} style={{ height: height * 2 }} />
                    ),
                  )}
                </div>
                <p>{zh ? "转写 · 摘要 · 待办事项" : "Transcript · Summary · Tasks"}</p>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
