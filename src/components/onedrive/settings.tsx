"use client";
import { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  Cloud,
  Copy,
  ExternalLink,
  LockKeyhole,
  RefreshCw,
} from "lucide-react";
import { changed, command, type Status } from "./client";
import styles from "./settings.module.css";

const errors: Record<string, [string, string]> = {
  access: [
    "此工作区仅允许本机所有者设置同步。",
    "Only the local workspace owner can enable sync.",
  ],
  draft: [
    "本机还有未保存的编辑，请等页面保存后重试。",
    "Some local edits are still unsaved. Retry once the page is saved.",
  ],
  disabled: [
    "请在桌面版中使用本地储存。",
    "Open the desktop app using local storage.",
  ],
  folder: [
    "无法访问 OneDrive 目录，请确认已登录并允许 Jarvis 访问。",
    "Check that OneDrive is signed in and Jarvis has file access.",
  ],
  changed: [
    "OneDrive 上的内容已更新，请重新核对后再合并。",
    "Changes arrived in OneDrive. Preview again before merging.",
  ],
  missing: [
    "未找到此工作区。请检查账号、连接方式和恢复码，或等待 OneDrive 下载完成。",
    "Workspace not found. Check the account, connection and recovery code, or wait for OneDrive to download.",
  ],
  incomplete: [
    "缺少部分同步文件。正在等待 OneDrive，已保留本机内容。",
    "Some files have not arrived yet. Local data is intact.",
  ],
  collision: [
    "检测到同名文件或重复记录，已停止写入。请检查 OneDrive 冲突副本。",
    "A file or record already exists. Check OneDrive for conflicting copies.",
  ],
  history: [
    "云端版本发生回退，请检查 OneDrive 版本历史。",
    "Remote history changed. Check OneDrive version history.",
  ],
  key: ["请检查完整的恢复码。", "Check the recovery code."],
  locked: [
    "无法打开本机同步配置。请保留恢复码并检查本机密钥。",
    "Cannot open local settings. Keep your recovery code and check this device’s keys.",
  ],
  invalid: ["恢复码或页面格式不正确。", "Invalid recovery code or page data."],
  auth: [
    "请重新登录微软账号，允许 Jarvis 访问应用文件夹。",
    "Sign in again and allow access to the app folder.",
  ],
  account: [
    "账号与原工作区不一致，请使用原账号。",
    "Use the original OneDrive account.",
  ],
  client: [
    "请填写有效的应用 ID 并启用公共客户端登录。",
    "Check the application ID and enable public client flows.",
  ],
  expired: [
    "登录码已过期，请重新登录。",
    "The login code expired. Sign in again.",
  ],
  network: [
    "暂时连接失败。请检查网络后重试。",
    "Couldn’t connect. Check your network and retry.",
  ],
  quota: [
    "储存空间不足，释放空间后点「立即同步」。",
    "Free up storage and sync again.",
  ],
  limit: [
    "微软暂时限制了请求，稍后会自动重试。",
    "Microsoft throttled the request. Jarvis will retry.",
  ],
  busy: [
    "同步期间内容有更新，稍后会自动重试。",
    "Changes arrived during sync. Jarvis will retry.",
  ],
  damaged: [
    "文件校验失败。已停止应用此版本，请检查恢复码和文件完整性。",
    "Verification failed. Check the recovery code and files.",
  ],
  attachment: [
    "部分本机附件缺失或无法读取。请先恢复原文件。",
    "An attachment is missing or unreadable. Restore the original file.",
  ],
  database: [
    "无法完成本地事务。请检查数据库，稍后再试。",
    "Couldn’t finish the local transaction. Check the database.",
  ],
  relation: [
    "页面关系有冲突。请检查父页面和数据库记录后重试。",
    "Check the page hierarchy and associated database rows.",
  ],
  large: [
    "同步内容超过单批大小限制。",
    "The sync batch exceeds the size limit.",
  ],
};
function newKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return (
    "J1-" +
    btoa(String.fromCharCode(...bytes))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replace(/=+$/, "")
  );
}
export default function OneDriveSettings({
  workspaceId,
  locale,
}: {
  workspaceId: string;
  locale: string;
}) {
  const zh = locale.startsWith("zh");
  const t = (cn: string, en: string) => (zh ? cn : en);
  const [state, set] = useState<Status>({});
  const [mounts, accounts] = useState<string[] | null>(null);
  const [mount, select] = useState("");
  const [client, identify] = useState("");
  const [linked, authorized] = useState(false);
  const [auth, challenge] = useState<Status>();
  const [step, setup] = useState<"new" | "join" | null>(null);
  const [key, change] = useState("");
  const [preview, inspect] = useState<Status["preview"]>();
  const [confirmed, confirm] = useState(false);
  const [copied, copy] = useState(false);
  const [leave, disconnect] = useState(false);
  const [choices, choose] = useState<Record<string, string>>({});
  const [action, waiting] = useState("");
  const [error, fail] = useState("");
  const running = useRef(false);
  const busy = !!action || !!state.busy;
  const connected = state.linked;
  const graph = connected ? state.drive === "graph" : !mount;
  const conflicts = state.conflicts ?? [];
  const issue = error || state.problem;
  const reauth =
    connected && graph && ["auth", "account"].includes(state.problem ?? "");
  const message = issue ? (errors[issue] ?? errors.network)[zh ? 0 : 1] : "";
  useEffect(() => {
    let active = true;
    function observe(event: Event) {
      const d = (event as CustomEvent).detail;
      if (d.workspaceId === workspaceId) {
        set(d.state);
        if (!d.state.issue) fail("");
      }
    }
    window.addEventListener(changed, observe);
    void command(workspaceId, "accounts").then((s) => {
      if (!active) return;
      accounts(s.mounts ?? []);
      select(s.mount ?? s.mounts?.[0] ?? "");
      if (s.issue) fail(s.issue);
      else set(s);
    });
    return () => {
      active = false;
      window.removeEventListener(changed, observe);
    };
  }, [workspaceId]);
  useEffect(() => {
    if (!busy) return;
    let active = true;
    const timer = window.setInterval(async () => {
      const s = await command(workspaceId, "status");
      if (active && !s.issue) set(s);
    }, 1600);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [busy, workspaceId]);
  useEffect(() => {
    if (!auth?.code) return;
    let active = true;
    const timer = window.setTimeout(
      async () => {
        const s = await command(workspaceId, "poll");
        if (!active) return;
        if (s.waiting) {
          challenge({ ...auth, interval: s.interval });
          return;
        }
        challenge(undefined);
        if (!s.authorized) {
          fail(s.issue ?? "auth");
          return;
        }
        authorized(true);
        fail("");
        if (connected) await command(workspaceId, "check");
      },
      (auth.interval ?? 5000) + 100,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [auth, workspaceId, connected]);
  function reset() {
    setup(null);
    inspect(undefined);
    change("");
    confirm(false);
    copy(false);
    disconnect(false);
    choose({});
    fail("");
  }
  async function run(name: string, args: Record<string, unknown> = {}) {
    if (running.current) return;
    running.current = true;
    waiting(name);
    fail("");
    try {
      const s = await command(workspaceId, name, args);
      if (s.preview) inspect(s.preview);
      if (s.issue === "auth" && graph && !s.linked) {
        authorized(false);
        reset();
      }
      if (s.issue === "changed") {
        inspect(undefined);
        confirm(false);
      }
      if (s.code) challenge(s);
      if (s.issue) fail(s.issue);
      if (
        (s.linked && name === "connect") ||
        (s.linked === false && name === "disconnect")
      ) {
        reset();
        authorized(false);
      }
      if (!s.issue && name === "check" && !s.conflicts?.length) choose({});
    } finally {
      running.current = false;
      waiting("");
    }
  }
  const progress = state.progress;
  const label = busy
    ? t("正在同步…", "Syncing…")
    : state.paused
      ? t("已暂停", "Paused")
      : conflicts.length
        ? t("需要处理冲突", "Review conflicts")
        : issue
          ? t("同步未完成", "Sync incomplete")
          : state.at
            ? graph
              ? t("云端已确认", "Confirmed by OneDrive")
              : t("已写入同步目录", "Saved to OneDrive folder")
            : t("等待首次同步", "Waiting for first sync");
  return (
    <div className={styles.pane}>
      <div className="settings-intro">
        <h1>{t("OneDrive 同步", "OneDrive sync")}</h1>
        <p>
          {t(
            "在这台电脑上离线编辑，联网后同步当前工作区。",
            "Edit offline on this computer and sync this workspace when connected.",
          )}
        </p>
      </div>
      <section className="settings-section">
        <h2>{t("连接", "Connection")}</h2>
        <div className={styles.row}>
          <Cloud
            aria-hidden
            size={25}
            className={styles.cloud}
            fill="currentColor"
          />
          <div className={styles.grow}>
            <strong>OneDrive</strong>
            <small>
              {mounts === null
                ? t("正在检查…", "Checking…")
                : connected
                  ? state.mount || "Microsoft Graph"
                  : t(
                      "选择这台电脑上的同步目录，或直接连接微软账号。",
                      "Use a OneDrive folder on this computer or connect a Microsoft account.",
                    )}
            </small>
          </div>
          {!connected && mounts && (
            <div className={styles.select}>
              <select
                aria-label={t("连接方式", "Connection")}
                value={mount}
                disabled={!!step || !!auth || busy}
                onChange={(e) => {
                  select(e.target.value);
                  fail("");
                  authorized(false);
                }}
              >
                {mounts.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
                <option value="">{t("微软账号", "Microsoft account")}</option>
              </select>
              <ChevronDown size={14} />
            </div>
          )}
          {connected && (
            <span role="status" className={styles.status}>
              {busy ? (
                <RefreshCw size={14} className={styles.spin} />
              ) : state.at && !issue && !conflicts.length && !state.paused ? (
                <Check size={16} />
              ) : null}
              {label}
            </span>
          )}
        </div>
        {mounts && graph && (!connected || reauth) && (
          <div className={styles.detail}>
            {!mounts.length && !connected && (
              <p>
                {t(
                  "未发现本机 OneDrive 目录。若已安装 OneDrive，请先登录并重开设置。",
                  "No OneDrive folder found. Sign in to the OneDrive desktop app and reopen settings.",
                )}
              </p>
            )}
            {linked && !reauth ? (
              <strong>
                {t("微软账号已授权", "Microsoft account connected")}
              </strong>
            ) : auth?.code ? (
              <>
                <p>
                  {t(
                    "在微软登录页输入以下一次性代码。只授权你自己注册的应用。",
                    "Enter this code on Microsoft’s sign-in page. Only approve your own app.",
                  )}
                </p>
                <div className={styles.row}>
                  <code>{auth.code}</code>
                  <a
                    target="_blank"
                    rel="noopener noreferrer"
                    href="https://microsoft.com/devicelogin"
                  >
                    {t("打开登录页", "Sign in")} <ExternalLink size={13} />
                  </a>
                  <button onClick={() => challenge(undefined)}>
                    {t("取消", "Cancel")}
                  </button>
                </div>
              </>
            ) : (
              <>
                <p>
                  {t(
                    "直接连接需要 Microsoft Entra 应用 ID。仅请求应用文件夹与离线访问权限。",
                    "Direct sync needs an Entra application ID. Only app folder and offline access are requested.",
                  )}
                </p>
                <div className={styles.row}>
                  <input
                    className={styles.grow}
                    aria-label={t("应用 ID", "Application ID")}
                    placeholder={t(
                      "应用程序（客户端）ID",
                      "Application (client) ID",
                    )}
                    value={client}
                    onChange={(e) => identify(e.target.value)}
                    spellCheck={false}
                  />
                  <button
                    disabled={!client.trim() || busy}
                    onClick={() => run("authorize", { client: client.trim() })}
                  >
                    {t("登录微软账号", "Sign in with Microsoft")}
                  </button>
                </div>
                <details>
                  <summary>
                    {t("如何获取应用 ID", "How to get an application ID")}
                  </summary>
                  <p>
                    {t(
                      "在 Microsoft Entra 中注册支持此账号的应用，启用「允许公共客户端流」，添加 Microsoft Graph 委托权限 Files.ReadWrite.AppFolder。每台设备使用相同 ID，无需客户端密码。",
                      "Register an app for this account in Entra. Enable public client flows and add the delegated Files.ReadWrite.AppFolder permission. Use the same ID on all devices. No client secret is needed.",
                    )}{" "}
                    <a
                      href="https://entra.microsoft.com/"
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Microsoft Entra ↗
                    </a>
                  </p>
                </details>
              </>
            )}
          </div>
        )}
        {mounts && !connected && (!graph || linked) && !step && (
          <div className={styles.actions}>
            <button
              className={styles.primary}
              disabled={busy}
              onClick={() => {
                reset();
                change(newKey());
                setup("new");
              }}
            >
              {t("开始同步", "Set up sync")}
            </button>
            <button
              disabled={busy}
              onClick={() => {
                reset();
                setup("join");
              }}
            >
              {t("连接已有工作区", "Join existing workspace")}
            </button>
          </div>
        )}
        {step && !connected && (
          <div className={styles.detail}>
            <strong>
              {step === "new"
                ? t("保存恢复码", "Save your recovery code")
                : t("输入恢复码", "Enter recovery code")}
            </strong>
            <p>
              {step === "new"
                ? t(
                    "新设备和恢复资料时需要这串代码。请存入密码管理器，丢失后无法从 OneDrive 找回。",
                    "Store this in a password manager. You’ll need it on other devices. OneDrive can’t recover it.",
                  )
                : t(
                    "请选择原来的账号和连接方式。现有笔记会和远端工作区合并，冲突需要手动处理。",
                    "Use the original account and connection. Your local notes will merge with the remote workspace. Review conflicts manually.",
                  )}
            </p>
            <div className={styles.row}>
              <input
                className={styles.grow}
                aria-label={t("恢复码", "Recovery code")}
                type={step === "join" ? "password" : "text"}
                readOnly={step === "new"}
                value={key}
                onFocus={(e) => e.currentTarget.select()}
                disabled={busy}
                onChange={(e) => {
                  change(e.target.value.trim());
                  inspect(undefined);
                  confirm(false);
                  fail("");
                }}
                placeholder="J1-…"
                spellCheck={false}
                autoComplete="off"
              />
              {step === "new" && (
                <button
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(key);
                      copy(true);
                    } catch {
                      copy(false);
                    }
                  }}
                >
                  {copied ? <Check size={14} /> : <Copy size={14} />}
                  {copied ? t("已复制", "Copied") : t("复制", "Copy")}
                </button>
              )}
            </div>
            {step === "join" && !preview && (
              <div className={styles.actions}>
                <button
                  type="button"
                  disabled={busy || !/^J1-[\w-]{43}$/.test(key)}
                  onClick={() =>
                    run("preview", {
                      mount: mount || undefined,
                      recovery: key,
                      create: false,
                    })
                  }
                >
                  {t("查看工作区", "Preview workspace")}
                </button>
              </div>
            )}
            {step === "join" && preview && (
              <div role="status">
                <p>
                  {t("这台电脑", "This computer")} · {preview.localName} ·{" "}
                  {preview.localPages} {t("个页面", "pages")}
                </p>
                <p>
                  OneDrive ·{" "}
                  {preview.remoteName || t("已有工作区", "Existing workspace")}{" "}
                  · {preview.remotePages} {t("个页面", "pages")} ·{" "}
                  {preview.remoteFiles} {t("个附件", "files")}
                </p>
                <p>
                  {t("最近写入的版本", "Last published version")} ·{" "}
                  {new Date(preview.remoteAt).toLocaleString(
                    zh ? "zh-CN" : "en-US",
                  )}
                </p>
              </div>
            )}
            <label>
              <input
                type="checkbox"
                disabled={busy || (step === "join" && !preview)}
                checked={confirmed}
                onChange={(e) => confirm(e.target.checked)}
              />
              {step === "new"
                ? t(
                    "已单独保存恢复码，允许将此工作区加密同步到所选 OneDrive。",
                    "I saved the code and want to sync this encrypted workspace to OneDrive.",
                  )
                : t(
                    "允许合并，并将本机内容同步到该工作区。",
                    "Merge and sync my local content to this workspace.",
                  )}
            </label>
            <div className={styles.actions}>
              <button
                className={styles.primary}
                disabled={busy || !confirmed || !/^J1-[\w-]{43}$/.test(key)}
                onClick={() =>
                  run("connect", {
                    mount: mount || undefined,
                    recovery: key,
                    create: step === "new",
                    previewToken: preview?.token,
                  })
                }
              >
                {step === "new"
                  ? t("启用同步", "Enable sync")
                  : t("合并并同步", "Merge and sync")}
              </button>
              <button disabled={busy} onClick={reset}>
                {t("取消", "Cancel")}
              </button>
            </div>
          </div>
        )}
        {connected && (
          <>
            <div className={styles.detail}>
              {progress && busy && (
                <p role="status">
                  {progress[0] === "files"
                    ? t("正在核对附件", "Checking files")
                    : progress[0] === "pages"
                      ? t("正在同步页面", "Syncing pages")
                      : t("正在比对版本", "Comparing versions")}
                  {progress[2] > 0
                    ? " · " + progress[1] + " / " + progress[2]
                    : ""}
                </p>
              )}
              {state.at && (
                <p>
                  {t("上次检查", "Last checked")}{" "}
                  {new Date(state.at).toLocaleString(zh ? "zh-CN" : "en-US")} ·{" "}
                  {state.pages} {t("个页面", "pages")} · {state.files}{" "}
                  {t("个附件", "files")} · {state.devices}{" "}
                  {t("台设备", "devices")}
                </p>
              )}
              {!graph && (
                <p>
                  {t(
                    "上传和下载由 OneDrive 客户端完成。切换设备前，请确认 OneDrive 已完成同步。",
                    "The OneDrive app handles transfers. Check its sync icon before switching devices.",
                  )}
                </p>
              )}
            </div>
            <div className={styles.actions}>
              {!state.paused && !conflicts.length && (
                <button
                  className={styles.primary}
                  disabled={busy || !!auth}
                  onClick={() => run("check")}
                >
                  {t("立即同步", "Sync now")}
                </button>
              )}
              <button
                disabled={busy}
                onClick={() => run(state.paused ? "resume" : "pause")}
              >
                {state.paused
                  ? t("继续同步", "Resume sync")
                  : t("暂停同步", "Pause sync")}
              </button>
              {!leave && (
                <button
                  className={styles.plain}
                  disabled={busy}
                  onClick={() => disconnect(true)}
                >
                  {t("断开连接", "Disconnect")}
                </button>
              )}
            </div>
            {leave && (
              <div className={styles.detail}>
                <p>
                  {t(
                    "本机笔记和 OneDrive 文件都会保留。重新连接需要恢复码。",
                    "Local and OneDrive copies will remain. You need the recovery code to reconnect.",
                  )}
                </p>
                <div className={styles.actions}>
                  <button onClick={() => disconnect(false)}>
                    {t("取消", "Cancel")}
                  </button>
                  <button
                    className={styles.danger}
                    disabled={busy}
                    onClick={() => run("disconnect")}
                  >
                    {t("确认断开", "Confirm disconnect")}
                  </button>
                </div>
              </div>
            )}
          </>
        )}
        {message && (
          <p className={styles.danger} role="alert">
            {message}
          </p>
        )}
      </section>
      {conflicts.length > 0 && (
        <section className="settings-section">
          <h2>{t("选择要保留的版本", "Choose a version to keep")}</h2>
          {conflicts.map((c) => (
            <div key={c.token} className={styles.detail}>
              <strong>{c.title}</strong>
              {(["local", "remote"] as const).map((side) => (
                <label key={side}>
                  <input
                    type="radio"
                    name={c.token}
                    checked={choices[c.token] === side}
                    onChange={() => choose({ ...choices, [c.token]: side })}
                  />
                  {side === "local" ? t("本机", "This computer") : "OneDrive"} ·{" "}
                  {(side === "local" ? c.left : c.right) ??
                    t("已删除", "Deleted")}
                </label>
              ))}
            </div>
          ))}
          <button
            disabled={
              busy || state.paused || conflicts.some((c) => !choices[c.token])
            }
            className={styles.primary}
            onClick={() => run("check", { choices })}
          >
            {t("应用选择并同步", "Apply and sync")}
          </button>
        </section>
      )}
      <section className="settings-section">
        <h2>{t("同步内容", "What syncs")}</h2>
        <div className={styles.row}>
          <div>
            <strong>
              {t("页面、数据库和附件", "Pages, databases and attachments")}
            </strong>
            <small>
              {t(
                "包括收藏、批注、X 帖子和页面内的会议转写。",
                "Includes favorites, comments, X posts and transcripts saved in pages.",
              )}
            </small>
          </div>
        </div>
        <div className={styles.row}>
          <div>
            <strong>{t("仅保存在本机", "Only on this device")}</strong>
            <small>
              {t(
                "聊天记录、Codex 登录凭据、运行中的任务和设备设置。",
                "Chat history, Codex credentials, running tasks and device preferences.",
              )}
            </small>
          </div>
        </div>
        <p className={styles.note}>
          <LockKeyhole size={14} aria-hidden />
          {t(
            "内容在设备上加密后再写入 OneDrive。请妥善保管恢复码。",
            "Content is encrypted before it reaches OneDrive. Keep your recovery code safe.",
          )}
        </p>
      </section>
    </div>
  );
}
