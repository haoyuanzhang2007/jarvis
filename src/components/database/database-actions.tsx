"use client";

import { useRef } from "react";
import {
  Ban,
  ListTree,
  Copy,
  Download,
  Ellipsis,
  History,
  Lock,
  Plus,
  Unlock,
  Upload,
} from "lucide-react";
import { formatTemplateNextRun, isTemplateRecurrence } from "@/lib/template-schedule";
import { TemplateMenu, type TemplateSettings } from "./template-menu";
import { t } from "@/lib/i18n";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export type { EditableTemplate as ActionTemplate } from "@/lib/template-draft";
import type { EditableTemplate as ActionTemplate } from "@/lib/template-draft";

/**
 * The schedule chip rendered in the template submenu (R89.17): the next run
 * when active, "Paused" when a schedule is paused, and nothing for a manual
 * template. Exported so the UI wiring is unit-testable without a DOM.
 */
export function templateScheduleMenuStatus(
  template: Pick<ActionTemplate, "recurrence" | "nextRunAt" | "paused">,
  locale: string,
): string | null {
  if (!isTemplateRecurrence(template.recurrence)) return null;
  if (template.paused) return t(locale, "templatePaused");
  return formatTemplateNextRun(template.nextRunAt, locale) ?? template.recurrence;
}

/**
 * The database's row/schema action row.
 *
 * It owns the controls that act on the whole view — sub-item nesting, lock,
 * new row, templates, deleted rows, schema actions, CSV import/export — while
 * the screen owns the mutations themselves. The template submenu's recurrence
 * and delete calls refresh the server component directly, so the screen only
 * passes the template list and its row-creation callback.
 */
export function DatabaseActions({
  locale,
  editable,
  nestSubItems,
  onToggleNest,
  blockedRowCount,
  canToggleLock,
  lockLabel,
  schemaLockedState,
  showReadOnlyLock,
  onToggleLock,
  onAddRow,
  form = false,
  onAddBlank,
  defaultTemplateName,
  templates,
  templateSettings,
  onAddRowFromTemplate,
  onToggleDeletedRows,
  onNewProperty,
  onDuplicateDatabase,
  databasePageId,
  onImportCsv,
}: {
  locale: string;
  editable: boolean;
  form?: boolean;
  nestSubItems: boolean;
  onToggleNest: () => void;
  blockedRowCount: number;
  canToggleLock: boolean;
  lockLabel: string;
  schemaLockedState: boolean;
  showReadOnlyLock: boolean;
  onToggleLock: () => void;
  onAddRow: () => void;
  onAddBlank: () => void;
  defaultTemplateName: string | null;
  templates: ActionTemplate[];
  templateSettings?: TemplateSettings;
  onAddRowFromTemplate: (template: ActionTemplate) => void;
  onToggleDeletedRows: () => void;
  onNewProperty: (anchor: HTMLButtonElement) => void;
  onDuplicateDatabase: () => void;
  databasePageId: string;
  onImportCsv: (text: string) => void;
}) {
  const moreButton = useRef<HTMLButtonElement>(null);
  const openingProperty = useRef(false);
  const csvInputRef = useRef<HTMLInputElement | null>(null);
  return (
    <div className="db-actions">
      {/* R89.31 — how many rows this view has blocked. Only shown once the
          caller supplies dependency edges. */}
      {blockedRowCount > 0 && (
        <span
          className="flex items-center gap-1 rounded-chip px-2 py-1 text-sm text-muted"
          title={t(locale, "relationBlockedBy")}
        >
          <Ban className="h-4 w-4" />
          {blockedRowCount} {t(locale, "relationBlockedBy")}
        </span>
      )}
      {(schemaLockedState || (!canToggleLock && showReadOnlyLock)) && (
        <span aria-label={lockLabel} title={lockLabel} className="text-muted"><Lock className="size-4" /></span>
      )}
      {editable && !form && (
        <button
          type="button"
          onClick={onAddRow}
          aria-label={t(locale, "newRow")}
          title={
            defaultTemplateName ? `${t(locale, "newRow")} — ${defaultTemplateName}` : undefined
          }
          className="db-new focus-ring u-colors"
        >
          {t(locale, "new")}
        </button>
      )}
      {editable && !form && templateSettings && (
        <TemplateMenu options={templateSettings} locale={locale} databasePageId={databasePageId}
          blank={onAddBlank} create={onAddRowFromTemplate} templates={templates} editable={!schemaLockedState}/>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={t(locale, "moreActions")}
            title={t(locale, "moreActions")}
            ref={moreButton}
            className="db-tool db-more focus-ring"
          >
            <Ellipsis className="h-4 w-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" onCloseAutoFocus={event => {
          if (!openingProperty.current) return;
          event.preventDefault();
          openingProperty.current = false;
          // Let the menu release its focus scope before the input grabs it.
          if (moreButton.current) onNewProperty(moreButton.current);
        }}>
          <DropdownMenuCheckboxItem checked={nestSubItems} onCheckedChange={onToggleNest}>
            <ListTree className="size-4 text-muted" /> {locale.startsWith("zh") ? "子项目" : "Sub-items"}
          </DropdownMenuCheckboxItem>
          {canToggleLock && (
            <DropdownMenuItem onSelect={onToggleLock}>
              {schemaLockedState ? <Unlock className="size-4" /> : <Lock className="size-4" />}
              {locale.startsWith("zh") ? (schemaLockedState ? "解锁数据库" : "锁定数据库") : (schemaLockedState ? "Unlock database" : "Lock database")}
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          {editable && (
            <DropdownMenuItem onSelect={onToggleDeletedRows}>
              <History className="h-4 w-4 text-muted" />
              {t(locale, "dbDeletedRows")}
            </DropdownMenuItem>
          )}
          {editable && !schemaLockedState && (
            <DropdownMenuItem onSelect={() => {
              openingProperty.current = true;
            }}>
              <Plus className="h-4 w-4 text-muted" />
              {t(locale, "newProperty")}
            </DropdownMenuItem>
          )}
          {editable && (
            <DropdownMenuItem onSelect={onDuplicateDatabase}>
              <Copy className="h-4 w-4 text-muted" />
              {t(locale, "duplicate")}
            </DropdownMenuItem>
          )}
          {editable && <DropdownMenuSeparator />}
          <DropdownMenuItem
            onSelect={() => {
              const anchor = document.createElement("a");
              anchor.href = `/api/export/database/${databasePageId}`;
              anchor.download = "";
              anchor.click();
            }}
          >
            <Download className="h-4 w-4 text-muted" />
            {t(locale, "exportCsv")}
          </DropdownMenuItem>
          {editable && (
            <DropdownMenuItem onSelect={() => csvInputRef.current?.click()}>
              <Upload className="h-4 w-4 text-muted" />
              {t(locale, "importCsv")}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {editable && (
        <input
          ref={csvInputRef}
          type="file"
          accept=".csv,text/csv"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            file.text().then(onImportCsv);
          }}
        />
      )}
    </div>
  );
}
