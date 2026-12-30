import { ArrowUpRight, Check, ChevronDown, LoaderCircle, SquareTerminal } from "lucide-react";
import type { ChatModelInfo } from "@/lib/chat-model";
import { guidePolicy } from "@/lib/local-guide-codex";
import { baseModel, choiceName, type RoutingPolicy } from "@/lib/codex-routing";
import { codexStatusAction, setCodexAction } from "@/server/actions/codex";

export type Connection =
  | { state: "idle" | "checking" | "configured" | "unavailable" | "limit" | "failed" }
  | { state: "ready" | "saving"; policy: RoutingPolicy; auto: boolean }
  | { state: "enabled"; label: string };

export function CodexSetup({
  workspaceId,
  zh,
  model,
  connection,
  setConnection,
  settings,
}: {
  workspaceId: string;
  zh: boolean;
  model: ChatModelInfo;
  connection: Connection;
  setConnection: (value: Connection) => void;
  settings: () => void;
}) {
  const state = connection.state;
  const busy = state === "checking" || state === "saving";
  async function check() {
    setConnection({ state: "checking" });
    try {
      const result = await codexStatusAction(workspaceId);
      if (result.ok && !result.status.available) return setConnection({ state: "limit" });
      const policy = result.ok && guidePolicy(result.status.models);
      setConnection(policy ? { state: "ready", policy, auto: false } : { state: "unavailable" });
    } catch {
      setConnection({ state: "unavailable" });
    }
  }
  async function connect() {
    if (connection.state !== "ready") return;
    setConnection({ ...connection, state: "saving" });
    const policy = { ...connection.policy, ...(connection.auto && { primary: "auto" as const }) };
    try {
      const reply = await setCodexAction(workspaceId, baseModel(policy), true, policy, true);
      if (reply.ok) setConnection({ state: "enabled", label: choiceName(policy.primary) });
      else setConnection({ state: reply.error === "configured" ? "configured" : "failed" });
    } catch {
      setConnection({ state: "failed" });
    }
  }
  const ready = connection.state === "ready" || connection.state === "saving" ? connection : null;
  if (model.source !== "none" || state === "enabled" || state === "configured") {
    const label =
      connection.state === "enabled"
        ? connection.label
        : model.routing
          ? choiceName(model.routing.primary)
          : model.model;
    return (
      <div className="guide-connect" aria-live="polite">
        <strong>
          <Check />
          {state === "configured"
            ? zh
              ? "已保留原有配置"
              : "Existing settings preserved"
            : (zh ? "当前模型 · " : "Current model · ") + label}
        </strong>
        <button type="button" className="guide-link" onClick={settings}>
          {zh ? "打开 AI 设置，为不同任务选择模型" : "Open AI settings to assign models by task"}
          <ArrowUpRight />
        </button>
      </div>
    );
  }

  return (
    <div className="guide-connect" aria-live="polite" aria-busy={busy}>
      <div className="guide-connect-row">
        {ready && (
          <span className="guide-select">
            <select
              value={ready.auto ? "auto" : "light"}
              disabled={busy}
              aria-label={zh ? "默认模型" : "Default model"}
              onChange={(event) => setConnection({ ...ready, auto: event.target.value === "auto" })}
            >
              <option value="light">{choiceName(ready.policy.primary)}</option>
              <option value="auto">{zh ? "Auto · 自动分配" : "Auto · Route by task"}</option>
            </select>
            <ChevronDown aria-hidden />
          </span>
        )}
        <button type="button" className="guide-secondary" disabled={busy} onClick={ready ? connect : check}>
          {busy ? <LoaderCircle className="animate-spin" /> : !ready && <SquareTerminal />}
          {ready
            ? zh
              ? "启用"
              : "Enable"
            : busy
              ? zh
                ? "检查中…"
                : "Checking…"
              : state === "idle"
                ? zh
                  ? "检查本机 Codex"
                  : "Check local Codex"
                : zh
                  ? "重新检查"
                  : "Check again"}
        </button>
        {!ready && state === "idle" && <small>{zh ? "可选" : "Optional"}</small>}
        {!ready && !busy && state !== "idle" && (
          <button type="button" className="guide-link" onClick={settings}>
            {zh ? "AI 设置" : "AI settings"}
            <ArrowUpRight />
          </button>
        )}
      </div>
      <p>
        {state === "limit"
          ? zh
            ? "当前 Codex 额度暂不可用。你可以稍后再连接。"
            : "Codex usage is currently limited. You can connect later."
          : state === "unavailable"
            ? zh
              ? "未找到可用的 Light 模型。请在本机登录 Codex 后重试，或在 AI 设置中另选模型。"
              : "No Light model available. Sign in to Codex on this computer or choose a model in AI settings."
            : state === "failed"
              ? zh
                ? "未能启用。你可以重新检查，或稍后在设置里连接。"
                : "Couldn’t enable Codex. Try again or connect later in Settings."
              : ready?.auto
                ? zh
                  ? "Auto 按任务选择模型和推理强度，回复时会显示所用模型。"
                  : "Auto picks a model and effort per task. The reply shows the model used."
                : zh
                  ? "使用你的 Codex 额度。发起 AI 任务时，所需内容会发送给 OpenAI。"
                  : "Uses your Codex allowance. AI requests send relevant content to OpenAI."}
      </p>
    </div>
  );
}
