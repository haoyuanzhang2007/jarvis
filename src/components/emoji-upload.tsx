"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ImagePlus } from "lucide-react";
import { emojiForShortcode } from "@/lib/emoji";
import { emojiName, type CustomEmoji } from "@/lib/custom-emoji";
import { uploadFile } from "@/lib/upload-client";
import { storeEmojiAction } from "@/server/actions/workspace-emoji";

export function EmojiUpload({
  workspaceId,
  zh,
  close,
  add,
  taken,
  anchored,
  initial,
}: {
  anchored?: boolean;
  initial?: CustomEmoji;
  workspaceId: string;
  zh: boolean;
  close: () => void;
  add: (item: CustomEmoji) => void;
  taken: string[];
}) {
  const [image, setImage] = useState<File | null>(null);
  const [name, setName] = useState(initial?.name ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [url, setUrl] = useState(initial?.src ?? "");
  const form = useRef<HTMLFormElement>(null);
  const label = emojiName(name);
  const conflict =
    !!label &&
    ((label !== initial?.name && taken.includes(label)) ||
      !!emojiForShortcode(label));
  const pick = (file?: File) => {
    if (!file || busy) return;
    if (
      !/^image\/(jpeg|png|gif|webp)$/.test(file.type) ||
      file.size > 2 * 1024 * 1024
    ) {
      setError(
        zh
          ? "请使用小于 2 MB 的 PNG、JPEG、GIF 或 WebP 图片。"
          : "Use a PNG, JPEG, GIF or WebP up to 2 MB.",
      );
      return;
    }
    setImage(file);
    setError("");
    if (!name) setName(emojiName(file.name.replace(/\.[^.]*$/, "")) ?? "");
  };
  useEffect(() => {
    if (!image) return;
    const object = URL.createObjectURL(image);
    setUrl(object);
    return () => URL.revokeObjectURL(object);
  }, [image]);
  useLayoutEffect(() => {
    const el = form.current;
    if (!el || anchored) return;
    const host = el.parentElement!;
    const place = () => {
      const r = host.getBoundingClientRect();
      const left =
        r.right + el.offsetWidth + 5 < innerWidth
          ? r.right - 8
          : r.left - el.offsetWidth + 8;
      el.style.left = Math.max(10, left) + "px";
      el.style.top =
        Math.max(
          10,
          Math.min(
            innerHeight - el.offsetHeight - 10,
            r.bottom - el.offsetHeight - 36,
          ),
        ) + "px";
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(el);
    observer.observe(host);
    document.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      observer.disconnect();
      document.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [anchored]);
  const submit = async () => {
    if ((!image && !initial) || !label || conflict || busy) return;
    setBusy(true);
    setError("");
    try {
      const src = image
        ? (await uploadFile(image, workspaceId)).url
        : initial!.src;
      const result = await storeEmojiAction(
        workspaceId,
        { name: label, src },
        initial,
      );
      if ("item" in result && result.item) {
        add(result.item);
        return;
      }
      setError(
        result.error === "stale"
          ? zh
            ? "表情已变更，请刷新后重试"
            : "Emoji changed. Refresh and try again."
          : result.error === "duplicate"
            ? zh
              ? "名称已存在"
              : "Name already in use"
            : zh
              ? "图片不可用"
              : "This image is unavailable",
      );
    } catch {
      setError(zh ? "上传失败，请重试" : "Upload failed. Try again.");
    } finally {
      setBusy(false);
    }
  };
  const title = initial
    ? zh
      ? "编辑表情"
      : "Edit emoji"
    : zh
      ? "添加自定义表情"
      : "Add custom emoji";
  return (
    <form
      className={anchored ? "emoji-upload" : "emoji-upload surface-raised"}
      ref={form}
      aria-label={title}
      aria-busy={busy}
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        void submit();
      }}
      onPaste={(event) => {
        const file = event.clipboardData.files[0];
        if (file) {
          event.preventDefault();
          pick(file);
        }
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          if (!busy) close();
        }
      }}
    >
      <strong>{title}</strong>
      <p>
        {zh
          ? "在此工作区中，输入冒号和名称即可使用。"
          : "Use this emoji anywhere in your workspace by typing a colon and its name."}
      </p>
      <label
        className="emoji-drop"
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          event.stopPropagation();
          pick(event.dataTransfer.files[0]);
        }}
      >
        {url ? (
          <span
            role="img"
            aria-label={name}
            style={{ backgroundImage: "url(" + url + ")" }}
          />
        ) : (
          <>
            <ImagePlus size={17} />
            {zh ? "上传图片" : "Upload an image"}
          </>
        )}
        <input
          type="file"
          className="sr-only"
          accept="image/png,image/jpeg,image/gif,image/webp"
          disabled={busy}
          onChange={(e) => {
            pick(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </label>
      <label>
        {zh ? "表情名称" : "Emoji name"}
        <input
          autoFocus
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setError("");
          }}
          maxLength={48}
          disabled={busy}
          placeholder="have-fun-with-it"
        />
      </label>
      {(error || conflict || (name && !label)) && (
        <p role="alert">
          {error ||
            (conflict
              ? zh
                ? "名称已存在"
                : "Name already in use"
              : zh
                ? "请输入字母、数字、汉字、连字符或下划线。"
                : "Use letters, digits, hyphens or underscores.")}
        </p>
      )}
      <footer>
        <button type="button" disabled={busy} onClick={close}>
          {zh ? "取消" : "Cancel"}
        </button>
        <button
          type="submit"
          disabled={
            busy ||
            !label ||
            conflict ||
            (!image && (!initial || initial.name === label))
          }
        >
          {zh ? "保存" : "Save"}
        </button>
      </footer>
    </form>
  );
}
