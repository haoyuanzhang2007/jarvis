import { loadedEditor, preloadEditor } from "@/components/editor/preload-editor";
import { preloadDesktopSettings } from "@/components/preload-desktop-settings";
import { prepareDesktopEditing } from "@/server/actions/pages";

// Only the shell's first location.replace carries this fragment. Consume it
// before normal tab restoration checks the URL. A renderer reload, a new tab
// and reopening the existing window must not repeat this work.
export function finishDesktopLaunch(workspaceId: string, locale: string, warmSettings: () => void, initialPage: string | null) {
  if (location.hash !== "#jarvis-launch") return false;
  const launch = document.getElementById("jarvis-launch");
  if (!launch) return false;
  launch.dataset.visible = "loading";
  delete document.documentElement.dataset.jarvisLaunch;
  history.replaceState(history.state, "", location.pathname + location.search);

  const zh = locale.startsWith("zh");
  const advance = (step: number, label: string) => {
    launch.dataset.step = String(step);
    launch.querySelector('[role="progressbar"]')?.setAttribute("aria-valuenow", String(step));
    const status = launch.querySelector("#launch-label");
    if (status) status.textContent = label;
  };
  const settle = (ready: boolean) => {
    if (launch.dataset.visible !== "loading") return;
    clearTimeout(deadline);
    observer?.disconnect();
    if (!ready) {
      // An interrupted preload must not present a successful completion.
      delete launch.dataset.visible;
      return;
    }
    // Settings are not part of the active document. Begin warming them
    // during the existing finish animation, off the editor readiness path.
    void preloadDesktopSettings(warmSettings);
    advance(6, zh ? "准备就绪" : "Ready");
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      delete launch.dataset.visible;
      return;
    }
    const cleanup = new AbortController();
    const dismiss = () => {
      cleanup.abort();
      clearTimeout(fallback);
      delete launch.dataset.visible;
    };
    // The workspace is already live. Let the original click/key/scroll reach
    // it, even when the user acts during the illustrated sign-off.
    const fallback = window.setTimeout(dismiss, 920);
    for (const event of ["pointerdown", "keydown", "wheel", "touchstart"]) {
      window.addEventListener(event, dismiss, { capture: true, passive: true, signal: cleanup.signal });
    }
    launch.addEventListener("animationend", event => {
      if (event.target === launch && event.animationName === "launch-finish") dismiss();
    }, { signal: cleanup.signal });
    launch.dataset.visible = "done";
  };

  // Never advance the progress bar on a timer. On a failed request or a
  // stalled webview, expose the workspace's own recovery UI without a checkmark.
  const deadline = window.setTimeout(() => settle(false), 8000);
  let observer: MutationObserver | undefined;
  const selector = initialPage
    ? `main [data-editor-page="${CSS.escape(initialPage)}"] .ProseMirror, main .database-content[data-source-id="${CSS.escape(initialPage)}"]`
    : "main .home-page";
  const showWhenMounted = () => {
    if (launch.dataset.visible !== "loading") return;
    if (!document.querySelector(selector)) {
      if (!observer) {
        observer = new MutationObserver(showWhenMounted);
        observer.observe(document.body, { childList: true, subtree: true });
      }
      return;
    }
    observer?.disconnect();
    // Allow a paint between synchronous editor setup and the final gesture.
    requestAnimationFrame(() => requestAnimationFrame(() => settle(!!document.querySelector(selector))));
  };
  advance(5, zh ? "正在准备编辑器" : "Preparing editor");
  void Promise.resolve().then(() => Promise.all([
    preloadEditor()?.then(async () => {
      if (!loadedEditor()) return false;
      if (initialPage || launch.dataset.visible !== "loading") return true;
      const { prepareEditorView } = await import("./editor/prepare-editor");
      if (launch.dataset.visible === "loading") prepareEditorView();
      return true;
    }),
    prepareDesktopEditing(workspaceId),
  ])).then(([editor]) => {
    if (editor === false) settle(false);
    else showWhenMounted();
  }, () => settle(false));
  return true;
}
