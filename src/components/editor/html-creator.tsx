"use client";

import { isCompositionKey, keepOpenDuringComposition } from "./use-composed-input";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent,
  type ReactNode,
} from "react";
import type { Editor } from "@tiptap/core";
import {
  ArrowUp,
  ChartNoAxesCombined,
  CircleHelp,
  CodeXml,
  File,
  GalleryHorizontalEnd,
  Layers2,
  LayoutGrid,
  PenLine,
  RectangleHorizontal,
  Smartphone,
} from "lucide-react";
import { toast } from "sonner";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { customExample } from "@/lib/custom-database-view";
import { VISUAL, makeVisual, type VisualSpec } from "@/lib/visuals/spec";
import {
  htmlCreationPrompt,
  htmlPresets,
  htmlUpload,
  type HtmlPreset,
} from "@/lib/visuals/html-creation";
import { chartExample, visualExample } from "@/lib/visuals/examples";
import { useEditorSkills } from "./skill-commands";

// The request belongs to this editor instance. Undo, duplicate, paste and page
// reloads must restore the placeholder without reopening an upload menu.
const inserted = new WeakMap<Editor, string>();
export function openInsertedHTML(editor: Editor, id: string) {
  inserted.set(editor, id);
}

const illustrations = [
  GalleryHorizontalEnd,
  LayoutGrid,
  File,
  CircleHelp,
  Smartphone,
  Layers2,
];
export function HtmlCreator({
  editor,
  locale,
  id,
  getPos,
  paste,
  surface,
  apply,
}: {
  editor: Editor;
  locale: string;
  id: string | null;
  getPos: () => number | undefined;
  surface?:"block"|"page";
  paste: () => void;
  apply: (spec: VisualSpec) => void;
}) {
  const zh = locale.startsWith("zh");
  const t = (en: string, cn: string) => (zh ? cn : en);
  const [open, setOpen] = useState(false);
  const [examples, showExamples] = useState(false);
  const [hover, setHover] = useState(false);
  const [working, setWorking] = useState(false);
  const [idea, describe] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  const { commands, apply: request } = useEditorSkills(editor, locale);
  const canGenerate = !!commands.length;
  useLayoutEffect(() => {
    if (!id || inserted.get(editor) !== id) return;
    inserted.delete(editor);
    setOpen(true);
  }, [editor, id]);
  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );
  function toggle(value: boolean) {
    if (value) {
      showExamples(false);
      setHover(false);
    }
    setOpen(value);
  }
  function currentPosition() {
    if (editor.isDestroyed || !editor.isEditable) return;
    const pos = getPos();
    if (pos === undefined) return;
    const node = editor.state.doc.nodeAt(pos);
    if (
      node?.type.name !== VISUAL ||
      node.attrs.id !== id ||
      node.attrs.kind !== "html" ||
      node.attrs.source.trim()
    )
      return;
    return pos;
  }
  async function read(files: FileList | null) {
    if (!files?.length) return;
    if (files.length !== 1) {
      toast.error(
        t("Choose a single HTML file.", "请一次选择一个 HTML 文件。"),
      );
      return;
    }
    const ticket = ++generation.current;
    setWorking(true);
    try {
      const value = await htmlUpload(files[0], zh);
      if (ticket !== generation.current || currentPosition() === undefined)
        return;
      toggle(false);
      apply(value);
    } catch (err) {
      if (ticket === generation.current)
        toast.error(
          err instanceof Error
            ? err.message
            : t("Couldn't read this file.", "无法读取这个文件。"),
        );
    } finally {
      if (ticket === generation.current) setWorking(false);
    }
  }
  function over(event: DragEvent) {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "copy";
    setHover(true);
  }
  function drop(event: DragEvent) {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.stopPropagation();
    setHover(false);
    void read(event.dataTransfer.files);
  }
  function create(preset?: HtmlPreset) {
    if (working || (!preset && !idea.trim()) || !canGenerate) return;
    const pos = currentPosition();
    if (pos === undefined) return;
    const label = preset?.[zh ? 1 : 0] ?? t("HTML", "HTML");
    toggle(false);
    request(
      {
        id: "html-" + (preset?.[0].toLowerCase() ?? "custom"),
        label,
        hint: label,
        aliases: "",
        icon: CodeXml,
        prompt: htmlCreationPrompt(zh, idea, preset) + (surface==="page" ?
          t("\nThis is a full-page desktop tool. Fill the available space and keep controls usable when resized.",
            "\n这是全屏桌面工具。请铺满可用空间，调整窗口尺寸后仍可操作。"):""),
      },
      { block: pos },
    );
  }
  const prevent = (event: Event) => event.preventDefault();
  const dropHandlers = {
    onDragOver: over,
    onDragLeave: () => setHover(false),
    onDrop: drop,
  };
  const title = surface==="page"?t("Set up custom page","设置自定义页面"):surface==="block"?
    t("Set up custom block","设置自定义区块"):t("Create or upload HTML", "创建或上传 HTML");
  return (
    <Popover open={open} onOpenChange={toggle}>
      <PopoverTrigger asChild>
        <button
          className="html-placeholder focus-ring"
          type="button"
          draggable={false}
          data-hover={(hover && !open) || undefined}
          {...dropHandlers}
        >
          {surface?<LayoutGrid aria-hidden/>:<CodeXml aria-hidden />}
          {title}
        </button>
      </PopoverTrigger>
      <input
        ref={file}
        hidden
        accept=".html,.htm,text/html"
        type="file"
        onChange={(event) => {
          void read(event.target.files);
          event.target.value = "";
        }}
      />
      <PopoverContent
        onEscapeKeyDown={keepOpenDuringComposition}
        align="center"
        sideOffset={surface==="page"?-180:0}
        collisionPadding={12}
        aria-label={title}
        className="html-create"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          if (event.target instanceof HTMLElement)
            event.target.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={prevent}
        onKeyDown={(event) => {
          if (event.key !== "Escape") event.stopPropagation();
        }}
        onDragStart={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="html-tabs">
          <button
            type="button"
            aria-pressed={!examples}
            onClick={() => showExamples(false)}
          >
            {t("Add", "添加")}
          </button>
          <button
            type="button"
            aria-pressed={examples}
            onClick={() => showExamples(true)}
          >
            {t("Examples", "示例")}
          </button>
          <button
            type="button"
            onClick={() => {
              toggle(false);
              paste();
            }}
          >
            <CodeXml />
            {t("Paste HTML", "粘贴 HTML")}
          </button>
        </div>
        <div className="html-create-body">
          {examples ? (
            <ExampleList
              custom={!!surface}
              zh={zh}
              apply={(value) => {
                toggle(false);
                apply(value);
              }}
            />
          ) : (
            <>
              <button
                type="button"
                className="html-upload"
                data-hover={hover || undefined}
                disabled={working}
                aria-busy={working}
                onClick={() => file.current?.click()}
                {...dropHandlers}
              >
                <span>
                  <CodeXml />
                  {working
                    ? t("Opening…", "正在打开…")
                    : t("Upload HTML file", "上传 HTML 文件")}
                </span>
                {t("Or drag and drop here", "或拖放到此处")}
              </button>
              {canGenerate && (
                <>
                  <div className="html-preset-label">
                    {t("Create with AI", "使用 AI 创建")}
                  </div>
                  <div className="html-presets">
                    {htmlPresets.map((preset, index) => {
                      const Icon = illustrations[index];
                      const label = preset[zh ? 1 : 0];
                      return (
                        <Tile
                          key={preset[0]}
                          disabled={working}
                          onClick={() => create(preset)}
                          title={
                            zh
                              ? "让 Codex 生成" + label
                              : "Generate " +
                                label.toLowerCase() +
                                " with Codex"
                          }
                          icon={<Icon />}
                        >
                          {label}
                        </Tile>
                      );
                    })}
                  </div>
                  <form
                    className="html-idea"
                    onSubmit={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      create();
                    }}
                  >
                    <PenLine aria-hidden />
                    <input
                      maxLength={3000}
                      value={idea}
                      onChange={(event) => describe(event.target.value)}
                      onKeyDown={(event) => {
                        if (
                          event.key === "Enter" &&
                          isCompositionKey(event.nativeEvent)
                        )
                          event.preventDefault();
                      }}
                      placeholder={t(
                        "Or describe your idea…",
                        "或描述你的想法…",
                      )}
                      aria-label={t("Describe your idea", "描述你的想法")}
                    />
                    {idea.trim() ? (
                      <button
                        aria-label={t("Generate with Codex", "使用 Codex 生成")}
                        disabled={working}
                        type="submit"
                      >
                        <ArrowUp />
                      </button>
                    ) : (
                      <span>Beta</span>
                    )}
                  </form>
                </>
              )}
            </>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
function Tile({
  children,
  icon,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { icon: ReactNode }) {
  return (
    <button type="button" {...props}>
      <span aria-hidden>{icon}</span>
      {children}
    </button>
  );
}
function ExampleList({
  zh,
  apply,
  custom,
}: {
  zh: boolean;
  custom:boolean;
  apply: (value: VisualSpec) => void;
}) {
  const labels = zh
    ? ["函数", "图表", "波形动画", "轨道", "流程图", "数据库图表"]
    : ["Function", "Chart", "Wave", "Orbit", "Flow", "Database chart"];
  return (
    <div className="html-presets">
      {custom && <Tile icon={<LayoutGrid/>} onClick={()=>apply(makeVisual("html",customExample(zh),zh?"数据浏览器":"Record browser"))}>{zh?"实时数据":"Live data"}</Tile>}
      {(["openui", "chart", "html", "svg", "mermaid", "database"] as const).map(
        (kind, i) => (
          <Tile
            key={kind}
            icon={
              kind === "database" || kind === "chart" ? (
                <ChartNoAxesCombined />
              ) : (
                <RectangleHorizontal />
              )
            }
            onClick={() =>
              apply(
                kind === "chart"
                  ? chartExample(zh)
                  : kind === "database"
                    ? makeVisual("database")
                    : visualExample(kind, zh),
              )
            }
          >
            {labels[i]}
          </Tile>
        ),
      )}
    </div>
  );
}
