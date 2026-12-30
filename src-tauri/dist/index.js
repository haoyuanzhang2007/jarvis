// This page runs before Next.js exists. Use only the shell's existing
// transport and capabilities. Do not trust an event to supply a destination.
(() => {
  const bridge = window.__TAURI_INTERNALS__;
  const root = document.documentElement;
  const byId = (id) => document.getElementById(id);
  const launch = byId("jarvis-launch");
  const meter = launch.querySelector('[role="progressbar"]');
  const detail = byId("detail");
  const dev = location.pathname === "/api/desktop/launch/index.html";
  // Carry the portrait's 2.9 s gesture across the change of origin.
  root.style.setProperty("--launch-phase", -(Date.now() % 2900) + "ms");
  const zh = /^zh\b/i.test(navigator.language);
  root.lang = zh ? "zh-CN" : "en";
  const stageLabels = zh
    ? ["正在初始化", "正在打开本地数据", "正在检查数据", "正在启动本地服务", "正在载入工作区"]
    : ["Starting up", "Opening local data", "Checking data", "Starting local service", "Opening workspace"];
  const stages = { preparing: 0, database: 1, checking: 2, server: 3 };
  if (zh) {
    for (const [id, label] of Object.entries({
      title: "Jarvis 未能启动", lead: "请检查本地服务，或重试。",
      connection: "数据库连接", help: "如果你使用外部 PostgreSQL 服务器，请在这里填写连接地址。",
      save: "保存并重启", retry: "重试", reveal: "打开数据目录", logs: "复制诊断信息",
      trouble: "启动选项",
    })) byId(id).textContent = label;
  }
  if (dev) {
    byId("advanced").hidden = true;
    byId("reveal").hidden = true;
    byId("lead").textContent = zh ? "请检查开发服务，或重试。" : "Check the development server or retry.";
  }

  const errorTitle = byId("title").textContent;
  const errorHint = byId("lead").textContent;
  let opening = false;
  let slow;
  function invoke(command, args) {
    if (!bridge) return Promise.reject(new Error(zh ? "无法连接到桌面应用。" : "The native bridge is unavailable."));
    return bridge.invoke(command, args);
  }

  function progress(step) {
    if (!Number.isInteger(step) || step < Number(launch.dataset.step)) return;
    launch.dataset.step = String(step);
    meter.setAttribute("aria-valuenow", String(step));
    byId("launch-label").textContent = stageLabels[step];
  }

  function offerOptionsIfSlow() {
    clearTimeout(slow);
    slow = setTimeout(() => { byId("trouble").hidden = false; }, 8000);
  }

  function start() {
    offerOptionsIfSlow();
    root.dataset.state = "starting";
    byId("trouble").hidden = true;
    byId("recovery").hidden = true;
    detail.textContent = "";
    launch.dataset.step = "0";
    progress(dev ? 3 : 0);
  }

  function showOptions(message, waiting = false) {
    clearTimeout(slow);
    byId("title").textContent = waiting ? byId("trouble").textContent : errorTitle;
    byId("lead").textContent = waiting
      ? (zh ? "启动仍在进行，准备好后会自动进入工作区。" : "Startup is still in progress. The workspace will open automatically.")
      : errorHint;
    root.dataset.state = "failed";
    byId("trouble").hidden = true;
    byId("recovery").hidden = false;
    detail.textContent = message || "";
  }

  // Subscribe before taking the snapshot so even a very fast startup (or
  // one that failed before the first frame) cannot miss its final state.
  async function snapshot() {
    const info = await invoke("desktop_info");
    if (opening) return;
    const theme = ["dark", "light"].includes(info.theme) ? info.theme : "system";
    root.dataset.theme = theme;
    if (!info.ready) {
      if (info.launch_stage === "failed") showOptions(detail.textContent);
      else progress(stages[info.launch_stage]);
      return;
    }
    const url = new URL(info.api_base);
    if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port ||
        url.username || url.password || url.origin !== info.api_base) {
      throw new Error(zh ? "无法确认本地应用地址。" : "Invalid local server address.");
    }
    // A ready sidecar doesn't guarantee that the workspace will respond.
    // Keep recovery available until the new document actually takes over.
    offerOptionsIfSlow();
    byId("recovery").hidden = true;
    root.dataset.state = "ready";
    progress(4);
    // Only this first navigation carries the marker. Back and Forward
    // must never revisit the bootstrap, or overwrite the saved theme.
    url.searchParams.set("theme", theme);
    url.hash = "jarvis-launch";
    location.replace(url.href);
    opening = true;
  }

  function onEvent({ payload }) {
    if (opening || !payload) return;
    if (payload.kind === "starting") start();
    if (payload.kind === "progress") progress(stages[payload.stage]);
    if (payload.kind === "ready") void snapshot().catch(error => showOptions(String(error)));
    if (payload.kind === "failed") showOptions(payload.message);
    if (payload.kind === "crashed" && !payload.will_restart) {
      showOptions(zh ? "本地服务意外停止。" : "The local service stopped unexpectedly.");
    }
  }

  async function restart(changeDatabase) {
    const field = byId("db");
    const url = field.value.trim();
    if (changeDatabase && !url) {
      field.focus();
      detail.textContent = zh ? "请先填写连接地址。" : "Enter a connection string first.";
      return;
    }
    const retryNavigation = opening;
    if (retryNavigation) window.stop();
    opening = false;
    start();
    try {
      if (changeDatabase) {
        field.value = "";
        await invoke("set_database_url", { url });
      } else if (!dev && !retryNavigation) {
        await invoke("restart_server");
      }
      await snapshot();
    } catch (error) { showOptions(String(error)); }
  }
  byId("retry").addEventListener("click", () => restart(false));
  window.addEventListener("pagehide", () => clearTimeout(slow), { once: true });
  byId("save").addEventListener("click", () => restart(true));
  byId("trouble").addEventListener("click", () => {
    showOptions("", true);
    byId("retry").focus();
  });
  byId("reveal").addEventListener("click", async () => {
    try { await invoke("open_data_dir"); }
    catch (error) { detail.textContent = String(error); }
  });
  byId("logs").addEventListener("click", async () => {
    try {
      const info = await invoke("desktop_info");
      const lines = await invoke("recent_logs", { limit: 60 });
      await navigator.clipboard.writeText(JSON.stringify(info, null, 2) + "\n\n" + (lines || []).join("\n"));
      detail.textContent = zh ? "已复制诊断信息。" : "Diagnostics copied.";
    } catch (error) { detail.textContent = String(error); }
  });

  start();
  requestAnimationFrame(() => requestAnimationFrame(() => { root.dataset.painted = "1"; }));
  if (!bridge) {
    showOptions(zh ? "无法连接到桌面应用。" : "The native bridge is unavailable.");
    return;
  }
  // A refused event subscription should not prevent launch. The status
  // command gives the same result and knows the exact verified loopback port.
  async function listen() {
    await invoke("plugin:event|listen", {
      event: "sidecar://event", target: { kind: "Any" }, handler: bridge.transformCallback(onEvent),
    });
  }
  listen().then(snapshot, async () => {
    do {
      await snapshot();
      if (opening || root.dataset.state === "failed") return;
      await new Promise(resolve => setTimeout(resolve, 300));
    } while (!opening);
  }).catch(error => showOptions(String(error)));
})();
