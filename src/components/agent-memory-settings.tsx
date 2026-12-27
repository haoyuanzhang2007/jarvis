"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Title, Description } from "@radix-ui/react-dialog";
import {
  BookOpen,
  Brain,
  Check,
  ChevronDown,
  ExternalLink,
  FileText,
  PenLine,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import Link from "next/link";
import { toast } from "sonner";
import { desktopLabel } from "@/lib/desktop-locale";
import { safeAction } from "@/lib/actions-client";
import { assistantHref } from "@/lib/chat-location";
import {
  MEMORY_LENGTH,
  MEMORY_LIMIT,
  memoryKinds,
  memoryNames,
  memoryKey,
  validMemoryText,
  type MemoryCommand,
  type MemoryFact,
  type MemoryState,
  type SavedMemory,
} from "@/lib/agent-memory";
import { agentMemoriesAction } from "@/server/actions/memories";
import { Switch } from "./ui/switch";
import { Dialog, DialogContent } from "./ui/dialog";
import { ConfirmDialog } from "./ui/confirm-dialog";

type Props = { workspaceId: string; locale: string; slug: string };
function useMemories({ workspaceId, locale }: Props, scope: string | null) {
  const [state, show] = useState<MemoryState>();
  const [busy, waiting] = useState(false);
  const [failure, fail] = useState("");
  const version = useRef(0);
  const lock = useRef(false);
  const request = useCallback(
    async (command?: MemoryCommand) => {
      if (lock.current) return false;
      const key = ++version.current;
      lock.current = !!command;
      waiting(true);
      fail("");
      const response = await safeAction(
        () => agentMemoriesAction(workspaceId, scope, command),
        { locale, retries: 0 },
      );
      if (version.current !== key) return false;
      lock.current = false;
      waiting(false);
      if (!response.ok) {
        fail(response.error);
        return false;
      }
      if (!response.value.state) {
        fail(desktopLabel(locale, response.value.error));
        return false;
      }
      show(response.value.state);
      return true;
    },
    [workspaceId, scope, locale],
  );
  useEffect(() => {
    const requestVersion = version;
    const refresh = () => {
      if (!lock.current) void request();
    };
    window.addEventListener("latent:memories-restored", refresh);
    const timer = setTimeout(refresh, 0);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("latent:memories-restored", refresh);
      ++requestVersion.current;
      lock.current = false;
    };
  }, [request]);
  return {
    state: state?.agentId === scope ? state : undefined,
    agents: state?.agents,
    busy,
    failure,
    request,
  };
}

type Editor = MemoryFact & { id?: string; version?: string };
type Mode = "items" | "about";
type DialogProps = Props & {
  agentId: string | null;
  mode: Mode;
  close: () => void;
  restrict?: boolean;
};

export function MemoryDialog(props: DialogProps) {
  const { agentId, locale, mode, close, restrict, slug } = props;
  const zh = locale.startsWith("zh"),
    i = zh ? 1 : 0;
  const t = (en: string) => desktopLabel(locale, en);
  const [scope, select] = useState(agentId);
  const { state, agents, request, failure, busy } = useMemories(props, scope);
  const [page, go] = useState(mode);
  const [term, find] = useState("");
  const [edit, change] = useState<Editor>();
  const [clear, ask] = useState(false);
  const dirty = !!edit;
  const items = state?.items ?? [];
  const agent = agents?.find((a) => a.id === scope);
  const title = scope ? (agent?.name ?? t("Agent")) : t("Personal agent");
  const shown = items.filter((item) =>
    memoryKey(
      item.text +
        " " +
        memoryNames[item.category][i] +
        " " +
        (item.origin?.title || ""),
    ).includes(memoryKey(term)),
  );
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });
  const enabled = scope
    ? state?.policy.custom && agent?.useMemories
    : state?.policy.personal;
  const save = async () => {
    if (!edit || busy || !validMemoryText(edit.text)) return;
    const { id, version, text, category } = edit;
    const value = { text: text.trim(), category };
    const ok = await request(
      id && version
        ? { kind: "edit", id, version, value }
        : { kind: "create", value },
    );
    if (ok) {
      change(undefined);
      find("");
    }
  };
  const remove = async (item: SavedMemory) => {
    const { id, version, text, category } = item;
    if (await request({ kind: "delete", id, version })) {
      toast.success(t("Memory removed"), {
        action: {
          label: t("Undo"),
          onClick: () =>
            void safeAction(
              () =>
                agentMemoriesAction(props.workspaceId, scope, {
                  kind: "create",
                  value: { text, category },
                }),
              { locale, retries: 0 },
            ).then((result) => {
              if (!result.ok || !result.value.state)
                toast.error(t("Could not restore memory"));
              window.dispatchEvent(new Event("latent:memories-restored"));
            }),
        },
      });
    }
  };
  const refresh = () => {
    void request();
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent
        className="memory-window"
        onEscapeKeyDown={(e) => {
          if (e.isComposing || busy) {
            e.preventDefault();
            return;
          }
          if (dirty) {
            e.preventDefault();
            change(undefined);
          }
        }}
        onInteractOutside={(e) => {
          if (dirty || busy) e.preventDefault();
        }}
      >
        <header>
          <div>
            <Title>{t("Saved memories")}</Title>
            <Description>
              {zh
                ? "保存在当前工作区。修改将在下次对话时生效。"
                : "Saved in this workspace. Changes apply to your next message."}
            </Description>
          </div>
          <button
            className="shell-icon focus-ring"
            onClick={close}
            aria-label={t("Close")}
            disabled={busy}
          >
            <X />
          </button>
        </header>
        <div className="memory-tools">
          <div
            className="settings-panes"
            role="group"
            aria-label={t("Saved memories")}
          >
            {(["items", "about"] as const).map((m) => (
              <button
                key={m}
                className="focus-ring"
                aria-pressed={page === m}
                disabled={dirty}
                onClick={() => go(m)}
              >
                {t(m === "items" ? "Memories" : "About page")}
              </button>
            ))}
          </div>
          {restrict ? (
            <strong className="truncate">{title}</strong>
          ) : (
            <label className="memory-select">
              <select
                aria-label={t("Choose agent")}
                disabled={busy || dirty}
                value={scope || ""}
                onChange={(e) => {
                  select(e.target.value || null);
                  find("");
                }}
              >
                <option value="">{t("Personal agent")}</option>
                {agents?.map((a) => (
                  <option value={a.id} key={a.id}>
                    {a.icon + " " + a.name}
                  </option>
                ))}
              </select>
              <ChevronDown />
            </label>
          )}
        </div>
        {failure && (
          <div className="memory-error" role="alert">
            {failure}
            <button className="focus-ring" onClick={refresh}>
              <RefreshCw />
              {t("Refresh")}
            </button>
          </div>
        )}
        {state && !enabled && (
          <p className="memory-off">
            {zh
              ? "记忆已关闭。仍可以查看、修改和删除已保存的内容。"
              : "Memory is off. You can still review, edit and remove saved items."}
          </p>
        )}
        {page === "items" && (
          <div className="memory-search">
            <label>
              <Search />
              <input
                type="search"
                disabled={dirty}
                value={term}
                onChange={(e) => find(e.target.value)}
                aria-label={t("Search memories")}
                placeholder={t("Search memories")}
              />
            </label>
            <button
              className="meeting-new focus-ring"
              disabled={dirty || busy || !state || items.length >= MEMORY_LIMIT}
              onClick={() => change({ text: "", category: "preference" })}
            >
              <Plus />
              {t("New memory")}
            </button>
          </div>
        )}
        {edit && (
          <form
            className="memory-editor"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <textarea
              autoFocus
              aria-label={t("Memory")}
              value={edit.text}
              maxLength={MEMORY_LENGTH}
              rows={3}
              disabled={busy}
              onChange={(e) =>
                change({
                  ...edit,
                  text: e.target.value.replace(/[\r\n]+/g, " "),
                })
              }
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void save();
                }
              }}
              placeholder={
                zh
                  ? "例如，讲课件时先给出中文例子，再推导公式。"
                  : "For example, explain concepts with examples before equations."
              }
            />
            <div>
              <label className="memory-select">
                <select
                  aria-label={t("Category")}
                  value={edit.category}
                  onChange={(e) =>
                    change({
                      ...edit,
                      category: e.target.value as MemoryFact["category"],
                    })
                  }
                >
                  {memoryKinds.map((k) => (
                    <option key={k} value={k}>
                      {memoryNames[k][i]}
                    </option>
                  ))}
                </select>
                <ChevronDown />
              </label>
              <button
                type="button"
                disabled={busy}
                className="focus-ring"
                onClick={() => change(undefined)}
              >
                {t("Cancel")}
              </button>
              <button
                className="meeting-new focus-ring"
                disabled={!validMemoryText(edit.text) || busy}
              >
                <Check />
                {t("Save")}
              </button>
            </div>
          </form>
        )}
        <div className="memory-list scrollbar-thin" aria-busy={busy}>
          {page === "about" && state ? (
            <article>
              <BookOpen />
              <h2>
                {zh ? title + " 记得的事" : "What " + title + " remembers"}
              </h2>
              <p>
                {zh
                  ? "回答时优先参考与你当前问题相关的记忆。"
                  : "Replies prioritize the memories relevant to your current question."}
              </p>
              {memoryKinds.map(
                (k) =>
                  items.some((m) => m.category === k) && (
                    <section key={k}>
                      <h3>{memoryNames[k][i]}</h3>
                      <ul>
                        {items
                          .filter((m) => m.category === k)
                          .map((item) => (
                            <li key={item.id}>{item.text}</li>
                          ))}
                      </ul>
                    </section>
                  ),
              )}
            </article>
          ) : (
            shown.map((item) => (
              <div className="memory-row" key={item.id}>
                <div>
                  <p>{item.text}</p>
                  <small>
                    {memoryNames[item.category][i]} ·{" "}
                    {date.format(new Date(item.updatedAt))}
                    {item.origin && (
                      <Link
                        className="focus-ring truncate"
                        href={assistantHref("/w/" + slug + "/", {
                          kind: "chat",
                          id: item.origin.id,
                        })}
                      >
                        <ExternalLink />
                        {item.origin.title || t("Open chat")}
                      </Link>
                    )}
                  </small>
                </div>
                <button
                  className="shell-icon focus-ring"
                  disabled={busy || dirty}
                  onClick={() => change(item)}
                  title={t("Edit")}
                  aria-label={t("Edit")}
                >
                  <PenLine />
                </button>
                <button
                  className="shell-icon focus-ring"
                  disabled={busy || dirty}
                  onClick={() => void remove(item)}
                  title={t("Forget")}
                  aria-label={t("Forget")}
                >
                  <Trash2 />
                </button>
              </div>
            ))
          )}
          {state &&
            !dirty &&
            (!items.length || (page === "items" && !shown.length)) && (
              <div className="memory-empty">
                <Brain />
                <b>
                  {t(items.length ? "No results" : "No saved memories yet")}
                </b>
                {!items.length && (
                  <p>
                    {zh
                      ? "你可以添加记忆，也可以在聊天中告诉助手你的长期偏好。"
                      : "Add a memory here or share a lasting preference in chat."}
                  </p>
                )}
              </div>
            )}
        </div>
        <footer>
          <span>
            {items.length} / {MEMORY_LIMIT}
          </span>
          <button
            className="focus-ring"
            onClick={() => ask(true)}
            disabled={busy || dirty || !items.length}
          >
            {t("Clear memories")}
          </button>
        </footer>
        <ConfirmDialog
          open={clear}
          onOpenChange={ask}
          tone="danger"
          pending={busy}
          title={t("Clear memories") + " · " + title}
          description={
            zh
              ? "只删除当前助手的记忆。保留原始对话和页面，此操作无法撤销。"
              : "This removes the selected assistant’s memories permanently. Original chats and pages are kept."
          }
          confirmLabel={t("Delete")}
          cancelLabel={t("Cancel")}
          onConfirm={() =>
            void request({
              kind: "clear",
              items: items.map(({ id, version }) => ({ id, version })),
            }).then(() => ask(false))
          }
        />
      </DialogContent>
    </Dialog>
  );
}

export function MemoryPreferences(props: Props) {
  const { locale } = props;
  const zh = locale.startsWith("zh");
  const t = (label: string) => desktopLabel(locale, label);
  const { state, busy, failure, request } = useMemories(props, null);
  const [mode, open] = useState<Mode>();
  function update(field: "personal" | "custom", value: boolean) {
    if (state)
      void request({
        kind: "policy",
        value: { ...state.policy, [field]: value },
      });
  }
  return (
    <section className="settings-section" data-setting="memories">
      <h2>{t("Memory")}</h2>
      {failure && (
        <div className="memory-error" role="alert">
          {failure}
          <button onClick={() => void request()}>{t("Refresh")}</button>
        </div>
      )}
      <div className="settings-choice">
        <div>
          <div className="settings-choice-title">{t("Use memories")}</div>
          <p>
            {zh
              ? "在此工作区保存个人偏好，回复时把相关内容发送给 Codex。"
              : "Save personal preferences in this workspace and send relevant ones to Codex when you chat."}
          </p>
        </div>
        <Switch
          size="sm"
          aria-label={t("Use memories")}
          checked={!!state?.policy.personal}
          disabled={busy || !state}
          onCheckedChange={(v) => update("personal", v)}
        />
      </div>
      <div className="settings-choice">
        <div>
          <div className="settings-choice-title">
            {t("Allow custom agent memories")}
          </div>
          <p>
            {zh
              ? "各个智能体需在自己的设置中单独开启，记忆互相隔离。"
              : "Each agent has its own memory. Turn it on individually in the agent’s settings."}
          </p>
        </div>
        <Switch
          size="sm"
          aria-label={t("Allow custom agent memories")}
          checked={!!state?.policy.custom}
          disabled={busy || !state}
          onCheckedChange={(v) => update("custom", v)}
        />
      </div>
      <div className="settings-choice">
        <div className="settings-choice-title">{t("Saved memories")}</div>
        <div className="ai-me-links">
          <button
            className="ai-pref-action focus-ring"
            onClick={() => open("items")}
          >
            <Brain />
            {t("Memories")}
          </button>
          <button
            className="ai-pref-action focus-ring"
            onClick={() => open("about")}
          >
            <FileText />
            {t("About page")}
          </button>
        </div>
      </div>
      {mode && (
        <MemoryDialog
          {...props}
          mode={mode}
          agentId={null}
          close={() => open(undefined)}
        />
      )}
    </section>
  );
}
