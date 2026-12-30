"use client";

import { useEffect, useState, type ReactNode } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Box,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import { AgentAvatar } from "./agent-avatar";
import { readCodexStatus } from "./read-codex-status";
import type { ExecutionTarget } from "./chat-execution-target";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  codexName,
  effortLabels,
  type CodexModel,
  type CodexStatus,
} from "@/lib/codex-model";
import {
  choiceName,
  encodeChoice,
  routeCodex,
  supportedChoice,
  routeExplanation,
  taskNames,
  levelNames,
  signalLabels,
  type CodexDecision,
  type ModelChoice,
  type RoutingPolicy,
  type TaskHint,
} from "@/lib/codex-routing";
import type { Prediction } from "@/lib/codex-classifier";

export function useCodexStatus(
  workspaceId: string,
  zh: boolean,
  active = true,
  target: ExecutionTarget = "local",
) {
  const [response, setResponse] = useState<{
    key: string;
    status?: CodexStatus;
    error?: string;
  } | null>(null);
  const [refreshes, setRefreshes] = useState(0);
  const key = workspaceId + ":" + target + ":" + refreshes;
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    let current = true;
    const timer = setTimeout(async () => {
      try {
        const result = await readCodexStatus(workspaceId, controller.signal, target);
        if (current)
          setResponse(
            result.ok
              ? { key, status: result.status }
              : { key, error: result.error },
          );
      } catch {
        if (current)
          setResponse({
            key,
            error: target === "cloud"
              ? zh ? "无法连接云 Agent，请检查 SSH 连接。" : "Could not reach Cloud Agent. Check the SSH connection."
              : zh ? "无法连接本机 Codex。" : "Could not connect to Codex on this computer.",
          });
      }
    }, 0);
    return () => {
      current = false;
      controller.abort();
      clearTimeout(timer);
    };
  }, [active, workspaceId, key, zh, target]);
  const loading = response?.key !== key;
  return {
    status: loading ? undefined : response?.status,
    error: loading ? undefined : response?.error,
    loading,
    refreshes,
    refresh: () => setRefreshes((n) => n + 1),
  };
}

export function hasModelSuggestions(policy: RoutingPolicy, manual?: ModelChoice | null) {
  return manual === "auto" || (!manual &&
    (policy.primary === "auto" || Object.keys(policy.tasks).length > 0));
}

/** Load parameters for an actual draft only. The chat can keep displaying
 * its last settled suggestion while the new prompt is being classified.
 * Settings always require a match to the exact text. Neither sends a model. */
export function useSuggestedDecision(
  policy: RoutingPolicy,
  hint: TaskHint,
  manual?: ModelChoice | null,
  draftKey?: string,
) {
  const prompt = hint.prompt?.trim() ?? "";
  const [result, setResult] = useState<{
    prompt: string;
    prediction: Prediction | undefined;
    draftKey?: string;
  }>();
  const enabled = !!prompt && !hint.task && hasModelSuggestions(policy, manual);
  if (result && (!enabled || result.draftKey !== draftKey)) setResult(undefined);
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    const timer = setTimeout(() => {
      import("@/lib/codex-classifier")
        .then(({ predictPrompt }) => {
          if (current) setResult({ prompt, draftKey, prediction: predictPrompt(prompt) });
        })
        .catch(() => {
          if (current) setResult({ prompt, draftKey, prediction: undefined });
        });
    }, 120);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [prompt, enabled, draftKey]);
  if (!prompt && !hint.task) return;
  if (enabled && (!result || result.draftKey !== draftKey || (!draftKey && result.prompt !== prompt))) return;
  const settled = enabled && result ? result.prompt : prompt;
  return routeCodex(
    policy,
    {
      ...hint,
      prompt: settled,
      ...(settled !== prompt ? { characters: settled.length } : {}),
      prediction: enabled ? result?.prediction : undefined,
    },
    manual,
  );
}

export function DecisionBadge({
  decision,
  zh,
  predicted = false,
  children,
}: {
  decision: CodexDecision;
  zh: boolean;
  predicted?: boolean;
  children?: ReactNode;
}) {
  const index = zh ? 1 : 0;
  const label = choiceName(decision);
  const origin =
    decision.origin === "turn"
      ? zh
        ? "本次指定"
        : "This request"
      : decision.origin === "task"
        ? zh
          ? "任务设置"
          : "Task setting"
        : zh
          ? "默认设置"
          : "Default setting";
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          className="ai-model-badge focus-ring"
          type="button"
          title={routeExplanation(decision, zh)}
        >
          <span>{children ?? label}</span>
          <ChevronDown aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="ai-model-detail"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <div>
          {predicted
            ? zh
              ? "本机建议"
              : "On-device suggestion"
            : zh
              ? "回复模型"
              : "Response model"}
        </div>
        <strong>{label}</strong>
        <p>
          {taskNames[decision.task][index]} · {origin}
        </p>
        {decision.level && <p>Auto · {levelNames[decision.level][index]}</p>}
        {!!decision.reasons.length && (
          <ul>
            {decision.reasons.map((key, i) => (
              <li key={i}>{signalLabels[key][index]}</li>
            ))}
          </ul>
        )}
        {decision.reviewedBy && (
          <p>
            {zh ? "复核模型" : "Review model"} ·{" "}
            {choiceName(decision.reviewedBy)}
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
}

type ModelMenuProps = {
  label: string;
  value: ModelChoice | null;
  onChange: (choice: ModelChoice | null) => void;
  models: CodexModel[];
  disabled?: boolean;
  allowAuto?: boolean;
  inherit?: string;
  zh: boolean;
  chat?: {
    target: ExecutionTarget;
    effective: ModelChoice;
    preview?: CodexDecision;
    onOpenChange: (open: boolean) => void;
    retry: () => void;
    loading: boolean;
    error?: string;
  };
};

export function CodexChoice({
  label,
  zh,
  models,
  value,
  onChange,
  allowAuto = true,
  inherit,
  chat,
  disabled,
}: ModelMenuProps) {
  const display = value ?? chat?.effective;
  const unavailable =
    !!display &&
    display !== "auto" &&
    models.length > 0 &&
    !supportedChoice(models, display);
  const caption = display ? choiceName(display) : inherit;
  const compact =
    display && display !== "auto"
      ? choiceName(display).replace(/^GPT-\d+(?:\.\d+)? (?=[A-Za-z])/, "")
      : caption;
  const checked = (target: ModelChoice | null) =>
    ((!target && !value) ||
      (target && value && encodeChoice(target) === encodeChoice(value))) && (
      <Check className="ms-auto size-4" aria-hidden />
    );
  const auto = allowAuto && (
    <DropdownMenuItem
      onSelect={() => onChange("auto")}
      className={chat ? "agent-auto-model" : undefined}
    >
      {chat ? <AgentAvatar /> : <Sparkles aria-hidden />}
      <span className="min-w-0">
        Auto
        <small>
          {zh
            ? "按任务分配模型和强度"
            : "Choose a model and effort by task"}
        </small>
      </span>
      {checked("auto")}
    </DropdownMenuItem>
  );
  const options = chat?.loading ? (
    <div className="ai-menu-note">
      {zh ? "正在读取 Codex 模型…" : "Loading Codex models…"}
    </div>
  ) : chat?.error ? (
    <>
      <div role="alert" className="ai-menu-note">
        {chat.error}
      </div>
      <DropdownMenuItem
        onSelect={(e) => {
          e.preventDefault();
          chat.retry();
        }}
      >
        <RefreshCw aria-hidden />
        {zh ? "重试" : "Retry"}
      </DropdownMenuItem>
    </>
  ) : chat && !models.length ? (
    <div className="ai-menu-note">
      {zh ? "未发现可用模型" : "No models available"}
    </div>
  ) : (
    models.map((model) => (
      <DropdownMenuSub key={model.id}>
        <DropdownMenuSubTrigger textValue={codexName(model.id)}>
          {chat && <Box aria-hidden />}
          <span className="flex-1 truncate">{codexName(model.id)}</span>
          {display &&
            display !== "auto" &&
            display.model === model.id && (
              <small>{effortLabels[display.effort]}</small>
            )}
          <ChevronRight aria-hidden />
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="ai-choice-menu">
          <DropdownMenuLabel>
            {zh ? "推理强度" : "Reasoning effort"}
          </DropdownMenuLabel>
          {model.efforts.map((effort) => {
            const option = { model: model.id, effort };
            return (
              <DropdownMenuItem
                key={effort}
                onSelect={() => onChange(option)}
              >
                {effortLabels[effort]}
                {checked(option)}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    ))
  );
  return (
    <DropdownMenu modal={false} onOpenChange={chat?.onOpenChange}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="ai-choice focus-ring"
          data-testid={chat ? "chat-model-trigger" : undefined}
          aria-label={label + " · " + caption}
          title={caption}
          disabled={disabled}
          data-inherits={(!value && !chat) || undefined}
          data-unavailable={unavailable || undefined}
        >
          {chat ? (
            <>
              <span className="agent-model-full truncate">{caption}</span>
              <span className="agent-model-short truncate">{compact}</span>
            </>
          ) : (
            <span className="truncate">{caption}</span>
          )}
          {!chat && <ChevronDown aria-hidden />}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        side={chat ? "top" : "bottom"}
        className={
          chat ? "ai-choice-menu agent-model-menu" : "ai-choice-menu w-[258px]"
        }
        aria-label={label}
      >
        {!chat && <DropdownMenuLabel>{label}</DropdownMenuLabel>}
        {!chat && inherit && (
          <DropdownMenuItem onSelect={() => onChange(null)}>
            <SlidersHorizontal aria-hidden />
            {inherit}
            {checked(null)}
          </DropdownMenuItem>
        )}
        {!chat && auto}
        {!chat && (allowAuto || inherit) && <DropdownMenuSeparator />}
        {chat?.preview && (
          <div className="ai-menu-preview">
            {zh ? "本机建议" : "On-device suggestion"} ·{" "}
            {choiceName(chat.preview)}
            <small>{routeExplanation(chat.preview, zh)}</small>
          </div>
        )}
        {chat ? (
          <>
            <DropdownMenuLabel className="agent-model-heading">
              {chat.target === "cloud" ? zh ? "云 Agent" : "Cloud Agent" : zh ? "本机 Codex" : "Local Codex"}
            </DropdownMenuLabel>
            <div className="agent-model-options">{options}</div>
            <DropdownMenuSeparator />
            {auto}
          </>
        ) : options}
        {chat && inherit && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => onChange(null)}>
              <SlidersHorizontal aria-hidden />
              {inherit}
              {checked(null)}
            </DropdownMenuItem>
          </>
        )}
        {chat && (
          <div className="ai-menu-note">
            {zh
              ? "手动选择仅用于下一条消息。"
              : "Your selection applies to the next message only."}
          </div>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function ChatCodexChoice({
  workspaceId,
  zh,
  target,
  policy,
  manual,
  onChange,
  preview,
  busy,
}: {
  workspaceId: string;
  zh: boolean;
  target: ExecutionTarget;
  policy: RoutingPolicy;
  manual: ModelChoice | null;
  onChange: (choice: ModelChoice | null) => void;
  preview?: CodexDecision;
  busy: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { status, error, loading, refresh } = useCodexStatus(
    workspaceId,
    zh,
    open,
    target,
  );
  const effective = (preview && policy.tasks[preview.task]) ?? policy.primary;
  return (
    <CodexChoice
      value={manual}
      onChange={onChange}
      label={zh ? "本次模型" : "Model for this reply"}
      inherit={zh ? "遵循工作区设置" : "Use workspace settings"}
      disabled={busy}
      zh={zh}
      models={status?.models ?? []}
      chat={{
        target,
        effective,
        preview,
        onOpenChange: setOpen,
        retry: refresh,
        loading,
        error,
      }}
    />
  );
}
