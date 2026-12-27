"use client";

import {
  bindingOf,
  manualOnly,
  readRules,
  writeRule,
  type Triggers,
} from "@/lib/autofill-rules";
import { useAutofillScope } from "../local-autofill";
import { Switch } from "../ui/switch";
import { Title } from "@radix-ui/react-dialog";
import { Sparkles, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { safeAction } from "@/lib/actions-client";
import { AUTOFILL_PRESETS, DEFAULT_AUTOFILL_PROMPT } from "@/lib/ai-autofill";
import {
  TAG_PROMPT,
  fieldPrompt,
  fillShape,
  hasAutofill,
} from "@/lib/property-autofill";
import { configureBasicAutofillAction } from "@/server/actions/database";
import { Dialog, DialogContent } from "../ui/dialog";
import { Button } from "../ui/button";
import { Textarea } from "../ui/input";
import { Select } from "../ui/select";
import { OptionChip } from "./status-cell";
import type { DBProperty } from "./database-types";

export function BasicAutofill({
  property,
  databaseId,
  locale,
  onClose,
  onOptions,
}: {
  property: DBProperty;
  databaseId?: string;
  locale: string;
  onClose: () => void;
  onOptions: () => void;
}) {
  const router = useRouter();
  const zh = locale.startsWith("zh");
  const shape = fillShape(property);
  const configured = hasAutofill(property);
  const scope = useAutofillScope();
  const [triggers, setTriggers] = useState<Triggers>(() => {
    const saved =
      configured &&
      scope &&
      readRules(scope).find(
        (rule) =>
          rule.propertyId === property.id && rule.databaseId === databaseId,
      );
    return saved
      ? {
          create: saved.create,
          update: saved.update,
          emptyOnly: saved.emptyOnly,
        }
      : manualOnly;
  });
  const automatic = triggers.create || triggers.update;
  const presets = shape
    ? [{ en: "Categorize", zh: "自动分类", prompt: TAG_PROMPT }]
    : AUTOFILL_PRESETS;
  const initial =
    fieldPrompt(property) || (shape ? TAG_PROMPT : DEFAULT_AUTOFILL_PROMPT);
  const [text, setText] = useState(initial);
  const [mode, setMode] = useState(
    () => presets.find((p) => p.prompt === initial)?.en ?? "custom",
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const noOptions = shape?.options.length === 0;
  const commit = async (remove = false) => {
    if (saving) return;
    setSaving(true);
    setError("");
    const result = await safeAction(
      () =>
        configureBasicAutofillAction({
          propertyId: property.id,
          type: property.type,
          expected: property.config,
          prompt: remove ? null : text.trim(),
        }),
      { retries: 0 },
    );
    setSaving(false);
    if (!result.ok) return setError(result.error);
    if ("error" in result.value) return setError(result.value.error);
    if (scope && databaseId) {
      try {
        const binding =
          remove || !automatic
            ? null
            : await bindingOf({
                sourceType: property.type,
                name: property.name,
                shape,
                config: { prompt: text.trim() },
              });
        writeRule(
          scope,
          property.id,
          binding
            ? { propertyId: property.id, databaseId, ...triggers, binding }
            : undefined,
        );
      } catch {
        toast.warning(
          zh
            ? "已保存提示词，但无法在本机保存自动运行设置。"
            : "The prompt was saved, but this device couldn’t save automatic runs.",
        );
      }
    }
    toast.success(
      remove
        ? zh
          ? "已关闭 AI 自动填充"
          : "AI autofill turned off"
        : zh
          ? "自动填充设置已发布"
          : "Autofill changes published",
      {
        description: remove
          ? undefined
          : zh
            ? "从列菜单或单元格运行 AI 自动填充。"
            : "Run AI autofill from the column menu or a cell.",
      },
    );
    onClose();
    router.refresh();
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogContent
        className="db-fill-dialog"
        aria-describedby={undefined}
        onOpenAutoFocus={(event) => {
          const target = (
            event.currentTarget as HTMLElement | null
          )?.querySelector<HTMLElement>("[role=combobox]");
          if (target) {
            event.preventDefault();
            target.focus({ preventScroll: true });
          }
        }}
      >
        <header>
          <Sparkles size={18} aria-hidden />
          <Title>{zh ? "AI 自动填充" : "AI autofill"}</Title>
          <span>{zh ? "基础" : "Basic"}</span>
          <button
            className="db-tool focus-ring ml-auto"
            aria-label={zh ? "关闭" : "Close"}
            disabled={saving}
            onClick={onClose}
          >
            <X aria-hidden />
          </button>
        </header>
        <p className="truncate font-medium" title={property.name}>
          {property.name}
        </p>
        <p className="text-muted text-[13px]">
          {zh
            ? "仅使用该页面的标题、正文和其他属性。"
            : "Use this page’s title, content and other properties."}
        </p>
        <div className="mt-4 grid gap-2">
          <label className="text-[13px] text-muted">
            {zh ? "填充方式" : "Fill with"}
          </label>
          <Select
            locale={locale}
            aria-label={zh ? "填充方式" : "Fill with"}
            searchable={false}
            allowClear={false}
            value={mode}
            options={[
              ...presets.map((p) => ({ label: zh ? p.zh : p.en, value: p.en })),
              {
                value: "custom",
                label: zh ? "自定义提示词" : "Custom instructions",
              },
            ]}
            onChange={(v) => {
              const preset = presets.find((p) => p.en === v);
              setMode(preset?.en ?? "custom");
              if (preset) setText(preset.prompt);
              else if (presets.some((p) => p.prompt === text)) setText("");
            }}
          />
          {mode === "custom" && (
            <Textarea
              aria-label={zh ? "提示词" : "Instructions"}
              rows={4}
              maxLength={2000}
              value={text}
              disabled={saving}
              placeholder={
                shape
                  ? zh
                    ? "说明如何选择标签…"
                    : "Describe how to choose a tag…"
                  : zh
                    ? "说明要生成什么内容…"
                    : "Describe what to write…"
              }
              onChange={(e) => setText(e.currentTarget.value)}
            />
          )}
        </div>
        {shape && (
          <div className="mt-4 grid gap-2">
            <div className="flex items-center text-[13px] text-muted">
              {zh ? "仅使用已有选项" : "Existing options only"}
              <Button
                variant="ghost"
                size="xs"
                className="ml-auto"
                disabled={saving}
                onClick={onOptions}
              >
                {zh ? "编辑选项" : "Edit options"}
              </Button>
            </div>
            {noOptions ? (
              <p className="text-[13px]">
                {zh ? "请先添加选项。" : "Add an option to get started."}
              </p>
            ) : (
              <div className="flex flex-wrap gap-1 max-h-28 overflow-y-auto">
                {property.config?.options?.map((o) => (
                  <OptionChip key={o.id} option={o} />
                ))}
              </div>
            )}
          </div>
        )}
        {scope && databaseId && (
          <fieldset className="mt-4 grid gap-2 text-[13px]" disabled={saving}>
            <legend className="text-muted mb-2">
              {zh ? "何时运行" : "Run on"}
            </legend>
            <Switch
              size="sm"
              checked={triggers.create}
              disabled={saving}
              onCheckedChange={(create) =>
                setTriggers((prev) => ({ ...prev, create }))
              }
              label={zh ? "新建页面时" : "On page creation"}
            />
            <Switch
              size="sm"
              checked={triggers.update}
              disabled={saving}
              onCheckedChange={(update) =>
                setTriggers((prev) => ({ ...prev, update }))
              }
              label={zh ? "更新页面时" : "On page update"}
            />
            {automatic && (
              <>
                <Switch
                  size="sm"
                  checked={triggers.emptyOnly}
                  disabled={saving}
                  onCheckedChange={(emptyOnly) =>
                    setTriggers((prev) => ({ ...prev, emptyOnly }))
                  }
                  label={zh ? "仅填充空白单元格" : "Only fill empty cells"}
                />
                <p className="text-[12px] text-muted leading-[17px]">
                  {zh
                    ? "仅在此设备上手动保存后运行。每次填充使用一次 Codex 额度，可以撤销。"
                    : "Runs after your edits on this device. Each fill uses one Codex request and can be undone."}
                </p>
              </>
            )}
          </fieldset>
        )}
        {error && (
          <p role="alert" className="text-danger mt-3 text-[13px]">
            {error}
          </p>
        )}
        <footer>
          {configured && (
            <Button
              size="sm"
              variant="ghost"
              className="text-danger"
              disabled={saving}
              onClick={() => void commit(true)}
            >
              {zh ? "关闭自动填充" : "Turn off autofill"}
            </Button>
          )}
          <Button
            variant="secondary"
            size="sm"
            disabled={saving}
            className="ml-auto"
            onClick={onClose}
          >
            {zh ? "取消" : "Cancel"}
          </Button>
          <Button
            variant="primary"
            size="sm"
            loading={saving}
            disabled={!text.trim() || noOptions}
            onClick={() => void commit()}
          >
            {zh ? "发布更改" : "Publish changes"}
          </Button>
        </footer>
      </DialogContent>
    </Dialog>
  );
}
