"use client";

/**
 * Settings → Prompt library (client editor).
 *
 * The persistence seam is now the server: `listPromptsAction` seeded this view,
 * and every change round-trips through `createPromptAction`,
 * `updatePromptAction`, `deletePromptAction` or `clonePromptAction`. The pure
 * `@/lib/ai-prompt-library` engine still owns filtering, ranking and rendering,
 * so the rendered preview and the card list behave exactly as before — only
 * "where the rows live" changed.
 */

import { useMemo, useState } from "react";
import { Copy, FileText, Plus, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { t } from "@/lib/i18n";
import {
  PromptRenderError,
  createPromptLibrary,
  deletePrompt,
  extractVariables,
  listPrompts,
  renderPrompt,
  type PromptLibraryState,
  type PromptScope,
  type PromptTemplate,
} from "@/lib/ai-prompt-library";
import {
  clonePromptAction,
  createPromptAction,
  deletePromptAction,
  updatePromptAction,
} from "@/server/actions/prompts";
import { safeAction } from "@/lib/actions-client";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Field, Input, Textarea } from "@/components/ui/input";
import { Section } from "@/components/ui/section";
import { Select, type SelectOption } from "@/components/ui/select";
import { Tag } from "@/components/ui/tag";
import { PromptCard } from "@/components/ai-settings-providers";

/** Empty draft used when nothing is selected. */
type Draft = {
  name: string;
  body: string;
  scope: PromptScope;
  tags: string;
};

const EMPTY_DRAFT: Draft = { name: "", body: "", scope: "workspace", tags: "" };

/** Split a comma-separated tag field into a trimmed list. */
function parseTags(value: string): string[] {
  return value
    .split(",")
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0);
}

/** Draft for an existing template. */
function draftFrom(template: PromptTemplate): Draft {
  return {
    name: template.name,
    body: template.body,
    scope: template.scope,
    tags: (template.tags ?? []).join(", "),
  };
}

/** Insert or replace one persisted prompt, preserving engine-shaped state. */
function upsertPrompt(state: PromptLibraryState, prompt: PromptTemplate): PromptLibraryState {
  const index = state.prompts.findIndex((entry) => entry.id === prompt.id);
  if (index < 0) return { prompts: [...state.prompts, prompt] };
  const prompts = [...state.prompts];
  prompts[index] = prompt;
  return { prompts };
}

const scopes = (zh: boolean): SelectOption[] => [
  { value: "all", label: zh ? "全部范围" : "All scopes" },
  { value: "workspace", label: zh ? "工作区" : "Workspace" },
  { value: "personal", label: zh ? "仅自己" : "Personal" },
];

export function PromptLibraryClient({
  workspaceId,
  locale,
  initialPrompts,
  initialCanEdit,
  initialError = null,
}: {
  workspaceId: string;
  locale: string;
  initialPrompts: PromptTemplate[];
  initialCanEdit: boolean;
  initialError?: string | null;
}) {
  const zh = locale.startsWith("zh");
  const options = useMemo(() => scopes(zh), [zh]);
  const [library, setLibrary] = useState<PromptLibraryState>(() =>
    createPromptLibrary(initialPrompts),
  );
  const [canEdit] = useState(initialCanEdit);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [values, setValues] = useState<Record<string, string>>({});
  const [rendered, setRendered] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(initialError);
  const [scopeFilter, setScopeFilter] = useState<PromptScope | "all">("all");
  const [tagFilter, setTagFilter] = useState("");
  const [query, setQuery] = useState("");
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const visible = useMemo(
    () =>
      listPrompts(library, {
        scope: scopeFilter === "all" ? undefined : scopeFilter,
        tag: tagFilter.trim().length > 0 ? tagFilter : undefined,
        query: query.trim().length > 0 ? query : undefined,
      }),
    [library, scopeFilter, tagFilter, query],
  );

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const prompt of library.prompts) {
      for (const tag of prompt.tags ?? []) set.add(tag);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [library.prompts]);

  const tagOptions: SelectOption[] = useMemo(
    () => allTags.map((tag) => ({ value: tag, label: tag })),
    [allTags],
  );

  const selected = useMemo(
    () => library.prompts.find((prompt) => prompt.id === selectedId) ?? null,
    [library, selectedId],
  );

  const removing = deleteId ? library.prompts.find(prompt => prompt.id === deleteId) : undefined;
  function focusEditor() {
    requestAnimationFrame(() => {
      const name = document.getElementById("prompt-name");
      name?.focus({ preventScroll: true });
      name?.closest("section")?.scrollIntoView({ block: "nearest" });
    });
  }

  const draftVariables = useMemo(() => extractVariables(draft.body), [draft.body]);

  const select = (template: PromptTemplate) => {
    setSelectedId(template.id);
    setDraft(draftFrom(template));
    focusEditor();
    setRendered(null);
    setError(null);
  };

  const startNew = () => {
    setSelectedId(null);
    setDraft(EMPTY_DRAFT);
    focusEditor();
    setRendered(null);
    setError(null);
  };

  const save = async () => {
    if (busy) return;
    if (!canEdit) {
      setError((zh ? "你没有编辑提示词的权限。" : "You do not have permission to change prompts in this workspace."));
      return;
    }
    if (draft.name.trim().length === 0 || draft.body.trim().length === 0) {
      setError("A prompt needs a name and a body.");
      return;
    }

    setBusy(true);
    const tags = parseTags(draft.tags);
    const wrapped = await safeAction(() =>
      selected
        ? updatePromptAction({
            workspaceId,
            id: selected.id,
            name: draft.name,
            body: draft.body,
            scope: draft.scope,
            tags,
          })
        : createPromptAction({
            workspaceId,
            name: draft.name,
            body: draft.body,
            scope: draft.scope,
            tags,
          }),
    );
    setBusy(false);

    if (!wrapped.ok) {
      setError(wrapped.error);
      return;
    }
    const result = wrapped.value;
    if (!result.ok) {
      setError(result.error);
      return;
    }

    setLibrary((state) => upsertPrompt(state, result.prompt));
    setSelectedId(result.prompt.id);
    setDraft(draftFrom(result.prompt));
    setRendered(null);
    setError(null);
    toast.success(selected ? (zh ? "已更新提示词" : "Prompt updated") : (zh ? "已创建提示词" : "Prompt created"));
  };

  const remove = async (id: string) => {
    if (busy) return;
    if (!canEdit) {
      setError((zh ? "你没有编辑提示词的权限。" : "You do not have permission to change prompts in this workspace."));
      return;
    }

    setBusy(true);
    const wrapped = await safeAction(() => deletePromptAction({ workspaceId, id }));
    setBusy(false);

    if (!wrapped.ok) {
      setDeleteId(null);
      setError(wrapped.error);
      return;
    }
    const result = wrapped.value;
    if (!result.ok) {
      setDeleteId(null);
      setError(result.error);
      return;
    }

    setLibrary((state) => deletePrompt(state, id));
    setDeleteId(null);
    if (selectedId === id) startNew();
    toast.success((zh ? "已删除提示词" : "Prompt deleted"));
  };

  const duplicate = async () => {
    if (!selected || busy) return;
    if (!canEdit) {
      setError((zh ? "你没有编辑提示词的权限。" : "You do not have permission to change prompts in this workspace."));
      return;
    }

    setBusy(true);
    const wrapped = await safeAction(() =>
      clonePromptAction({ workspaceId, id: selected.id }),
    );
    setBusy(false);

    if (!wrapped.ok) {
      setError(wrapped.error);
      return;
    }
    const result = wrapped.value;
    if (!result.ok) {
      setError(result.error);
      return;
    }

    setLibrary((state) => upsertPrompt(state, result.prompt));
    select(result.prompt);
    toast.success((zh ? "已复制提示词" : "Prompt cloned"));
  };

  const preview = () => {
    if (!selected) return;
    try {
      setRendered(renderPrompt(selected, values));
      setError(null);
    } catch (err) {
      setRendered(null);
      setError(err instanceof PromptRenderError ? err.message : (zh ? "无法预览这条提示词。" : "Could not render this prompt."));
    }
  };

  const hasAnyPrompt = library.prompts.length > 0;

  return (
    <div className="settings-prompts grid gap-8 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <Section
        level={2}
        title={zh ? "已保存的提示词" : "Saved prompts"}
        description={zh ? "搜索或筛选工作区里的提示词。" : "Search, filter and manage the prompts available in this workspace."}
      >
        <div className="flex flex-col gap-3">
          <Input
            value={query}
            clearable
            onClear={() => setQuery("")}
            aria-label={t(locale, "searchPrompts")}
            placeholder={t(locale, "search")}
            leading={<Search className="h-4 w-4" aria-hidden />}
            onChange={(event) => setQuery(event.target.value)}
          />

          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="prompt-tag-filter" label={zh ? "标签" : "Tag"}>
              <Select
                id="prompt-tag-filter"
                aria-label={t(locale, "filterByTag")}
                options={tagOptions}
                value={tagFilter}
                onChange={setTagFilter}
                allowClear
                placeholder={t(locale, "allTags")}
                noResultsLabel={zh ? "没有标签" : "No tags"}
              />
            </Field>
            <Field id="prompt-scope-filter" label={zh ? "范围" : "Scope"}>
              <Select
                id="prompt-scope-filter"
                aria-label={t(locale, "filterByScope")}
                options={options}
                value={scopeFilter}
                onChange={(value) => setScopeFilter(value as PromptScope | "all")}
                allowClear={false}
                searchable={false}
              />
            </Field>
          </div>

          <Button
            onClick={startNew}
            disabled={!canEdit || busy}
            leftIcon={<Plus className="h-4 w-4" aria-hidden />}
          >
            {zh ? "新建提示词" : "New prompt"}
          </Button>

          {!canEdit && (
            <p className="text-xs text-muted">
              {zh ? "你可以查看工作区的提示词，访客没有新建和编辑权限。" : "You can read this workspace's shared prompts. Guests cannot create or edit them."}
            </p>
          )}

          {visible.length === 0 ? (
            <EmptyState
              variant="compact"
              icon={<FileText className="h-4 w-4" aria-hidden />}
              title={hasAnyPrompt ? t(locale, "noMatchingPrompts") : t(locale, "noPromptsYet")}
              description={
                hasAnyPrompt
                  ? (zh ? "没有符合当前搜索条件的提示词。" : "No prompt matches the current search, tag or scope.")
                  : (zh ? "保存第一条提示词，就能在编辑器和聊天中使用。" : "Save your first reusable prompt to insert it from the editor or chat.")
              }
              primaryAction={
                canEdit ? <Button onClick={startNew}>{zh ? "新建提示词" : "New prompt"}</Button> : null
              }
              secondaryAction={
                hasAnyPrompt ? (
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setQuery("");
                      setTagFilter("");
                      setScopeFilter("all");
                    }}
                  >
                    {zh ? "清除筛选" : "Clear filters"}
                  </Button>
                ) : null
              }
            />
          ) : (
            <ul className="flex flex-col gap-3">
              {visible.map((template) => (
                <li key={template.id}>
                  <PromptCard
                    prompt={{
                      id: template.id,
                      name: template.name,
                      body: template.body,
                      scope: template.scope,
                      variables: template.variables ?? [],
                      tags: template.tags,
                    }}
                    selected={template.id === selectedId}
                    pending={busy}
                    locale={locale}
                    onDeleteOpenChange={(open) => setDeleteId(open ? template.id : null)}
                    onUse={() => select(template)}
                    onEdit={() => select(template)}
                  />
                </li>
              ))}
            </ul>
          )}
        </div>
      </Section>

      <Section
        level={2}
        title={zh ? "编辑提示词" : "Prompt editor"}
        description={zh ? "为提示词命名，填写正文和可替换的变量。" : "Name the prompt, write its body and declare the {{variable}} placeholders the body references."}
      >
        <Field id="prompt-name" label={zh ? "名称" : "Name"}>
          <Input
            id="prompt-name"
            value={draft.name}
            disabled={!canEdit}
            aria-label={t(locale, "promptName")}
            onChange={(event) => setDraft({ ...draft, name: event.target.value })}
          />
        </Field>

        <Field
          id="prompt-body"
          label={zh ? "正文" : "Body"}
          hint={zh ? "用 {{变量}} 标出使用时要填写的内容。" : "Use {{variable}} placeholders for values filled at run time."}
        >
          <Textarea
            id="prompt-body"
            value={draft.body}
            rows={7}
            disabled={!canEdit}
            aria-label={t(locale, "promptBody")}
            placeholder={zh ? "为 {{读者}} 总结 {{讲义}}。" : "Summarize {{transcript}} for {{audience}}."}
            onChange={(event) => setDraft({ ...draft, body: event.target.value })}
          />
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="prompt-scope" label={zh ? "范围" : "Scope"}>
            <Select
              id="prompt-scope"
              aria-label={t(locale, "promptScope")}
              options={options.slice(1)}
              value={draft.scope}
              disabled={!canEdit}
              onChange={(value) => setDraft({ ...draft, scope: value as PromptScope })}
              allowClear={false}
              searchable={false}
            />
          </Field>
          <Field id="prompt-tags" label={zh ? "标签" : "Tags"} hint={zh ? "用英文逗号分隔。" : "Comma-separated."}>
            <Input
              id="prompt-tags"
              value={draft.tags}
              disabled={!canEdit}
              aria-label={t(locale, "promptTags")}
              placeholder={t(locale, "promptTagsPlaceholder")}
              onChange={(event) => setDraft({ ...draft, tags: event.target.value })}
            />
          </Field>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
          <span>{zh ? "变量" : "Variables:"}</span>
          {draftVariables.length > 0 ? (
            draftVariables.map((variable) => (
              <Tag key={variable} hue="blue" size="sm">
                {`{{${variable}}}`}
              </Tag>
            ))
          ) : (
            <span>{zh ? "无" : "none"}</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => void save()} disabled={!canEdit} loading={busy}>
            {selected ? (zh ? "保存更改" : "Save changes") : (zh ? "创建提示词" : "Create prompt")}
          </Button>
          {selected && (
            <>
              <Button
                variant="secondary"
                onClick={() => void duplicate()}
                disabled={!canEdit || busy}
                leftIcon={<Copy className="h-4 w-4" aria-hidden />}
              >
                {zh ? "复制" : "Clone"}
              </Button>
              <Button
                variant="danger"
                tone="soft"
                onClick={() => setDeleteId(selected.id)}
                disabled={!canEdit || busy}
                leftIcon={<Trash2 className="h-4 w-4" aria-hidden />}
              >
                {zh ? "删除" : "Delete"}
              </Button>
            </>
          )}
        </div>

        {error && (
          <p role="alert" className="text-xs text-danger">
            {error}
          </p>
        )}

        <ConfirmDialog
          open={Boolean(removing)}
          pending={busy}
          onOpenChange={(open) => { if (!open) setDeleteId(null); }}
          tone="danger"
          title={zh ? "删除“" + removing?.name + "”吗？" : "Delete “" + (removing?.name ?? "") + "”?"}
          description={zh ? "删除后无法恢复。" : "This removes the prompt from the library. This cannot be undone."}
          confirmLabel={zh ? "删除提示词" : "Delete prompt"}
          cancelLabel={zh ? "取消" : "Cancel"}
          onConfirm={() => {
            if (removing) void remove(removing.id);
          }}
        />

        {selected && (
          <div className="flex flex-col gap-3 border-t border-border pt-6">
            <h3 className="text-sm font-medium text-muted">{zh ? "预览" : "Render preview"}</h3>
            {(selected.variables ?? []).map((variable) => (
              <Field key={variable} id={`prompt-value-${variable}`} label={variable}>
                <Input
                  id={`prompt-value-${variable}`}
                  value={values[variable] ?? ""}
                  aria-label={`${t(locale, "valueFor")} ${variable}`}
                  onChange={(event) =>
                    setValues((current) => ({ ...current, [variable]: event.target.value }))
                  }
                />
              </Field>
            ))}
            <div>
              <Button variant="secondary" onClick={preview}>
                {zh ? "生成预览" : "Render"}
              </Button>
            </div>
            {rendered !== null && (
              <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded-control border border-border bg-surface-2 p-2 text-xs text-fg scrollbar-thin">
                {rendered}
              </pre>
            )}
          </div>
        )}
      </Section>
    </div>
  );
}
