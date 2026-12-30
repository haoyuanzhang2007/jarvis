"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ChevronRight, RefreshCw, SquareTerminal } from "lucide-react";
import { toast } from "sonner";
import { setCodexAction } from "@/server/actions/codex";
import type { AiProviderSummary } from "@/server/actions/ai-settings";
import {
  CODEX_DEFAULT_MODEL,
  CODEX_EFFORTS,
  effortLabels,
  isEffort,
} from "@/lib/codex-model";
import { AgentRecovery } from "./agent-recovery";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  CodexChoice,
  DecisionBadge,
  useSuggestedDecision,
  useCodexStatus,
} from "./codex-choice";
import {
  samePolicy,
  availablePolicy,
  policyIssues,
  baseModel,
  defaultPolicy,
  routeTasks,
  taskNames,
  routeLevels,
  levelNames,
  suggestLevels,
  reviewCandidate,
  choiceName,
  type RoutingPolicy,
} from "@/lib/codex-routing";

import { Quota, ResetCredits } from "./codex-quota";
export function CodexSettings({
  workspaceId,
  locale,
  summary,
  expanded,
  toggle,
}: {
  workspaceId: string;
  locale: string;
  summary: AiProviderSummary;
  expanded: boolean;
  toggle: () => void;
}) {
  const zh = locale.startsWith("zh");
  const router = useRouter();
  const configured = summary.provider === "codex";
  const connected = configured && summary.enabled;

  const language = zh ? 1 : 0;
  const initial =
    summary.routing ??
    defaultPolicy(configured ? summary.model : CODEX_DEFAULT_MODEL);
  const [draft, setDraft] = useState<RoutingPolicy | null>(null);
  const policy = draft ?? initial;
  const { status, error, loading, refresh, refreshes } = useCodexStatus(
    workspaceId,
    zh,
  );
  const [saving, startSave] = useTransition();
  const [saveError, setSaveError] = useState("");
  const [example, setExample] = useState("");
  const models = status?.models ?? [];
  const fast = models
    .map((m) => ({
      ...m,
      efforts: m.efforts.filter((e) => e === "low" || e === "minimal"),
    }))
    .filter((m) => !!m.efforts.length);
  const suggestion = suggestLevels(models, baseModel(policy));
  const supported = availablePolicy(policy, models);
  const issue = status && models.length ? policyIssues(policy,models) : undefined;
  const dirty = !!draft && !samePolicy(draft,initial);
  const usesAuto =
    policy.primary === "auto" || Object.values(policy.tasks).includes("auto");
  const preview = useSuggestedDecision(policy, {
    prompt: example,
    characters: example.length,
  });
  const update = (change: Partial<RoutingPolicy>) => {
    setSaveError("");
    setDraft({ ...policy, ...change });
  };
  const reset = () => {
    setDraft(null);
    setSaveError("");
  };
  const save = (enabled: boolean) =>
    startSave(async () => {
      try {
        const result = await setCodexAction(
          workspaceId,
          baseModel(policy),
          enabled,
          policy,
        );
        if (!result.ok) return setSaveError(result.error);
        setSaveError("");
        if(enabled)setDraft(null);
        toast.success(
          !enabled
            ? zh
              ? "已断开 Codex"
              : "Codex disconnected"
            : connected
              ? zh
                ? "已保存模型设置"
                : "Model settings saved"
              : zh
                ? "已连接 Codex"
                : "Codex connected",
        );
        router.refresh();
      } catch {
        setSaveError(zh ? "未能保存设置。" : "Could not save this setting.");
      }
    });
  const common = { zh, models, disabled: !models.length || saving };
  return (
    <section className="codex-settings" aria-label="Codex">
      <div className="codex-setting-row" data-setting="codex">
        <div className="flex min-w-0 items-center gap-2">
          <SquareTerminal className="size-[18px] shrink-0" aria-hidden />
          <span className="font-medium">Codex</span>
          <span
            className="codex-connection"
            data-on={(!!status && connected) || undefined}
            role="status"
          >
            {loading
              ? zh
                ? "正在检查…"
                : "Checking…"
              : error
                ? zh
                  ? "连接异常"
                  : "Unavailable"
                : connected
                  ? zh
                    ? "已连接"
                    : "Connected"
                  : zh
                    ? "已登录 ChatGPT"
                    : "Signed in with ChatGPT"}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="icon"
            aria-label={zh ? "刷新模型与额度" : "Refresh models and limits"}
            disabled={loading || saving}
            onClick={refresh}
          >
            <RefreshCw className={loading ? "size-4 animate-spin" : "size-4"} />
          </Button>
          {connected ? (
            <Button
              variant="secondary"
              size="sm"
              disabled={saving}
              onClick={() => save(false)}
            >
              {zh ? "断开连接" : "Disconnect"}
            </Button>
          ) : (
            <Button
              size="sm"
              disabled={!supported || loading}
              loading={saving}
              onClick={() => save(true)}
            >
              {zh ? "使用 Codex" : "Use Codex"}
            </Button>
          )}
        </div>
      </div>
      <p>
        {zh
          ? "通过这台电脑的 ChatGPT 登录使用 Codex 额度。请求由 OpenAI 处理，登录凭据保留在 Codex。"
          : "Uses your Codex allowance through ChatGPT on this computer. OpenAI processes requests. Your login stays in Codex."}
      </p>
      {summary.hasKey && !configured && (
        <p>
          {zh
            ? "连接后将替换原有提供商和已保存的密钥。"
            : "Connecting replaces the current provider and its saved API key."}
        </p>
      )}
      {configured && summary.endpointError && (
        <p role="alert">
          {zh ? "已保存的模型设置不完整或版本不兼容。请选择可用模型，核对任务分配后重新连接 Codex。" : summary.endpointError}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {status && !status.available && (
        <p role="alert">
          {zh
            ? "本期额度已用完。请等待额度重置。"
            : "Usage limit reached. Wait for your next reset."}
        </p>
      )}
      {status && (status.windows.length > 0 || status.resetCredits) && (
        <div className="codex-limits">
          <h3>{zh ? "Codex 可用额度" : "Codex limits"}</h3>
          {status.windows.map((w, i) => (
            <Quota key={i} window={w} zh={zh} />
          ))}
          <ResetCredits value={status.resetCredits} zh={zh} />
        </div>
      )}
      {issue?.primary&&<p className="ai-model-issue" role="alert">
        {zh?"默认模型或强度已不可用。请选择可用的模型。":"Your default model or effort is unavailable. Choose another model."}
      </p>}
      <div className="codex-setting-row ai-primary" data-setting="primary">
        <div>
          <h3>{zh ? "默认模型" : "Default model"}</h3>
          <p>
            {zh
              ? "对未单独设置的任务生效。"
              : "Applies to tasks without an override."}
          </p>
        </div>
        <CodexChoice
          {...common}
          label={zh ? "默认模型" : "Default model"}
          value={policy.primary}
          onChange={(v) => v && update({ primary: v })}
        />
      </div>
      <div className="ai-section-heading codex-setting-row" data-setting="tasks">
        <h3>{zh ? "按任务选择" : "Models by task"}</h3>
        {!!Object.keys(policy.tasks).length && (
          <button
            type="button"
            className="ai-subtle-action focus-ring"
            disabled={saving}
            onClick={() => update({ tasks: {} })}
          >
            {zh ? "全部恢复默认" : "Reset all to default"}
          </button>
        )}
      </div>
      <p>
        {zh
          ? "聊天会识别任务类型。本次手选的模型优先。"
          : "Chat detects the task. A model selected in chat takes priority for one reply."}
      </p>
      {!!issue?.tasks.length&&<p className="ai-model-issue" role="alert">
        {zh?"请重新选择以下任务的模型":"Choose available models for these tasks"} · {issue.tasks.map(k=>taskNames[k][language]).join(zh?"、":", ")}
      </p>}
      {routeTasks.map((task) => (
        <div className="codex-setting-row ai-route-row" data-setting={"task-"+task} key={task}>
          <span>{taskNames[task][language]}</span>
          <CodexChoice
            {...common}
            label={taskNames[task][language]}
            inherit={zh ? "跟随默认" : "Default"}
            value={policy.tasks[task] ?? null}
            onChange={(choice) => {
              const tasks = { ...policy.tasks };
              if (choice) tasks[task] = choice;
              else delete tasks[task];
              update({ tasks });
            }}
          />
        </div>
      ))}
      <div className="ai-section-heading codex-setting-row" data-setting="auto">
        <h3>Auto</h3>
        <button
          type="button"
          className="ai-subtle-action focus-ring"
          disabled={!suggestion || saving}
          onClick={() => suggestion && update({ levels: suggestion })}
        >
          {zh ? "填入推荐组合" : "Suggest models"}
        </button>
      </div>
      <p>
        {zh
          ? "本机分类器根据提示词、来源数量和任务规模选择档位。更改模型组合无需重新训练。"
          : "The on-device classifier uses your prompt, source count and task size. Switch models without retraining."}
        {!usesAuto &&
          " " +
            (zh ? "当前没有任务启用 Auto。" : "No tasks are using Auto yet.")}
      </p>
      {!!issue?.levels.length&&<p role="alert" className="ai-model-issue">
        {zh?"以下档位的模型或强度已不可用，可用推荐组合更新。":"Choose a new model or use Suggest models to replace unavailable choices."} {issue.levels.map(k=>levelNames[k][language]).join(zh?"、":", ")}
      </p>}
      {routeLevels.map((level) => (
        <div className="codex-setting-row ai-route-row" key={level}>
          <span>{levelNames[level][language]}</span>
          <CodexChoice
            {...common}
            allowAuto={false}
            label={"Auto · " + levelNames[level][language]}
            value={policy.levels[level]}
            onChange={(v) =>
              v &&
              v !== "auto" &&
              update({ levels: { ...policy.levels, [level]: v } })
            }
          />
        </div>
      ))}
      {issue?.limit&&<p className="ai-model-issue" role="alert">{zh?"部分模型不支持当前 Auto 强度上限。":"Some models do not support this Auto effort limit."}</p>}
      <label className="codex-setting-row ai-route-row">
        <span>{zh ? "Auto 推理强度上限" : "Auto effort limit"}</span>
        <select
          value={policy.ceiling}
          disabled={saving}
          onChange={(event) => {
            const ceiling = event.currentTarget.value;
            if (isEffort(ceiling)) update({ ceiling });
          }}
        >
          {CODEX_EFFORTS.filter(
            (e) =>
              e === policy.ceiling || models.some((m) => m.efforts.includes(e)),
          ).map((e) => (
            <option
              key={e}
              value={e}
              disabled={
                !!status &&
                !availablePolicy(
                  {
                    ...policy,
                    tasks: {},
                    primary: "auto",
                    ceiling: e,
                    review: undefined,
                  },
                  models,
                )
              }
            >
              {effortLabels[e]}
            </option>
          ))}
        </select>
      </label>
      {issue?.review&&<p className="ai-model-issue" role="alert">{zh?"快速复核模型已不可用。":"The fast review model is unavailable."}</p>}
      <div className="codex-setting-row ai-review-switch" data-setting="review">
        <span>
          {zh ? "不确定时让快速模型复核" : "Ask a fast model when uncertain"}
        </span>
        <Switch
          size="sm"
          checked={!!policy.review}
          disabled={saving || (!policy.review && !fast.length)}
          aria-label={zh ? "快速模型复核" : "Fast model review"}
          onCheckedChange={(on) => {
            const next = { ...policy };
            if (on && fast.length) next.review = suggestLevels(fast)?.quick;
            else delete next.review;
            update(next);
          }}
        />
      </div>
      <p>
        {zh
          ? "仅在发送聊天消息后生效。会将首段提示词单独发给 Codex，额外使用一次额度。复核无法读取页面或调用工具，超时后沿用本机建议。"
          : "After you send, one extra Codex request can review the first paragraph of your prompt. It has no page access or tools. A timeout keeps the local choice."}
      </p>
      {policy.review && (
        <div className="codex-setting-row ai-route-row animate-fade">
          <span>{zh ? "复核模型" : "Review model"}</span>
          <CodexChoice
            {...common}
            models={fast}
            allowAuto={false}
            label={zh ? "复核模型" : "Review model"}
            value={policy.review}
            onChange={(choice) =>
              choice && choice !== "auto" && update({ review: choice })
            }
          />
        </div>
      )}
      <div className="ai-section-heading codex-setting-row" data-setting="trial">
        <h3>{zh ? "测试分配" : "Preview routing"}</h3>
        <span className="text-xs text-muted">
          {zh ? "仅本机 · 不使用额度" : "On device · No Codex usage"}
        </span>
      </div>
      <textarea
        className="ai-preview-input"
        rows={2}
        maxLength={6000}
        spellCheck={false}
        value={example}
        aria-label={zh ? "示例提示词" : "Sample prompt"}
        placeholder={
          zh
            ? "试试「对比三份会议纪要，找出矛盾」"
            : "Try “Compare two plans for conflicting milestones”"
        }
        onChange={(event) => setExample(event.currentTarget.value)}
      />
      {preview && (
        <div className="ai-preview-choice animate-fade" role="status">
          <span>
            {taskNames[preview.task][language]}
            {preview.level &&
              " · Auto · " + levelNames[preview.level][language]}
          </span>
          <DecisionBadge decision={preview} predicted zh={zh} />
          {reviewCandidate(policy, preview) && (
            <small>
              {zh ? "实际发送时会尝试复核" : "Review on send"} ·{" "}
              {choiceName(policy.review!)}
            </small>
          )}
        </div>
      )}
      {(saveError || dirty) && (
        <div className="ai-model-save">
          {saveError && <p role="alert">{saveError}</p>}
          {dirty && (
            <div className="codex-setting-row">
              <span>{zh ? "尚未保存模型设置" : "Unsaved model settings"}</span>
              <div className="flex gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={saving}
                  onClick={reset}
                >
                  {zh ? "取消" : "Cancel"}
                </Button>
                <Button
                  size="sm"
                  disabled={!supported || loading}
                  loading={saving}
                  onClick={() => save(true)}
                >
                  {connected
                    ? zh
                      ? "保存"
                      : "Save"
                    : zh
                      ? "使用 Codex"
                      : "Use Codex"}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
      <AgentRecovery
        key={workspaceId}
        workspaceId={workspaceId}
        locale={locale}
        refresh={refreshes}
      />
      <button
        type="button"
        className="codex-alternatives focus-ring"
        aria-expanded={expanded}
        onClick={toggle}
      >
        <ChevronRight aria-hidden className="size-4" />
        {zh ? "其他提供商" : "Other providers"}
      </button>
    </section>
  );
}
