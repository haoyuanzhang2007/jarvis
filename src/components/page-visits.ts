"use client";
import { useEffect } from "react";
import { emptyViews, pageVisit, type PageViews } from "@/lib/page-views";

export type LocalPageInfo = {
  userId: string;
  name: string;
  avatarUrl: string | null;
  createdBy: string;
  createdAt: string;
};
const change = "latent:page-views";
type Request = "get" | "visit" | "allow" | "pause" | "clear";
const visitKey = (userId: string, pageId: string) =>
  JSON.stringify([userId, pageId]);

/** A single transaction serializes increments from two desktop windows.
 * No page titles, contents or URLs enter this database. */
export function localViews(
  userId: string,
  pageId: string,
  action: Request = "get",
): Promise<PageViews> {
  const key = visitKey(userId, pageId);
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("latent-local-views", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("pages");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(
        "pages",
        action === "get" ? "readonly" : "readwrite",
      );
      const store = tx.objectStore("pages");
      let data = emptyViews();
      const request = store.get(key);
      request.onsuccess = () => {
        const previous: PageViews = request.result ?? emptyViews();
        if (action === "visit") data = pageVisit(previous, new Date());
        else if (action === "clear")
          data = { ...emptyViews(), disabled: previous.disabled };
        else if (action === "get") data = previous;
        else data = { ...previous, disabled: action === "pause" };
        if (data !== previous) store.put(data, key);
      };
      tx.oncomplete = () => {
        db.close();
        if (action !== "get")
          window.dispatchEvent(new CustomEvent(change, { detail: key }));
        resolve(data);
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error);
      };
    };
  });
}

export function observeLocalViews(
  userId: string,
  pageId: string,
  update: () => void,
) {
  const key = visitKey(userId, pageId);
  const changed = (event: Event) => {
    if ((event as CustomEvent).detail === key) update();
  };
  window.addEventListener(change, changed);
  window.addEventListener("focus", update);
  return () => {
    window.removeEventListener(change, changed);
    window.removeEventListener("focus", update);
  };
}

export function usePageVisit(pageId: string, localUserId?: string) {
  useEffect(() => {
    if (!localUserId) return;
    let id: number | undefined;
    const record = () => {
      if (document.visibilityState !== "visible" || id !== undefined) return;
      // Navigation, not a render, counts. Defer so StrictMode's trial mount
      // and tabs that are replaced before first paint do not add a view.
      id = window.requestAnimationFrame(() => {
        void localViews(localUserId, pageId, "visit").catch(() => {});
      });
    };
    record();
    document.addEventListener("visibilitychange", record);
    return () => {
      if (id !== undefined) cancelAnimationFrame(id);
      document.removeEventListener("visibilitychange", record);
    };
  }, [pageId, localUserId]);
}
