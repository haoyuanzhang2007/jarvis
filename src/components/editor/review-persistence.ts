"use client";

import type { Editor } from "@tiptap/core";
import type { Transaction } from "@tiptap/pm/state";
import { toast } from "sonner";
import { guarded } from "@/lib/actions-client";
import { notifyDiscussion } from "@/lib/discussion-updates";
import { describeReview, type Decision } from "@/lib/review-diff";
import { loadSuggestionSessionAction, saveSuggestionSessionAction } from "@/server/actions/suggestions";
import {
  getSmartSuggestionsState, suggestionsPluginKey, type SmartSuggestionsState,
} from "./extensions/suggestions";
import { liveEditors } from "@/lib/live-pages";

const load = guarded(loadSuggestionSessionAction);
const save = guarded(saveSuggestionSessionAction);
const writes = new Map<string, Promise<void>>();
let lastWriteAt = 0;

/** Keep capture and review independent. One writer per page serializes a
 * pending save followed by a quick accept/reject or a tab switch. */
export function watchReview(
  editor: Editor,
  pageId: string,
  locale: string,
  receive: (snapshot: import("../discussions/document").DiscussionSnapshot) => boolean,
  emptyReviewAt?: number,
) {
  const zh = locale.startsWith("zh");
  let ready = false;
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let revision: string | null = null;
  let previous = getSmartSuggestionsState(editor.state);
  let dirty = false;
  const decisions = new Map<string, Decision>();
  // Keep pending outcomes across failed writes. Retrying the next state must
  // not silently convert an accepted or rejected thread into "withdrawn".
  const outstanding = new Map<string,Decision>();

  const persist = (snapshot: SmartSuggestionsState) => {
    clearTimeout(timer);
    timer = undefined;
    if (!dirty || !ready) return;
    dirty = false;
    const approvals = [...decisions].map(([key, outcome]) => ({ key, outcome }));
    decisions.clear();
    const changes = snapshot.suggestions.map(describeReview);
    const commit = async () => {
      for (const {key,outcome} of approvals) outstanding.set(key,outcome);
      const live = liveEditors.get(pageId);
      if (!closed && live?.editor === editor && live.pending() && !await live.flush()) {
        dirty = true;
        return;
      }
      const saved = await save(pageId, {
        active: !!snapshot.base,
        base: snapshot.base,
        sync: { paused: !snapshot.active, revision, changes, decisions: [...outstanding].map(([key,outcome])=>({key,outcome})), zh },
      });
      if ("error" in saved) {
        dirty = true;
        toast.error(saved.error || (zh ? "建议保存失败" : "Could not save suggestions"));
        return;
      }
      lastWriteAt = Date.now();
      outstanding.clear();
      revision = saved.revision ?? null;
      if (saved.changed) {
        const delivered = !closed && saved.snapshot && receive(saved.snapshot);
        notifyDiscussion(pageId, !delivered);
      }
    };
    const write = (writes.get(pageId) ?? Promise.resolve()).then(commit).catch(() => {
      dirty = true;
      toast.error(zh ? "建议保存失败" : "Could not save suggestions");
    });
    writes.set(pageId, write);
    void write.finally(() => { if (writes.get(pageId) === write) writes.delete(pageId); });
  };

  const onTransaction = ({ transaction }: { transaction: Transaction }) => {
    const state = getSmartSuggestionsState(editor.state);
    if (!state || previous === state) return;
    const prior = previous;
    previous = state;
    const meta = transaction.getMeta(suggestionsPluginKey) as { type: string; id?: string } | undefined;
    if (meta?.type === "hydrate") return;
    if (meta && ["accept", "acceptAll", "reject"].includes(meta.type)) {
      for (const item of prior?.suggestions ?? []) {
        if (!meta.id || item.id === meta.id)
          decisions.set(item.id, meta.type === "reject" ? "rejected" : "accepted");
      }
    }
    dirty = true;
    if (!ready) return;
    clearTimeout(timer);
    if (meta) persist(state);
    else timer = setTimeout(() => persist(state), 450);
  };
  const flush = () => {
    if (dirty && previous) persist(previous);
  };
  editor.on("transaction", onTransaction);
  window.addEventListener("pagehide", flush);
  window.addEventListener("online",flush);
  void (async () => {
    const pending = writes.get(pageId);
    await pending;
    if (closed || editor.isDestroyed) return;
    // On desktop the server and editor share a clock. Recheck old history
    // entries, clock changes, writes racing a mount and any active session.
    const age = emptyReviewAt === undefined ? Infinity : Date.now() - emptyReviewAt;
    if (emptyReviewAt !== undefined && !pending && emptyReviewAt > lastWriteAt && age >= 0 && age < 5000) {
      ready = true;
      flush();
      return;
    }
    const saved = await load(pageId);
    if (closed || editor.isDestroyed) return;
    if ("error" in saved) {
      toast.error(saved.error);
      return;
    }
    revision = saved.revision ?? null;
    if (saved.active && saved.base?.length) {
      editor.commands.hydrateSuggestions(saved.base, {
        authorId: saved.authorId ?? undefined,
        paused: dirty ? !previous?.active : saved.paused,
      });
    }
    ready = true;
    flush();
  })();

  return () => {
    closed = true;
    editor.off("transaction", onTransaction);
    window.removeEventListener("pagehide", flush);
    window.removeEventListener("online",flush);
    clearTimeout(timer);
    flush();
  };
}
