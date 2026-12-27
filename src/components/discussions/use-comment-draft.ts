"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";
import { toast } from "sonner";
import {
  attachmentName,
  splitCommentFiles,
  withCommentFiles,
  type CommentFile,
} from "@/lib/comment-files";
import { fileKeyFromUrl } from "@/lib/asset-key";
import { uploadFile } from "@/lib/upload-client";

type Draft = {
  text: string;
  note: boolean;
  files: CommentFile[];
  pending: number;
};

const drafts = new Map<string, Draft>();
const subscribers = new Map<string, Set<() => void>>();

function publish(id: string, draft?: Draft) {
  drafts.delete(id);
  if (draft) drafts.set(id, draft);
  // A pending upload can outlive a floating composer. Do not evict its text
  // or a draft still visible in a second surface.
  if (drafts.size > 32) {
    for (const [key, value] of drafts) {
      if (key !== id && !value.pending && !subscribers.has(key))
        drafts.delete(key);
      if (drafts.size <= 32) break;
    }
  }
  subscribers.get(id)?.forEach((callback) => callback());
}

export function useCommentDraft(
  id: string,
  initial: string,
  workspace: string,
  zh: boolean,
) {
  const empty = useMemo(
    () => ({
      ...splitCommentFiles(initial, workspace),
      pending: 0,
      note: false,
    }),
    [initial, workspace],
  );
  const subscribe = useCallback(
    (render: () => void) => {
      const set = subscribers.get(id) ?? new Set();
      set.add(render);
      subscribers.set(id, set);
      return () => {
        set.delete(render);
        if (!set.size) subscribers.delete(id);
      };
    },
    [id],
  );
  const latest = () => drafts.get(id) ?? empty;
  const draft = useSyncExternalStore(subscribe, latest, () => empty);
  const body = useMemo(
    () => withCommentFiles(draft.text, draft.files),
    [draft.text, draft.files],
  );

  const change = (text: string, note = draft.note) => {
    publish(id, { ...latest(), text, note });
  };
  function remove(index: number) {
    const current = latest();
    publish(id, {
      ...current,
      files: current.files.filter((_, i) => i !== index),
    });
  }
  async function attach(files: File[]) {
    if (!workspace || !files.length) return;
    const start = latest();
    publish(id, { ...start, pending: start.pending + files.length });
    // Complete against the latest value even if the user typed, removed a
    // previous file, or switched from the margin to the full comments pane.
    for (const file of files) {
      let uploaded: CommentFile | undefined;
      try {
        const asset = await uploadFile(file, workspace);
        if (!fileKeyFromUrl(asset.url, workspace))
          throw new Error(zh ? "附件地址无效" : "Invalid attachment URL");
        uploaded = { name: attachmentName(asset.name), url: asset.url };
      } catch (err) {
        toast.error(
          err instanceof Error
            ? err.message
            : zh
              ? "无法添加附件"
              : "Could not attach this file.",
        );
      }
      const current = latest();
      const next = { ...current, pending: current.pending - 1 };
      if (uploaded) {
        const files = [...current.files, uploaded];
        if (withCommentFiles(current.text, files).length <= 4000)
          next.files = files;
        else
          toast.error(
            zh
              ? "评论超过 4,000 字，无法添加此附件。"
              : "Adding this file would exceed the 4,000 character limit.",
          );
      }
      publish(id, next);
    }
  }
  return {
    draft,
    body,
    change,
    attach,
    remove,
    isCurrent: () => draft === latest(),
    clear: () => {
      if (draft === latest()) publish(id);
    },
  };
}
