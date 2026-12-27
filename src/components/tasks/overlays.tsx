"use client";
import { useState, useTransition } from "react";
import { Title } from "@radix-ui/react-dialog";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { safeAction } from "@/lib/actions-client";
import { desktopLabel } from "@/lib/desktop-locale";
import { readStoredDate } from "@/lib/date-draft";
import { notifyRowChanges, trackRowWrite } from "@/lib/row-sync";
import {
  optionFor,
  type NewTask,
  type TaskSource,
  type TaskRowsProps,
  type TaskDatabase,
} from "@/lib/my-tasks";
import { createRowAction } from "@/server/actions/database";
import type { DBProperty } from "../database/database-types";
import { DatabasePeek } from "../database/database-peek";
import type { ColumnRequest } from "../database/cell-comment";
import type { CommentAuthor } from "../comment-panel";
import { Scope } from "../discussions/client";
import { useDiscussionReading } from "../discussions/reading";
import { CellThread } from "../discussions/property";
import { Dialog, DialogContent } from "../ui/dialog";

export function TaskDiscussion({
  request,
  workspaceId,
  slug,
  locale,
  viewer,
  close,
}: {
  request: ColumnRequest;
  workspaceId: string;
  slug: string;
  locale: string;
  viewer: CommentAuthor;
  close: () => void;
}) {
  const router = useRouter();
  const reading = useDiscussionReading(request.pageId, viewer.id, []);
  return (
    <Scope.Provider
      value={{
        workspaceId,
        pageId: request.owner,
        locale,
        zh: locale.startsWith("zh"),
        slug,
        viewer,
        canComment: true,
        stale: new Set(),
        ...reading,
        refresh: () => router.refresh(),
        leaveForLog: close,
        highlight: () => {},
        jump: () => request.origin.scrollIntoView({ block: "center" }),
        resolved: () => router.refresh(),
      }}
    >
      <CellThread request={request} close={close} />
    </Scope.Provider>
  );
}

export function TaskPeek({
  workspaceId,
  slug,
  locale,
  view,
  rows,
  actions,
  sources,
  id,
  databases,
  change,
}: TaskRowsProps & {
  id: string;
  databases: TaskDatabase[];
  change: (id: string) => void;
}) {
  const [closing, setClosing] = useState<string | null>(null);
  const n = rows.findIndex((row) => row.id === id);
  const row = rows[n];
  const db = databases.find((db) => db.id === row?.source);
  const source = sources.find((source) => source.id === db?.id);
  if (!row || !db || !source) return null;
  const properties = db.fields
    .filter((f) =>
      [source.status, source.due, source.owner, source.place].includes(f.id),
    )
    .map(({ id, type, name, options }) => ({
      id,
      type: type as DBProperty["type"],
      name,
      config: { options },
    }));
  const values = new Map<string, unknown>([[source.status, row.rawStatus]]);
  if (source.due) values.set(source.due, row.start);
  if (source.place) values.set(source.place, row.place);
  if (source.owner) values.set(source.owner, { names: row.owners });
  return (
    <DatabasePeek
      row={{
        id,
        title: row.title,
        icon: row.icon,
        locked: row.locked,
        propertyValues: [...values].map(([propertyId, value]) => ({
          propertyId,
          value,
        })),
      }}
      workspaceId={workspaceId}
      workspaceSlug={slug}
      locale={locale}
      centered={view.open === "center"}
      entered={closing !== id}
      visible={closing !== id}
      onClose={() => setClosing(id)}
      onExited={() => change("")}
      rowColor={null}
      onPrevious={n > 0 ? () => change(rows[n - 1].id) : undefined}
      onNext={n < rows.length - 1 ? () => change(rows[n + 1].id) : undefined}
      editable={!row.locked}
      primaryId={null}
      properties={properties}
      valueFor={(key) => values.get(key)}
      computedFor={(property) =>
        property.id === source.owner ? row.owners.join(", ") || "—" : undefined
      }
      relationOptionsFor={() => []}
      peopleOptions={[]}
      onChange={(key, next) => {
        if (key === source.status) {
          const selected = next as {
            optionId?: string;
            checked?: boolean;
          } | null;
          void actions.status(
            row,
            source.checkbox
              ? selected?.checked
                ? "checked"
                : "unchecked"
              : (selected?.optionId ?? null),
          );
        } else if (key === source.due)
          void actions.due(row, readStoredDate(next));
        else if (key === source.place) void actions.place(row, next);
      }}
      onRenamePrimary={(title) => void actions.rename(row, title)}
      blockedByTitles={[]}
      subItemCount={0}
      collapsed={false}
      isNested={false}
      mutualRelations={0}
      dependencySummary=""
      nestTargetTitle={null}
      rollupText={null}
      onToggleCollapse={() => {}}
      onPromote={() => {}}
      onNest={() => {}}
    />
  );
}

export function CreateTask({
  locale,
  slug,
  revision,
  sources,
  seed,
  close,
}: {
  locale: string;
  slug: string;
  revision: string | null;
  sources: TaskSource[];
  seed: NewTask;
  close: () => void;
}) {
  const t = (key: string) => desktopLabel(locale, key);
  const router = useRouter();
  const [source, set] = useState(seed.source || "");
  const [title, type] = useState("");
  const [date, due] = useState(seed.day || "");
  const [busy, begin] = useTransition();
  const options = sources.filter(
    (source) =>
      !source.locked &&
      (!seed.day || source.due) &&
      optionFor(source, seed.state ?? "todo"),
  );
  const current = options.find((s) => s.id === source) ?? options[0];
  function save() {
    if (!current || busy || !title.trim()) return;
    const id = current.id;
    begin(async () => {
      const result = await safeAction(
        () =>
          trackRowWrite(
            createRowAction(id, title.trim(), {
              task: {
                revision,
                state: seed.state,
                day: current.due && date ? date : undefined,
              },
            }),
          ),
        { locale, retries: 0 },
      );
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      if ("error" in result.value) {
        toast.error(t(result.value.error));
        router.refresh();
        return;
      }
      const added = result.value.id;
      notifyRowChanges([added], id);
      close();
      toast.success(t("Task created"), {
        action: {
          label: t("Open"),
          onClick: () => router.push("/w/" + slug + "/" + added),
        },
      });
    });
  }
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !busy) close();
      }}
    >
      <DialogContent className="task-create" aria-describedby={undefined}>
        <Title>{t("New task")}</Title>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <input
            aria-label={t("Task name")}
            value={title}
            maxLength={500}
            disabled={busy}
            placeholder={t("Task name")}
            onChange={(event) => type(event.target.value)}
          />
          <label>
            {t("Source")}
            <select
              aria-label={t("Source")}
              disabled={busy}
              value={current?.id || ""}
              onChange={(event) => set(event.target.value)}
            >
              {options.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title || t("Untitled")}
                </option>
              ))}
            </select>
          </label>
          {current?.due && (
            <label>
              {t("Due")}
              <input
                type="date"
                value={date}
                disabled={busy}
                onChange={(e) => due(e.target.value)}
              />
            </label>
          )}
          <footer>
            <button
              className="focus-ring"
              type="button"
              disabled={busy}
              onClick={close}
            >
              {t("Cancel")}
            </button>
            <button
              className="meeting-new focus-ring"
              type="submit"
              disabled={busy || !title.trim() || !current}
            >
              {t("Create")}
            </button>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  );
}
