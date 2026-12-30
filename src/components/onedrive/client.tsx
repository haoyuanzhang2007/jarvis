"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { subscribeLocalEdits } from "@/lib/page-commits";
import { watchPageDeparture } from "@/lib/page-departure";
import type { Conflict } from "@/server/onedrive/merge";

export type Status = {
  linked?: boolean;
  mount?: string;
  mounts?: string[];
  drive?: "folder" | "graph";
  paused?: boolean;
  problem?: string;
  issue?: string;
  retry?: number;
  at?: number;
  busy?: boolean;
  progress?: [string, number, number];
  conflicts?: Conflict[];
  pages?: number;
  files?: number;
  devices?: number;
  activity?: { here: boolean; at: string }[];
  pending?: boolean;
  updated?: string[];
  code?: string;
  interval?: number;
  preview?: {
    token: string;
    localName: string;
    localPages: number;
    remoteName?: string;
    remoteAt: string;
    remotePages: number;
    remoteFiles: number;
  };
  waiting?: boolean;
  authorized?: boolean;
};
export const changed = "jarvis:onedrive-state";
export async function command(
  workspaceId: string,
  action: string,
  params: Record<string, unknown> = {},
): Promise<Status> {
  try {
    // Sync must see the same saved revision as the editor. Do not force a
    // background save in the middle of typing. Explicit actions wait for it.
    if (["run", "check", "connect", "resume"].includes(action)) {
      const { liveEditors, flushLivePages } = await import("@/lib/live-pages");
      if (
        action === "run" &&
        [...liveEditors.values()].some((page) => page.pending())
      )
        return { issue: "busy" };
      if (!(await flushLivePages())) return { issue: "draft" };
    }
    const response = await fetch("/api/desktop/onedrive", {
      method: "POST",
      cache: "no-store",
      headers: {
        "content-type": "application/json",
        "x-jarvis-sync": "onedrive",
      },
      body: JSON.stringify({ workspaceId, action, ...params }),
    });
    const state: Status = await response.json();
    if (!response.ok && !state.issue) state.issue = "network";
    if (
      action !== "status" &&
      action !== "accounts" &&
      typeof state.linked === "boolean"
    ) {
      window.dispatchEvent(
        new CustomEvent(changed, { detail: { workspaceId, state } }),
      );
    }
    return state;
  } catch {
    return { issue: "network" };
  }
}

// Keep a single observable per mounted workspace. The header does not poll
// or retain login details, content or conflict previews.
const visible = new Map<string, Status>();
const listeners = new Set<() => void>();
export const currentDrive = (id: string) => visible.get(id);
export function subscribeDrive(change: () => void) {
  listeners.add(change);
  return () => {
    listeners.delete(change);
  };
}
function show(id: string, s?: Status) {
  if (s?.linked) {
    const { linked, paused, drive, problem, busy, at, pending, activity } = s;
    visible.set(id, {
      linked,
      paused,
      drive,
      problem: problem || (s.conflicts?.length ? "conflicts" : undefined),
      busy,
      at,
      pending,
      activity,
    });
  } else visible.delete(id);
  listeners.forEach((f) => f());
}

export function OneDriveClock({
  workspaceId,
  locale,
}: {
  workspaceId: string;
  locale?: string | null;
}) {
  const router = useRouter();
  useEffect(
    () => startDriveClock(workspaceId, router, locale),
    [workspaceId, router, locale],
  );
  return null;
}

export function startDriveClock(
  workspaceId: string,
  router: { refresh(): void },
  locale?: string | null,
) {
  let timer = 0,
    enabled = false,
    active = true,
    suspended = false,
    checking = false,
    running = false,
    queued = false,
    known = "",
    hasStatus = false;
  const zh = locale?.startsWith("zh");
  function arm(ms: number) {
    window.clearTimeout(timer);
    if (!active || suspended || !enabled) return;
    timer = window.setTimeout(tick, ms);
  }
  function observe(event: Event) {
    const detail = (
      event as CustomEvent<{ workspaceId: string; state: Status }>
    ).detail;
    if (detail.workspaceId !== workspaceId || !active) return;
    const s = detail.state;
    enabled = !!s.linked && !s.paused;
    hasStatus = true;
    show(workspaceId, s);
    if (s.updated?.length) {
      const ids = s.updated;
      void import("@/lib/live-pages")
        .then(async ({ syncDevicePages }) => {
          await syncDevicePages(ids);
          if (active) router.refresh();
        })
        .catch(() => {
          if (active) router.refresh();
        });
    }
    const problem = enabled
      ? s.problem || (s.conflicts?.length ? "conflicts" : "")
      : "";
    if (problem && problem !== known && problem !== "busy") {
      toast.warning(
        problem === "conflicts"
          ? zh
            ? "OneDrive 有冲突，请在设置中选择保留的版本。"
            : "Review OneDrive conflicts in Settings."
          : zh
            ? "OneDrive 同步未完成。本机内容已保留，请检查同步设置。"
            : "OneDrive sync is incomplete. Local changes are kept. Check Settings.",
      );
    }
    known = problem;
    arm(
      s.busy
        ? 4000
        : s.retry
          ? Math.max(3000, s.retry - Date.now())
          : problem
            ? 60000
            : document.hidden
              ? 120000
              : 25000,
    );
  }
  async function tick() {
    if (!active || suspended || !enabled) return;
    if (running) {
      queued = true;
      return;
    }
    running = true;
    const previous = currentDrive(workspaceId);
    const progress = window.setTimeout(() => {
      if (active && enabled && previous)
        show(workspaceId, { ...previous, busy: true });
    }, 650);
    const s = await command(workspaceId, "run");
    window.clearTimeout(progress);
    running = false;
    if (!active) return;
    if (s.issue && !s.linked && previous && enabled)
      show(
        workspaceId,
        s.issue === "busy"
          ? { ...previous, busy: false, pending: true }
          : { ...previous, busy: false, problem: s.issue },
      );
    if (queued) {
      queued = false;
      edit();
    } else if (s.issue && !s.linked) arm(s.issue === "busy" ? 3500 : 30000);
  }
  function resume() {
    // Focus can arrive before the first status response. Do not cancel
    // the pending initialization (or its network retry) in that case.
    if (!document.hidden && enabled) arm(500);
  }
  function edit() {
    if (!enabled) return;
    if (running) queued = true;
    const previous = currentDrive(workspaceId);
    if (previous && !previous.pending)
      show(workspaceId, { ...previous, pending: true });
    arm(3500);
  }
  const off = subscribeLocalEdits(edit);
  window.addEventListener(changed, observe);
  window.addEventListener("online", resume);
  window.addEventListener("focus", resume);
  document.addEventListener("visibilitychange", resume);
  async function init() {
    if (!active || suspended || checking || hasStatus) return;
    checking = true;
    const s = await command(workspaceId, "status");
    checking = false;
    if (!active || hasStatus) return;
    if (s.issue === "network") {
      if (!suspended) timer = window.setTimeout(init, 20000);
      return;
    }
    hasStatus = true;
    enabled = !!s.linked && !s.paused;
    show(workspaceId, s);
    arm(500);
  }
  const unwatch = watchPageDeparture(
    () => {
      suspended = true;
      window.clearTimeout(timer);
    },
    () => {
      suspended = false;
      if (enabled) arm(500);
      else if (!hasStatus && !checking) timer = window.setTimeout(init, 500);
    },
  );
  timer = window.setTimeout(init, 1400);
  return () => {
    active = false;
    unwatch();
    off();
    show(workspaceId);
    window.clearTimeout(timer);
    window.removeEventListener(changed, observe);
    window.removeEventListener("online", resume);
    window.removeEventListener("focus", resume);
    document.removeEventListener("visibilitychange", resume);
  };
}
