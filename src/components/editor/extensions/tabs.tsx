"use client";

import { Node, mergeAttributes } from "@tiptap/core";
import { defaultBlockIdFactory } from "./block-ids";
import { isCompositionKey } from "../use-composed-input";
import { NodeSelection } from "@tiptap/pm/state";
import {
  NodeViewWrapper,
  NodeViewContent,
  ReactNodeViewRenderer,
  useEditorState,
  type NodeViewProps,
} from "@tiptap/react";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
} from "react";
import { Link2, Plus, Smile, SquarePen, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
  ContextMenuItem,
} from "@/components/ui/context-menu";
import {
  PageDecorationPopover,
  usePageDecorations,
} from "@/components/page-decoration-popover";
import { PageGlyph } from "@/components/page-glyph";
import { buildBlockDeepLink } from "@/lib/deep-links";
import {
  linkedTab,
  nextTabLabel,
  tabArrow,
  tabInfo,
  tabName,
} from "@/lib/article-tabs";
import { liveEditors } from "@/lib/live-pages";
import {
  tabsKey,
  editPanels,
  choosePanel,
  tabVisibility,
  makePanel,
  type PanelEdit,
} from "../tab-edit";

type Options = {
  pageId: string;
  workspaceId: string;
  workspaceSlug: string;
  locale: string;
};
type Gesture = {
  index: number;
  x: number;
  pointer: number;
  moved: boolean;
  target: number;
};

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    tabSet: { insertTabs: () => ReturnType };
  }
}

function TabView({
  node,
  editor,
  getPos,
  options,
}: NodeViewProps & { options: Options }) {
  const { locale, pageId, workspaceId, workspaceSlug } = options;
  const zh = locale.startsWith("zh");
  const items = node.content.content.map((panel, i) =>
    tabInfo(panel.attrs, i, locale),
  );
  const active = useEditorState({
    editor,
    selector: ({ editor }) => {
      const pos = getPos();
      return typeof pos === "number"
        ? (tabsKey.getState(editor.state)?.active.get(pos) ?? 0)
        : 0;
    },
  });
  const current = Math.min(active, items.length - 1);
  const [rename, setRename] = useState<number | null>(null);
  const [picking, setPicking] = useState<number | null>(null);
  const controls = usePageDecorations(editor.isEditable);
  const pendingIcon = useRef<number | null>(null);
  const strip = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const finished = useRef(false);
  const gesture = useRef<Gesture | null>(null);
  const [drag, setDrag] = useState<{ source: number; target: number }>();
  const ignoreClick = useRef(false);
  const label = useId();
  const scope = node.attrs.id as string | undefined;
  const storage = scope ? "latent:article-tab:" + pageId + "/" + scope : "";
  const button = (index: number) =>
    strip.current?.querySelector<HTMLButtonElement>(
      '[data-tab-index="' + index + '"]',
    );

  function remember(key?: string) {
    if (key && storage) {
      try {
        sessionStorage.setItem(storage, key);
      } catch {}
    }
  }
  function activate(index: number, keyboard = false) {
    const pos = getPos();
    if (typeof pos !== "number" || !items[index] || editor.isDestroyed) return;
    const tr = editor.state.tr;
    // Clicking the header should never select (or replace on typing) the
    // first equation, canvas or database in a panel.
    const within = tr.selection.from > pos && tr.selection.to < pos + node.nodeSize;
    if (within) tr.setSelection(NodeSelection.create(tr.doc, pos));
    if (!choosePanel(tr, pos, index)) return;
    remember(items[index].key);
    editor.view.dispatch(tr);
    if (keyboard) button(index)?.focus({ preventScroll: true });
  }
  function change(action: PanelEdit) {
    const pos = getPos();
    if (typeof pos !== "number" || !editor.isEditable || editor.isDestroyed)
      return;
    const tr = editor.state.tr;
    const index = editPanels(tr, pos, current, action);
    if (index === null) return;
    const updated = tr.doc.nodeAt(pos);
    if (updated?.maybeChild(index))
      remember(tabInfo(updated.child(index).attrs, index).key);
    editor.view.dispatch(tr);
    return index;
  }
  useEffect(() => {
    function locate(initial = false) {
      const pos = getPos();
      if (typeof pos !== "number" || editor.isDestroyed) return;
      const set = editor.state.doc.nodeAt(pos);
      if (set?.type.name !== "tabSet") return;
      const options = set.content.content.map((child, i) =>
        tabInfo(child.attrs, i),
      );
      let target = linkedTab(location.href, scope ?? "", options);
      if (target < 0 && storage && initial) {
        try {
          const key = sessionStorage.getItem(storage);
          target = options.findIndex((option) => option.key === key);
        } catch {}
      }
      if (
        target < 0 ||
        tabsKey.getState(editor.state)?.active.get(pos) === target
      )
        return;
      const tr = editor.state.tr;
      if (choosePanel(tr, pos, target)) editor.view.dispatch(tr);
    }
    const frame = requestAnimationFrame(() => locate(true));
    const follow = () => locate();
    window.addEventListener("popstate", follow);
    window.addEventListener("hashchange", follow);
    return () => {
      window.removeEventListener("popstate", follow);
      window.removeEventListener("hashchange", follow);
      cancelAnimationFrame(frame);
    };
  }, [editor, getPos, scope, storage]);
  useLayoutEffect(() => {
    const area = strip.current;
    const chosen = button(current);
    if (area && chosen) {
      const offset = chosen.offsetLeft - area.scrollLeft;
      if (offset < 0) area.scrollLeft += offset;
      else if (offset + chosen.offsetWidth > area.clientWidth)
        area.scrollLeft += offset + chosen.offsetWidth - area.clientWidth;
    }
    if (rename === null) return;
    finished.current = false;
    input.current?.focus({ preventScroll: true });
    input.current?.select();
  }, [rename, current]);
  function finish(save: boolean) {
    if (rename === null || finished.current) return;
    finished.current = true;
    const value = input.current?.value.trim();
    if (save && value) change({ type: "update", index: rename, label: value });
    setRename(null);
  }
  function beginMove(e: PointerEvent<HTMLButtonElement>, index: number) {
    if (e.button !== 0 || !editor.isEditable || e.ctrlKey) return;
    ignoreClick.current = false;
    gesture.current = {
      index,
      target: index,
      moved: false,
      pointer: e.pointerId,
      x: e.clientX,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function move(e: PointerEvent<HTMLButtonElement>) {
    const capture = gesture.current;
    if (!capture || capture.pointer !== e.pointerId) return;
    if (!capture.moved && Math.abs(e.clientX - capture.x) < 5) return;
    capture.moved = true;
    let closest = Infinity;
    items.forEach((_, i) => {
      const box = button(i)?.getBoundingClientRect();
      if (!box) return;
      const distance = Math.abs(box.left + box.width / 2 - e.clientX);
      if (distance < closest) {
        closest = distance;
        capture.target = i;
      }
    });
    setDrag((old) =>
      old && old.target === capture.target
        ? old
        : { source: capture.index, target: capture.target },
    );
    const rect = strip.current?.getBoundingClientRect();
    if (rect && strip.current) {
      if (e.clientX < rect.left + 18) strip.current.scrollLeft -= 12;
      if (e.clientX > rect.right - 18) strip.current.scrollLeft += 12;
    }
  }
  function endMove(save: boolean) {
    const capture = gesture.current;
    if (!capture) return;
    gesture.current = null;
    setDrag(undefined);
    if (!capture.moved) return;
    ignoreClick.current = true;
    if (save)
      change({ type: "move", index: capture.index, target: capture.target });
  }
  async function copy(index: number) {
    try {
      let block = scope;
      const pos = getPos();
      if (!block && typeof pos === "number")
        block = editor.state.doc.resolve(pos).node(1)?.attrs.id;
      if (!block || !pageId) throw Error();
      const url = new URL(
        buildBlockDeepLink(pageId, block, {
          origin: location.origin,
          workspaceSlug,
        }),
      );
      url.searchParams.set("tab", items[index].key);
      await navigator.clipboard.writeText(url.href);
      if ((await liveEditors.get(pageId)?.flush()) === false) throw Error();
      toast.success(zh ? "已复制链接" : "Link copied");
    } catch {
      toast.error(zh ? "复制标签链接失败" : "Could not copy the tab link.");
    }
  }
  const add = zh ? "添加标签" : "Add tab";
  return (
    <NodeViewWrapper
      className="article-tabs"
      data-tab-set=""
      data-block-id={scope}
    >
      <div
        className="article-tab-strip scrollbar-thin"
        contentEditable={false}
        ref={strip}
        role="tablist"
        aria-label={zh ? "标签页" : "Tabs"}
        data-tab-switcher=""
        onDragStart={(event) => event.preventDefault()}
        onMouseDown={(event) => event.stopPropagation()}
      >
        {items.map((item, i) =>
          rename === i ? (
            <input
              key={"edit-" + item.key}
              ref={input}
              className="article-tab-name"
              maxLength={160}
              aria-label={zh ? "标签名称" : "Tab name"}
              defaultValue={item.title}
              onBlur={() => finish(true)}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (isCompositionKey(event.nativeEvent)) return;
                if (event.key === "Enter" || event.key === "Escape") {
                  event.preventDefault();
                  finish(event.key === "Enter");
                }
              }}
            />
          ) : (
            <ContextMenu key={item.key} modal={false}>
              <ContextMenuTrigger asChild disabled={!editor.isEditable}>
                <button
                  type="button"
                  role="tab"
                  data-tab-index={i}
                  id={label + "-" + i}
                  aria-selected={current === i}
                  tabIndex={current === i ? 0 : -1}
                  className="focus-ring"
                  title={item.title}
                  data-dragging={drag?.source === i || undefined}
                  data-insert={
                    drag?.target === i && drag.source !== i
                      ? drag.source > i
                        ? "left"
                        : "right"
                      : undefined
                  }
                  onPointerDown={(e) => beginMove(e, i)}
                  onPointerMove={move}
                  onPointerUp={() => endMove(true)}
                  onPointerCancel={() => endMove(false)}
                  onLostPointerCapture={() => endMove(false)}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!ignoreClick.current) activate(i);
                    ignoreClick.current = false;
                  }}
                  onDoubleClick={() => {
                    if (editor.isEditable) setRename(i);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "F2" && editor.isEditable) {
                      e.preventDefault();
                      setRename(i);
                      return;
                    }
                    const next = tabArrow(
                      e.key,
                      i,
                      items.length,
                      getComputedStyle(e.currentTarget).direction === "rtl",
                    );
                    if (next === null) return;
                    e.preventDefault();
                    e.stopPropagation();
                    if (e.altKey && e.shiftKey && editor.isEditable) {
                      change({ type: "move", index: i, target: next });
                      requestAnimationFrame(() =>
                        button(next)?.focus({ preventScroll: true }),
                      );
                    } else activate(next, true);
                  }}
                >
                  {item.icon && <PageGlyph icon={item.icon} />}
                  <span>{item.title}</span>
                </button>
              </ContextMenuTrigger>
              <ContextMenuContent
                className="article-tab-menu"
                onCloseAutoFocus={(e) => {
                  e.preventDefault();
                  const target = pendingIcon.current;
                  pendingIcon.current = null;
                  if (target === null) return;
                  // Radix returns focus to the closing menu first. Opening the picker
                  // in onSelect lets the same focus change dismiss it immediately.
                  const el = button(target);
                  if (el) {
                    setPicking(target);
                    controls.showPickerAt("icon", el);
                  }
                }}
              >
                <ContextMenuItem onSelect={() => setRename(i)}>
                  <SquarePen />
                  {zh ? "重命名" : "Rename"}
                </ContextMenuItem>
                <ContextMenuItem
                  onSelect={() => {
                    pendingIcon.current = i;
                  }}
                >
                  <Smile />
                  {zh ? "编辑图标" : "Edit icon"}
                </ContextMenuItem>
                <ContextMenuItem onSelect={() => void copy(i)}>
                  <Link2 />
                  {zh ? "复制链接" : "Copy link"}
                </ContextMenuItem>
                <ContextMenuItem
                  disabled={items.length <= 1}
                  onSelect={() => change({ type: "remove", index: i })}
                >
                  <Trash2 />
                  {zh ? "删除" : "Delete"}
                </ContextMenuItem>
              </ContextMenuContent>
            </ContextMenu>
          ),
        )}
        {editor.isEditable && (
          <button
            className="article-tab-add focus-ring"
            onClick={() => {
              const added = change({
                type: "insert",
                label: nextTabLabel(
                  items.map((x) => x.title),
                  locale,
                ),
              });
              if (added !== undefined) setRename(added);
            }}
            type="button"
            title={add}
            aria-label={add}
          >
            <Plus />
          </button>
        )}
        {picking !== null && items[picking] && (
          <PageDecorationPopover
            controls={controls}
            workspaceId={workspaceId}
            locale={locale}
            icon={items[picking].icon}
            storedCover={null}
            pickIcon={(icon) => {
              change({ type: "update", index: picking, icon });
              controls.setPickerOpen(false);
            }}
            pickCover={() => {}}
          />
        )}
      </div>
      <NodeViewContent className="article-tab-content" />
    </NodeViewWrapper>
  );
}

export const TabPanel = Node.create({
  name: "tabPanel",
  content: "block+",
  defining: true,
  isolating: true,
  selectable: false,
  addAttributes() {
    return Object.fromEntries(
      ["tabId", "label", "icon"].map((key, i) => {
        const attr = ["data-tab-key", "data-tab-name", "data-tab-icon"][i];
        return [
          key,
          {
            default: null,
            parseHTML: (el: HTMLElement) => el.getAttribute(attr),
            renderHTML: (attrs: Record<string, unknown>) =>
              attrs[key] ? { [attr]: attrs[key] } : {},
          },
        ];
      }),
    );
  },
  parseHTML() {
    return [{ tag: "div[data-tab-panel]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-tab-panel": "",
        role: "tabpanel",
      }),
      0,
    ];
  },
});

export const TabSet = Node.create<Options>({
  name: "tabSet",
  group: "block",
  content: "tabPanel+",
  isolating: true,
  addOptions() {
    return { pageId: "", workspaceId: "", workspaceSlug: "", locale: "en" };
  },
  addExtensions() {
    return [TabPanel];
  },
  parseHTML() {
    return [{ tag: "div[data-tab-set]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { "data-tab-set": "" }), 0];
  },
  addProseMirrorPlugins() {
    return [tabVisibility(this.options.locale)];
  },
  addCommands() {
    return {
      insertTabs:
        () =>
        ({ commands, tr, dispatch }) => {
          const panels = Array.from({ length: 3 }, (_, i) =>
            makePanel(tr.doc.type.schema, tabName(i, this.options.locale)),
          );
          const id = defaultBlockIdFactory();
          const inserted = commands.insertContent({
            type: "tabSet",
            attrs: { id },
            content: panels.map((panel) => panel.toJSON()),
          });
          if (inserted && dispatch) {
            const insertedKey = panels[0].attrs.tabId;
            tr.doc.descendants((node, pos) => {
              if (
                node.type.name === "tabSet" &&
                node.firstChild?.attrs.tabId === insertedKey
              ) {
                tr.setSelection(NodeSelection.create(tr.doc, pos));
                choosePanel(tr, pos, 0);
                return false;
              }
              return !node.isTextblock;
            });
          }
          return inserted;
        },
    };
  },
  addNodeView() {
    const options = this.options;
    return ReactNodeViewRenderer((props: NodeViewProps) => (
      <TabView {...props} options={options} />
    ));
  },
});
