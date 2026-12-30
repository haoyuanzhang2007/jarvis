"use client";

import { ChevronDown, Cloud, Monitor } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";

export type ExecutionTarget = "local" | "cloud";

export function CloudAgentLabel({ zh }: { zh: boolean }) {
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap text-xs text-muted">
      <Cloud className="size-3.5" aria-hidden />
      {zh ? "云 Agent" : "Cloud Agent"}
    </span>
  );
}

export function ChatExecutionTarget({
  target, zh, disabled, onChange,
}: {
  target: ExecutionTarget;
  zh: boolean;
  disabled: boolean;
  onChange: (target: ExecutionTarget) => void;
}) {
  const label = zh ? "运行位置" : "Run on";
  const local = zh ? "本机" : "This Mac";
  const cloud = zh ? "云 Agent" : "Cloud Agent";
  const isCloud = target === "cloud";
  const Icon = isCloud ? Cloud : Monitor;
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="chat-target ai-choice focus-ring"
          disabled={disabled}
          data-target={target}
          title={label}
          aria-label={label + " · " + (isCloud ? cloud : local)}
        >
          <Icon className="size-3.5" aria-hidden />
          {isCloud ? cloud : local}
          <ChevronDown className="size-3" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        aria-label={label}
        side="top"
        align="start"
        className="ai-choice-menu w-[min(294px,calc(100vw-24px))]"
      >
        <DropdownMenuLabel>{label}</DropdownMenuLabel>
        <DropdownMenuCheckboxItem
          disabled={disabled} checked={!isCloud} onSelect={() => onChange("local")}
        >
          <Monitor className="size-4" aria-hidden />
          {local}
        </DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem
          disabled={disabled} checked={isCloud} onSelect={() => onChange("cloud")}
        >
          <Cloud className="size-4" aria-hidden />
          {cloud}
        </DropdownMenuCheckboxItem>
        <p className="ai-menu-note">
          {zh
            ? "云 Agent 通过 SSH 将问题和已授权的上下文发到配置的服务器。请保持电脑在线，断开后不会自动切回本机。"
            : "Cloud Agent sends your question and authorized context to the configured server over SSH. Keep this computer online. A dropped connection won’t switch execution to this computer."}
        </p>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
