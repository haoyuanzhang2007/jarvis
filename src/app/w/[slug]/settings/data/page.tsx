"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download } from "lucide-react";
import { useLocalSettingsLocale } from "../settings-frame";
import { useParams } from "next/navigation";
import { t } from "@/lib/i18n";
import { safeAction } from "@/lib/actions-client";
import { Section } from "@/components/ui/section";
import { Skeleton } from "@/components/ui/skeleton";
import { cleanDisplayText, uniqueRows } from "@/lib/display-text";
import {
  downloadPersonalExportAction,
  eraseSubjectDataAction,
  loadDataControlsAction,
  type DataControlsSnapshot,
} from "@/server/actions/gdpr";

/**
 * Settings → Data & privacy (`/w/[slug]/settings/data`).
 *
 * Client shell over the GDPR server actions. It loads the subject's export
 * bundle (Art. 15) and erasure plan (Art. 17), lets the operator mark records
 * as under legal hold and re-previews the plan, downloads the export as JSON
 * (a Blob — no size cap, unlike a data: URL), and finally executes the erasure.
 * Every read and write is enforced server-side (`requireUser` + workspace
 * membership in `gdpr.ts`); this component only renders what those actions
 * return.
 */
export default function DataControlsPage() {
  const params = useParams<{ slug: string }>();
  const slug = params.slug;

  const locale = useLocalSettingsLocale();
  return locale ? (
    <LocalDataSettings slug={slug} locale={locale} />
  ) : (
    <RecordControls slug={slug} />
  );
}

function saveFile(
  snapshot: Pick<DataControlsSnapshot, "exportJson" | "exportFileName">,
) {
  const url = URL.createObjectURL(
    new Blob([snapshot.exportJson], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = snapshot.exportFileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function LocalDataSettings({ slug, locale }: { slug: string; locale: string }) {
  const zh = locale.startsWith("zh");
  const [active, inspect] = useState(false);
  const [busy, wait] = useState(false);
  const [failed, flag] = useState(false);
  const download = async () => {
    if (busy) return;
    wait(true);
    flag(false);
    try {
      const result = await safeAction(
        () => downloadPersonalExportAction(slug),
        { locale },
      );
      if (result.ok && result.value.ok) saveFile(result.value);
      else flag(true);
    } catch {
      flag(true);
    } finally {
      wait(false);
    }
  };
  return (
    <div className="settings-page">
      <header className="settings-intro">
        <h1>{zh ? "数据与隐私" : "Data & privacy"}</h1>
        <p>
          {zh
            ? "将工作区内容和个人记录保存到本机。"
            : "Save a copy of your workspace and personal records on this device."}
        </p>
      </header>
      <section className="settings-section">
        <h2>{zh ? "导出" : "Export"}</h2>
        <div className="settings-choice">
          <div>
            <span>{zh ? "工作区内容" : "Workspace content"}</span>
            <p>
              {zh
                ? "将页面和数据库打包成 ZIP 文件。"
                : "Download pages and databases in a ZIP file."}
            </p>
          </div>
          <a
            className="ai-pref-action focus-ring"
            download
            href={"/api/export/workspace/" + encodeURIComponent(slug)}
          >
            <Download aria-hidden />
            {zh ? "下载 ZIP" : "Download ZIP"}
          </a>
        </div>
        <div className="settings-choice">
          <div>
            <span>{zh ? "个人记录" : "Personal records"}</span>
            <p>
              {zh
                ? "导出你的个人资料、页面、评论和通知等记录。"
                : "Export your profile, pages, comments and notifications."}
            </p>
          </div>
          <button
            type="button"
            className="ai-pref-action focus-ring"
            onClick={() => void download()}
            disabled={busy}
          >
            <Download aria-hidden />
            {busy
              ? zh
                ? "正在准备…"
                : "Preparing…"
              : zh
                ? "下载 JSON"
                : "Download JSON"}
          </button>
        </div>
        {failed && (
          <p className="mt-2 text-sm text-danger" role="alert">
            {zh ? "导出失败，请重试。" : "Export failed. Try again."}
          </p>
        )}
      </section>
      <section className="settings-section">
        <h2>{zh ? "隐私" : "Privacy"}</h2>
        <div className="settings-choice">
          <div>
            <span>{zh ? "管理个人记录" : "Manage personal records"}</span>
            <p>
              {zh
                ? "查看清除数据的影响，并选择需要保留的记录。"
                : "Review what erasing data would affect and choose records to keep."}
            </p>
          </div>
          <button
            type="button"
            className="ai-pref-action focus-ring"
            aria-expanded={active}
            onClick={() => inspect((value) => !value)}
          >
            {active ? (zh ? "收起" : "Hide") : zh ? "查看" : "Review"}
          </button>
        </div>
        {active && <RecordControls slug={slug} localLocale={locale} />}
      </section>
    </div>
  );
}

function RecordControls({
  slug,
  localLocale,
}: {
  slug: string;
  localLocale?: string;
}) {
  const zh = localLocale?.startsWith("zh");
  const [snapshot, setSnapshot] = useState<DataControlsSnapshot | null>(null);
  const [holds, setHolds] = useState<ReadonlySet<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [confirmText, setConfirmText] = useState("");
  const localeRef = useRef(localLocale ?? "en");

  const refresh = useCallback(
    async (holdKeys: readonly string[]) => {
      setLoading(true);
      const outcome = await safeAction(
        () => loadDataControlsAction(slug, [...holdKeys]),
        { locale: localeRef.current },
      );
      if (!outcome.ok) {
        setError(outcome.error);
      } else if (outcome.value.ok) {
        localeRef.current = outcome.value.locale;
        setSnapshot(outcome.value);
        setError(null);
      } else {
        setError(outcome.value.error);
      }
      setLoading(false);
    },
    [slug],
  );

  useEffect(() => {
    void refresh([]);
  }, [refresh]);

  function toggleHold(key: string) {
    const next = new Set(holds);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setHolds(next);
    setMessage(null);
    void refresh([...next]);
  }

  function downloadExport() {
    if (!snapshot) return;
    saveFile(snapshot);
  }

  async function executeErasure() {
    if (!snapshot || confirmText !== "ERASE") return;
    setBusy(true);
    setError(null);
    const outcome = await safeAction(
      () => eraseSubjectDataAction(slug, [...holds]),
      { locale: localeRef.current },
    );
    if (!outcome.ok) {
      setError(outcome.error);
    } else if (outcome.value.ok) {
      setMessage(
        zh
          ? "已按预览清除个人数据。"
          : cleanDisplayText(outcome.value.summary.text),
      );
    } else {
      setError(outcome.value.error);
    }
    setBusy(false);
    setConfirmText("");
    void refresh([]);
  }

  // The plan can name the same row twice after a refresh; render each record
  // once. Labels come from page/version text, so strip Markdown heading
  // markers and repeated lines before they reach the UI.
  const records = useMemo(
    () =>
      uniqueRows(
        snapshot?.records ?? [],
        (record) => `${record.entity}:${record.id}`,
      ),
    [snapshot],
  );
  const redactedPreview = useMemo(
    () => snapshot?.redacted.entries.slice(0, 8) ?? [],
    [snapshot],
  );
  const counts = snapshot
    ? Object.entries(snapshot.exportCounts).filter(([, count]) => count > 0)
    : [];

  // The snapshot carries the viewer's locale (returned by the load action); the
  // first paint falls back to the default catalogue.
  const locale = snapshot?.locale ?? localLocale ?? "en";

  return (
    <div
      className={
        localLocale ? "mt-6" : "mx-auto w-full max-w-[1600px] px-8 py-12"
      }
    >
      {!localLocale && (
        <>
          <h1 className="mb-2 mt-3 text-2xl font-semibold tracking-tight">
            Data &amp; privacy
          </h1>
          <p className="mb-6 text-sm text-muted">
            Your personal data under GDPR: download everything held about you
            (Art. 15), preview the erasure that would remove it, and execute
            that erasure (Art. 17). Records under legal hold are always
            retained.
          </p>
        </>
      )}

      {error && (
        <p
          role="alert"
          className="mb-4 rounded-card border border-danger/40 bg-danger-soft px-3 py-2 text-sm"
        >
          {error}
        </p>
      )}
      {message && (
        <p
          role="status"
          className="mb-4 rounded-card border border-border bg-surface-2 px-3 py-2 text-sm"
        >
          {message}
        </p>
      )}

      {loading && !snapshot && (
        <div
          className="mt-8 flex flex-col gap-6"
          aria-busy="true"
          aria-live="polite"
        >
          <span className="sr-only">Loading…</span>
          <Skeleton variant="text" lines={2} />
          <Skeleton variant="table" rows={4} cols={2} />
        </div>
      )}

      {snapshot && (
        <>
          {!localLocale && (
            <Section className="mt-8" title="Export (Art. 15)">
              <div className="rounded-lg border border-border p-4">
                <p className="text-sm">
                  {records.length} record{records.length === 1 ? "" : "s"}{" "}
                  across {counts.length} personal-data{" "}
                  {counts.length === 1 ? "entity" : "entities"}.
                </p>
                {counts.length > 0 && (
                  <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
                    {counts.map(([entity, count]) => (
                      <li key={entity}>
                        <span className="font-medium text-fg">{entity}</span>:{" "}
                        {count}
                      </li>
                    ))}
                  </ul>
                )}
                <button
                  type="button"
                  onClick={downloadExport}
                  className="focus-ring u-interactive mt-4 inline-flex h-9 items-center rounded-control border border-border px-3 text-sm hover:bg-surface-2"
                >
                  Download export (JSON)
                </button>

                {redactedPreview.length > 0 && (
                  <details className="mt-4 text-xs text-muted">
                    <summary className="cursor-pointer">
                      Redacted preview (safe to share)
                    </summary>
                    <ul className="mt-2 space-y-1">
                      {redactedPreview.map((entry) => (
                        <li
                          key={`${entry.entity}:${entry.id}`}
                          className="font-mono"
                        >
                          {entry.entity}/{entry.id}:{" "}
                          {Object.keys(entry.fields).length} field(s)
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            </Section>
          )}

          <Section
            className="mt-10"
            title={
              zh
                ? "清除预览"
                : localLocale
                  ? "Erasure preview"
                  : "Erasure plan (Art. 17)"
            }
          >
            <div className="rounded-lg border border-border p-4">
              <p className="text-sm">
                {zh
                  ? "将匿名化 " +
                    snapshot.summary.anonymized +
                    " 项，删除 " +
                    snapshot.summary.deleted +
                    " 项，保留 " +
                    snapshot.summary.retained +
                    " 项。"
                  : cleanDisplayText(snapshot.summary.text)}
              </p>
              <p className="mt-1 text-xs text-muted">
                {zh
                  ? snapshot.validation.ok
                    ? "已检查 " + snapshot.validation.checked + " 个字段。"
                    : "检查未通过，请重试。"
                  : snapshot.validation.ok
                    ? `Plan validated: ${snapshot.validation.checked} personal field(s) covered.`
                    : `Plan invalid (${snapshot.validation.errors.length} issue(s)).`}
              </p>

              <ul
                className={
                  "mt-4 divide-y divide-border rounded-card border border-border" +
                  (localLocale ? " max-h-72 overflow-auto scrollbar-thin" : "")
                }
              >
                {records.map((record) => (
                  <li
                    key={record.key}
                    className="flex items-center gap-3 px-3 py-2 text-sm"
                  >
                    <input
                      type="checkbox"
                      checked={holds.has(record.key)}
                      onChange={() => toggleHold(record.key)}
                      aria-label={`${t(locale, "legalHoldFor")} ${record.key}`}
                    />
                    <span className="w-20 shrink-0 text-xs uppercase text-muted">
                      {record.entity}
                    </span>
                    <span
                      className="min-w-0 flex-1 truncate"
                      title={record.key}
                    >
                      {cleanDisplayText(record.label)}
                    </span>
                    {holds.has(record.key) && (
                      <span className="shrink-0 text-xs text-warning">
                        {zh ? "保留" : "legal hold"}
                      </span>
                    )}
                  </li>
                ))}
                {records.length === 0 && (
                  <li className="px-3 py-2 text-sm text-muted">
                    {zh ? "没有个人记录。" : "No personal records found."}
                  </li>
                )}
              </ul>
              <p className="mt-2 text-xs text-muted">
                {zh ? "勾选的记录将被保留。" : "Checked records are retained."}
              </p>

              <div className="mt-5 rounded-card border border-danger/40 p-3">
                <p className="text-sm font-medium">
                  {zh ? "清除我的个人数据" : "Erase my personal data"}
                </p>
                <p className="mt-1 text-xs text-muted">
                  {zh ? (
                    <>
                      清除后无法撤销。输入 <strong>ERASE</strong> 确认。
                    </>
                  ) : (
                    <>
                      This applies the plan above in one transaction. It cannot
                      be undone. Type <strong>ERASE</strong> to confirm.
                    </>
                  )}
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <input
                    value={confirmText}
                    onChange={(event) => setConfirmText(event.target.value)}
                    placeholder={t(locale, "eraseWord")}
                    aria-label={t(locale, "typeEraseToConfirm")}
                    className="focus-ring h-9 rounded-control border-control bg-bg px-2 text-sm text-fg"
                  />
                  <button
                    type="button"
                    disabled={busy || confirmText !== "ERASE"}
                    onClick={executeErasure}
                    aria-label={t(locale, "eraseData")}
                    className="focus-ring u-interactive inline-flex h-9 items-center rounded-control border border-danger/60 px-3 text-sm text-danger hover:bg-danger-soft disabled:opacity-40"
                  >
                    {busy
                      ? zh
                        ? "正在清除…"
                        : "Erasing…"
                      : zh
                        ? "清除数据"
                        : "Erase data"}
                  </button>
                </div>
              </div>
            </div>
          </Section>
        </>
      )}
    </div>
  );
}
