import { shortcutText, useIsMac } from "@/lib/use-is-mac";
import { useLayoutEffect, useRef, useState } from "react";
import { Description, Title } from "@radix-ui/react-dialog";
import { ChevronLeft, X } from "lucide-react";

const stops = [
  [
    "[data-testid=sidebar-show], .workspace-compact-toggle, .workspace-mobile button[aria-expanded]",
    "展开侧边栏",
    "Open the sidebar",
    "侧边栏收起时，在这里重新展开，就能找到新建、搜索、设置和帮助。",
    "Show the sidebar to find New, Search, Settings and Help.",
  ],
  [
    "#sidebar-new",
    "在这里新建",
    "Create something",
    "点这里新建页面或发起对话。整理资料时，把相关的页面拖到同一个父页面下。",
    "Create a page or start a chat. Drag related pages under the same parent to keep them together.",
  ],
  [
    ".sidebar-search",
    "搜索整个工作区",
    "Search your workspace",
    "按 ⌘ K，输入标题或笔记里的关键词，就能快速回到想找的页面。",
    "Press ⌘ K and type a title or a phrase from a note to jump back to that page.",
  ],
  [
    ".sidebar-tabs",
    "切换侧边栏",
    "Switch sidebar tabs",
    "在页面、对话和会议之间切换。你也可以在侧边栏设置中调整标签和排列顺序。",
    "Move between pages, chats and meetings. Customize the tabs and their order in Sidebar settings.",
  ],
  [
    "[data-testid=chat-fab], .assistant-bar",
    "和 Jarvis 对话",
    "Chat with Jarvis",
    "按 ⌘ J 打开或收起对话。连接 Codex 后，可以让 Jarvis 结合当前页面和其他笔记整理内容。",
    "Press ⌘ J to toggle chat. Once connected to Codex, Jarvis can work across this page and your other notes.",
  ],
  [
    "#sidebar-switcher",
    "工作区和设置",
    "Workspace and settings",
    "点工作区名称打开设置。在这里调整外观、按任务分配 AI 模型，或导入已有文档。",
    "Click the workspace name to open Settings. Change your appearance, assign AI models by task or import files.",
  ],
  [
    "#sidebar-help",
    "随时回来看看",
    "Come back anytime",
    "在这里重新打开新手引导、查看快捷键或查找使用说明。现在可以开始写第一篇笔记了。",
    "Replay setup, look up shortcuts or read the guides here. You’re ready to write.",
  ],
] as const;

type Stop = (typeof stops)[number];

function target([selector]: Stop) {
  for (const el of document.querySelectorAll<HTMLElement>(selector)) {
    if (el.closest("[inert]") || getComputedStyle(el).visibility === "hidden") continue;
    const r = el.getBoundingClientRect();
    if (
      r.width &&
      r.height &&
      r.left >= 0 &&
      r.top >= 0 &&
      r.right <= window.innerWidth + 1 &&
      r.bottom <= window.innerHeight + 1
    )
      return el;
  }
}

type Box = Pick<DOMRect, "top" | "left" | "width" | "height">;

// Identical segment counts let WebKit interpolate the cutout and its border
// without resizing or reflowing a full-screen box on every animation frame.
function roundRect({ left, top, width, height }: Box, outset = 0) {
  const x = left - outset,
    y = top - outset;
  const right = left + width + outset,
    bottom = top + height + outset;
  const r = Math.min(9 + outset, width / 2, height / 2);
  return [
    "M",
    x + r,
    y,
    "H",
    right - r,
    "Q",
    right,
    y,
    right,
    y + r,
    "V",
    bottom - r,
    "Q",
    right,
    bottom,
    right - r,
    bottom,
    "H",
    x + r,
    "Q",
    x,
    bottom,
    x,
    bottom - r,
    "V",
    y + r,
    "Q",
    x,
    y,
    x + r,
    y,
    "Z",
  ].join(" ");
}

function Spotlight({ anchor }: { anchor?: Box }) {
  const inner = anchor ? roundRect(anchor) : "";
  const path = (boundary: string) => 'path(evenodd, "' + boundary + " " + inner + '")';
  return (
    <>
      <div
        aria-hidden
        className="guide-spot"
        style={
          anchor
            ? {
                clipPath: path("M0 0 H" + window.innerWidth + " V" + window.innerHeight + " H0 Z"),
              }
            : undefined
        }
      />
      {anchor && <div aria-hidden className="guide-ring" style={{ clipPath: path(roundRect(anchor, 2)) }} />}
    </>
  );
}

function placeBubble(anchor: Box | undefined, w: number, h: number) {
  const vw = window.innerWidth,
    vh = window.innerHeight;
  let x = (vw - w) / 2,
    y = (vh - h) / 2;
  if (anchor) {
    const { left, top, width, height } = anchor;
    const right = left + width,
      bottom = top + height;
    if (right + w + 36 < vw || left > w + 36) {
      x = right + w + 36 < vw ? right + 20 : left - w - 20;
      y = top + (height - h) / 2;
    } else {
      x = left + (width - w) / 2;
      y = bottom + h + 36 < vh ? bottom + 20 : top - h - 20;
    }
  }
  return {
    left: Math.round(Math.max(16, Math.min(vw - 16 - w, x))),
    top: Math.round(Math.max(16, Math.min(vh - 16 - h, y))),
  };
}

export function WorkspaceTour({
  zh,
  busy,
  onBack,
  onExit,
  error,
}: {
  zh: boolean;
  busy: boolean;
  onBack: () => void;
  onExit: () => void;
  error?: string;
}) {
  const appleKeys = useIsMac();
  const [index, setIndex] = useState(0);
  const [visible, setVisible] = useState<Stop[]>([]);
  const [anchor, setAnchor] = useState<Box>();
  const [position, setPosition] = useState<{ top: number; left: number }>();
  const active = Math.min(index, Math.max(visible.length - 1, 0));
  const stop = visible[active];
  const last = active + 1 >= visible.length;
  const card = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useLayoutEffect(() => {
    const measure = () => {
      const next = stops.filter((stop) => target(stop));
      setVisible((prev) => (prev.length === next.length && prev.every((v, i) => v === next[i]) ? prev : next));
    };
    const sidebar = document.querySelector(".workspace-sidebar");
    const observer = new MutationObserver(measure);
    if (sidebar) observer.observe(sidebar, { attributes: true, attributeFilter: ["inert", "data-collapsed"] });
    measure();
    window.addEventListener("resize", measure);
    sidebar?.addEventListener("transitionend", measure);
    return () => {
      observer.disconnect();
      sidebar?.removeEventListener("transitionend", measure);
      window.removeEventListener("resize", measure);
    };
  }, []);

  useLayoutEffect(() => {
    const node = card.current;
    if (!node) return;
    heading.current?.focus({ preventScroll: true });
    const element = stop && target(stop);
    const measure = () => {
      const box = element?.getBoundingClientRect();
      const rect = box && { left: box.left - 4, top: box.top - 4, width: box.width + 8, height: box.height + 8 };
      setAnchor(rect);
      setPosition(placeBubble(rect, node.offsetWidth, node.offsetHeight));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    if (element) observer.observe(element);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [stop]);

  return (
    <>
      <Spotlight anchor={anchor} />
      <div
        className="guide-callout"
        ref={card}
        data-anchor={stop?.[0]}
        style={position && { transform: "translate3d(" + position.left + "px," + position.top + "px,0)" }}
      >
        <button
          type="button"
          className="guide-end"
          onClick={onExit}
          disabled={busy}
          aria-label={zh ? "结束导览" : "End tour"}
        >
          <X />
        </button>
        <Title ref={heading} tabIndex={-1}>
          {stop ? stop[zh ? 1 : 2] : zh ? "准备好啦" : "All set"}
        </Title>
        <Description>
          {stop
            ? shortcutText(stop[zh ? 3 : 4], appleKeys)
            : zh
              ? "展开侧边栏，点击左下角的「？」可再次打开引导。"
              : "Open the sidebar and use the question mark to replay this guide."}
        </Description>
        {error && (
          <p role="alert" className="guide-error">
            {error}
          </p>
        )}
        <div className="guide-footer">
          <span role="status">{visible.length ? active + 1 + " / " + visible.length : ""}</span>
          <button
            type="button"
            className="guide-back"
            disabled={busy}
            onClick={() => (active ? setIndex(active - 1) : onBack())}
          >
            <ChevronLeft />
            {zh ? "上一步" : "Back"}
          </button>
          <button
            type="button"
            className="guide-primary"
            disabled={busy}
            onClick={() => (last ? onExit() : setIndex(active + 1))}
          >
            {last ? (zh ? "完成" : "Done") : zh ? "下一步" : "Next"}
          </button>
        </div>
      </div>
    </>
  );
}
