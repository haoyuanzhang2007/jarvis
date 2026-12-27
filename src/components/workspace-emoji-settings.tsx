"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pencil, Search, Smile, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { desktopLabel } from "@/lib/desktop-locale";
import { type CustomEmoji } from "@/lib/custom-emoji";
import { safeAction } from "@/lib/actions-client";
import {
  listEmojiAction,
  removeEmojiAction,
  storeEmojiAction,
} from "@/server/actions/workspace-emoji";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";

const EmojiUpload = dynamic(() =>
  import("./emoji-upload").then((m) => m.EmojiUpload),
);
type Library = Awaited<ReturnType<typeof listEmojiAction>>;
type Props = { workspaceId: string; locale: string };

export function WorkspaceEmojiSettings({ workspaceId, locale }: Props) {
  const zh = locale.startsWith("zh");
  const t = (text: string) => desktopLabel(locale, text);
  const [library, setLibrary] = useState<Library>();
  const [failure, error] = useState("");
  const [term, search] = useState("");
  const [editing, edit] = useState<CustomEmoji | "add">();
  const [pending, removing] = useState<string>();
  const request = useRef(0);
  const reload = useCallback(async () => {
    const ticket = ++request.current;
    const result = await safeAction(() => listEmojiAction(workspaceId), {
      locale,
      retries: 0,
    });
    if (ticket !== request.current) return;
    if (result.ok) {
      setLibrary(result.value);
      error("");
    } else error(result.error);
  }, [workspaceId, locale]);
  useEffect(() => {
    const timer = setTimeout(reload, 0);
    window.addEventListener("focus", reload);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", reload);
    };
  }, [reload]);
  const failureText = zh
    ? "更改表情失败，请重新加载后重试。"
    : "Could not change this emoji. Refresh and try again.";
  const undo = async (item: CustomEmoji, replacement?: CustomEmoji) => {
    const result = await safeAction(
      () => storeEmojiAction(workspaceId, item, replacement),
      { locale, retries: 0 },
    );
    if (!result.ok || !result.value.item) toast.error(failureText);
    else {
      search("");
      await reload();
    }
  };
  const remove = async (item: CustomEmoji) => {
    if (pending) return;
    removing(item.name);
    const result = await safeAction(
      () => removeEmojiAction(workspaceId, item),
      { locale, retries: 0 },
    );
    removing(undefined);
    if (!result.ok || !result.value) {
      toast.error(failureText);
      void reload();
      return;
    }
    setLibrary(
      (old) =>
        old && { ...old, items: old.items.filter((a) => a.name !== item.name) },
    );
    toast.success(zh ? "已移除表情" : "Emoji removed", {
      action: { label: t("Undo"), onClick: () => void undo(item) },
    });
  };
  const entries = library?.items ?? [];
  const shown = entries.filter((item) =>
    item.name.includes(
      term
        .normalize("NFKC")
        .trim()
        .toLowerCase()
        .replace(/^:|:$/g, "")
        .replace(/\s+/g, "-"),
    ),
  );
  const addLabel = zh ? "添加表情" : "Add emoji";
  const trigger = (initial?: CustomEmoji) => {
    if (!library?.edit) return null;
    const adding = !initial;
    return (
      <Popover
        open={
          initial
            ? editing !== "add" && editing?.name === initial.name
            : editing === "add"
        }
        onOpenChange={(open) => edit(open ? (initial ?? "add") : undefined)}
      >
        <PopoverTrigger asChild>
          {adding ? (
            <button type="button" className="ai-pref-action focus-ring">
              {addLabel}
            </button>
          ) : (
            <button
              type="button"
              className="shell-icon focus-ring"
              aria-label={t("Edit") + " " + initial.name}
            >
              <Pencil />
            </button>
          )}
        </PopoverTrigger>
        <PopoverContent
          className="emoji-settings-edit"
          side={adding && !entries.length ? "top" : "bottom"}
          align={adding && !entries.length ? "start" : "end"}
          collisionPadding={12}
          sideOffset={3}
          aria-label={adding ? addLabel : t("Edit")}
          onEscapeKeyDown={(e) => {
            if (e.isComposing) e.preventDefault();
          }}
        >
          <EmojiUpload
            workspaceId={workspaceId}
            zh={zh}
            anchored
            initial={initial}
            close={() => edit(undefined)}
            taken={entries.map((i) => i.name)}
            add={(item) => {
              edit(undefined);
              search("");
              setLibrary({
                edit: true,
                items: [
                  item,
                  ...entries.filter(
                    (a) => a.name !== initial?.name && a.name !== item.name,
                  ),
                ],
              });
              if (initial)
                toast.success(zh ? "表情已更新" : "Emoji updated", {
                  action: {
                    label: t("Undo"),
                    onClick: () => void undo(initial, item),
                  },
                });
              void reload();
            }}
          />
        </PopoverContent>
      </Popover>
    );
  };
  return (
    <div className="settings-page settings-emoji">
      <header className="settings-intro">
        <h1>{t("Emoji")}</h1>
        <p>
          {zh
            ? "查看工作区的全部表情并添加新表情。"
            : "See all workspace emojis and add new ones."}
        </p>
      </header>
      <section className="settings-section">
        <div className="settings-choice">
          <div>
            <span>
              {zh ? "在页面中使用自定义表情" : "Use custom emoji in pages"}
            </span>
            <p>
              {zh
                ? "输入冒号和表情名称来插入表情。修改或删除表情不会影响之前插入的图片。"
                : "Type a colon and a name to insert an emoji. Edits and removals leave existing images in place."}
            </p>
          </div>
        </div>
        {failure && (
          <div role="alert" className="memory-error">
            {failure}
            <button onClick={() => void reload()}>{t("Refresh")}</button>
          </div>
        )}
        {library &&
          (entries.length ? (
            <div className="emoji-collection">
              <div>
                <label>
                  <Search size={15} />
                  <input
                    type="search"
                    value={term}
                    onChange={(e) => search(e.target.value)}
                    placeholder={t("Filter emoji")}
                    aria-label={t("Filter emoji")}
                  />
                </label>
                {trigger()}
              </div>
              {!shown.length && <p className="text-muted">{t("No results")}</p>}
              {shown.map((item) => (
                <div key={item.name} className="workspace-emoji-row">
                  <span
                    className="workspace-emoji-image"
                    style={{ backgroundImage: "url(" + item.src + ")" }}
                    role="img"
                    aria-label={item.name}
                  />
                  <span className="truncate">:{item.name}:</span>
                  {trigger(item)}
                  {library.edit && (
                    <button
                      type="button"
                      className="shell-icon focus-ring"
                      aria-label={t("Delete") + " " + item.name}
                      disabled={!!pending}
                      onClick={() => void remove(item)}
                    >
                      <Trash2 />
                    </button>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="emoji-settings-empty">
              <Smile strokeWidth={1.8} />
              <p>
                {zh
                  ? "工作区还没有自定义表情。"
                  : "This workspace doesn’t have any custom emojis yet."}
                {library.edit &&
                  (zh
                    ? "添加第一个表情吧。"
                    : " Add your first emoji to get started.")}
              </p>
              {trigger()}
            </div>
          ))}
      </section>
    </div>
  );
}
