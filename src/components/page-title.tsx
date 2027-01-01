"use client";
import { localEditTime, subscribeLocalEdits } from "@/lib/page-commits";
import { previousPlacement } from "@/lib/page-placement";
import { ConfirmedPageTitle, useWorkspacePages } from "./workspace-pages";
import { savedRow } from "@/lib/autofill-rules";
import { pageTitleSave, registerTitle } from "@/lib/page-title-save";
import { saveDesktopTitle } from "@/lib/desktop-document";
import { saveInOrder } from "@/lib/page-save";
import { refreshIfStaying } from "@/lib/editor-reload";

import { desktopLabel } from "@/lib/desktop-locale";
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
  type ReactNode,
} from "react";
import dynamic from "next/dynamic";
import { usePublishFindTitle } from "./find-title";
import { PageActivity } from "./page-activity";
import { OneDriveBadge } from "./onedrive/badge";
import { usePageVisit, type LocalPageInfo } from "./page-visits";
import { FOCUS_DISCUSSIONS } from "@/lib/discussions";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Bell,
  ChevronDown,
  Download,
  History,
  MessageSquare,
  SlidersHorizontal,
  ImagePlus,
  Link as LinkIcon,
  Loader2,
  Globe,
  Lock,
  Smile,
  SpellCheck,
  Star,
} from "lucide-react";
import { PageActionTip, TooltipProvider } from "@/components/ui/tooltip";
import { UndoHistoryControl } from "@/components/undo-history";
import {
  archivePageAction,
  getPageContentAction,
  movePageAction,
  restorePageAction,
  toggleFavoriteAction,
  toggleFollowAction,
  transferPageAction,
  updatePageAction,
} from "@/server/actions/pages";
import {
  duplicatePageAction,
  getPageMenuDataAction,
  type PageEditedInfo,
  type PageMenuData,
} from "@/server/actions/page-menu";
import { setPageTeamspaceAction } from "@/server/actions/teamspaces";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  ActionsMenu,
  type ActionsMenuToggleKey,
} from "@/components/topbar/actions-menu";
import { useCommentNotifications, usePageDiscussionDisplay } from "./discussions/display";
import { sendChatPrompt } from "@/components/topbar/chat-bridge";
import {
  AvatarStack,
  NO_MEMBERS,
  toAvatarUsers,
  type TopbarMember,
} from "@/components/topbar/avatar-stack";
import { useUndoRedo } from "@/components/providers/undo-redo-provider";
import {
  COMMENT_EVENT,
  focusPageBody,
  readAutocorrectPreference,
  writeAutocorrectPreference,
} from "@/lib/editor-events";
import {
  appearanceClasses,
  parseAppearance,
  patchAppearance,
  type PageAppearance,
} from "@/lib/page-appearance";
import { pageIconToCss, parsePageIcon, randomEmoji, type PageIcon } from "@/lib/page-icon";
import {
  buildBreadcrumb,
  type BreadcrumbPage,
} from "@/lib/breadcrumb";
import { COVER_ART } from "@/lib/page-visuals";
import { coverCss, coverKey } from "@/lib/page-cover";
import { PageSkill } from "./skill-controls";
import { InstructionBanner } from "./agent-profile-context";
import { PageDecorationPopover, usePageDecorations } from "@/components/page-decoration-popover";
import { PageCoverBanner } from "@/components/page-cover-banner";
import { PageGlyph } from "@/components/page-glyph";
import { PageSymbol } from "@/components/page-symbol";
import { pageToMarkdown } from "@/lib/serialize";
import type { TextBlock } from "@/lib/text-stats";
import { liveEditors } from "@/lib/live-pages";
import { DUR, Z } from "@/lib/design-tokens";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { contentDirProps } from "@/lib/bidi";
import { toast } from "sonner";

import {
  collectTextBlocks,
  BreadcrumbTrail,
  EMPTY_BREADCRUMB_TRAIL,
  fitDocumentTrail,
  layoutHeaderBreadcrumbs,
  type HeaderCrumb,
  decodeCover,
  lastEditedLabel,
  HEADER_SCROLL_HAIRLINE,
} from "./page-title-model";
export * from "./page-title-model";

const PageExportDialog = dynamic(
  () => import("./page-export-dialog").then(mod => mod.PageExportDialog),
  { ssr: false },
);
const PageInsights = dynamic(
  () => import("./page-insights").then(mod => mod.PageInsights),
  { ssr: false },
);
const ShareDialog = dynamic(
  () => import("@/components/share-dialog").then((mod) => ({ default: mod.ShareDialog })),
  { ssr: false },
);
const NotionImportDialog = dynamic(
  () => import("@/components/notion-import-dialog").then((mod) => ({ default: mod.NotionImportDialog })),
  { ssr: false },
);
const WhoHasAccess = dynamic(
  () => import("@/components/who-has-access").then((mod) => ({ default: mod.WhoHasAccess })),
  { ssr: false },
);

/**
 * Presentational props for {@link PageTitleRow}. Every handler and interactive
 * cluster is injected, so the row stays a pure function of its props and renders
 * identically on the server — which is what the SSR tests exercise.
 */
export type PageTitleRowProps = {
  syncStatus?: ReactNode;
  workspaceSlug: string;
  workspaceName: string;
  pageId: string;
  title: string;
  /** Only the textarea can include an in-progress IME composition. */
  fieldValue?: string;
  database?: boolean;
  icon: PageIcon;
  crumbs: readonly HeaderCrumb[];
  locked: boolean;
  canEdit: boolean;
  favorite: boolean;
  following: boolean;
  followPending?: boolean;
  starPopped?: boolean;
  /** Per-page automatic typo correction; absent hides the toggle. */
  autocorrect?: boolean;
  onToggleAutocorrect?: () => void;
  scrolled: boolean;
  editedLabel?: string | null;
  editedInfo?: PageEditedInfo | null;
  localInfo?: LocalPageInfo;
  onActivity?: (keyboard: boolean) => void;
  activityOpen?: boolean;
  visibilityLabel?: string;
  canComment?: boolean;
  backlinks?: ReactNode;
  onOpenHistory?: () => void;
  /** UI locale for the row's own labels; defaults to English (SSR + tests). */
  locale?: string;
  breadcrumbWidth?: number;
  h1Ref?: React.Ref<HTMLHeadingElement>;
  titleRef?: React.Ref<HTMLTextAreaElement>;
  onTitleChange: (value: string) => void;
  onTitleComposition?: (active: boolean) => void;
  onTitleBlur: () => void;
  onTitleKeyDown: (event: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  onToggleIcon: React.MouseEventHandler<HTMLButtonElement>;
  iconPickerOpen?: boolean;
  onToggleFavorite: () => void;
  onToggleFollow: () => void;
  onCopyLink: () => void;
  onShare: React.MouseEventHandler<HTMLButtonElement>;
  shareOpen?: boolean;
  published?: boolean;
  undoRedo?: ReactNode;
  actions?: ReactNode;
  /** Back/forward controls, injected so the row stays a pure function of props. */
  navHistory?: ReactNode;
  avatars?: ReactNode;
  cover?: ReactNode;
  addCover?: ReactNode;
  /** Classes for the cover/title group; the bar stays outside it so it can stick. */
  headerClassName?: string;
};

/**
 * The page header row — the first thing a user sees.
 *
 * The same breadcrumb trail and title remain in the bar as the document
 * scrolls. Only the hairline changes. The large heading is editable in place.
 * Colours, radii, motion and layering all come from tokens; the seven states
 * (`default`/`hover`/`focus-visible`/`active`/`disabled`/`loading`/`error`) are
 * covered across the controls.
 */
export function PageTitleRow({
  syncStatus,
  workspaceSlug,
  workspaceName,
  pageId,
  title,
  fieldValue = title,
  database = false,
  icon,
  crumbs,
  locked,
  canEdit,
  favorite,
  following,
  followPending = false,
  starPopped = false,
  autocorrect,
  onToggleAutocorrect,
  scrolled,
  editedLabel,
  editedInfo,
  localInfo,
  onActivity,
  activityOpen,
  visibilityLabel,
  canComment = false,
  backlinks,
  onOpenHistory,
  locale = "en",
  breadcrumbWidth,
  h1Ref,
  titleRef,
  onTitleChange,
  onTitleComposition,
  onTitleBlur,
  onTitleKeyDown,
  onToggleIcon,
  iconPickerOpen,
  onToggleFavorite,
  onToggleFollow,
  onCopyLink,
  onShare,
  shareOpen,
  published,
  undoRedo,
  actions,
  navHistory,
  avatars,
  cover,
  addCover,
  headerClassName = "mb-4",
}: PageTitleRowProps) {
  const AccessIcon = published ? Globe : Lock;
  const ShareIcon = localInfo ? Download : AccessIcon;
  const shareLabel = localInfo ? t(locale, "exportHeading") : t(locale, "share");
  const trailHost = useRef<HTMLDivElement>(null);
  const [trailWidth, setTrailWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    const host = trailHost.current;
    // Root pages have no ancestors to fold. Measuring this row during
    // hydration would force layout of the whole document for no change.
    if (!host || crumbs.length < 2 || typeof ResizeObserver === "undefined" || breadcrumbWidth !== undefined) return;
    const measure = () => {
      const label = host.querySelector<HTMLElement>(".document-visibility");
      setTrailWidth(Math.max(0, host.clientWidth - (label?.offsetWidth ?? 0) - 12));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    measure();
    return () => observer.disconnect();
  }, [breadcrumbWidth, crumbs.length, locked, visibilityLabel]);
  const { visible, overflow, at } = trailWidth !== null && breadcrumbWidth === undefined
    ? fitDocumentTrail(crumbs, trailWidth)
    : { ...layoutHeaderBreadcrumbs(crumbs, breadcrumbWidth), at: 1 };
  // Layout always keeps the current page last. Overflow is a single menu
  // before the nearest visible parent, or just after a retained root.
  const ancestors: (HeaderCrumb | null)[] = visible.slice(0, -1);
  if (overflow.length) ancestors.splice(at, 0, null);
  const displayTitle = title.trim() || t(locale, database ? "newDatabase" : "untitled");
  // The title is user-authored: lay it out on its own base direction so a
  // Hebrew/Arabic name in an English page (or a Latin name in `ar`) keeps its
  // punctuation on the correct side. An empty title stays `auto` and follows
  // the document direction.
  const titleDirection = contentDirProps(title);
  const iconStyle = pageIconToCss(icon);
  const tools = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      if (!tools.current?.open || !(event.target instanceof Element)) return;
      if (!tools.current.contains(event.target) && !event.target.closest('[data-radix-popper-content-wrapper]')) tools.current.open = false;
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, []);


  return (
    <>
      <div
        className={cn(
          "document-bar sticky top-0 flex items-center justify-between gap-2 bg-bg u-colors",
          scrolled ? "border-b border-border" : "border-b border-transparent",
        )}
        style={{ zIndex: Z.sticky }}
        data-testid="page-title-bar"
        data-page-updated={editedInfo?.updatedAt}
        data-page-editor={editedInfo?.lastEditedBy ?? undefined}
      >
        <div ref={trailHost} className="flex min-w-0 flex-1 items-center gap-2">
          {navHistory && (
            <div className="flex shrink-0 items-center max-[380px]:hidden">
              {navHistory}
            </div>
          )}
          <nav
            aria-label={t(locale, "blockBreadcrumb")}
            className="document-trail flex min-w-0 items-center gap-1 text-sm text-muted"
          >
            <span className="document-ancestors contents">
              <a href={`/w/${workspaceSlug}`} className="focus-ring sr-only focus:not-sr-only">
                {workspaceName}
              </a>
              {ancestors.map((crumb) => (
                <span key={crumb?.id ?? "overflow"} className="flex min-w-0 items-center gap-1">
                  {crumb ? (
                    <Link
                      href={`/w/${workspaceSlug}/${crumb.id}`}
                      className="focus-ring u-colors flex min-w-0 items-center gap-1.5 rounded-control px-1 py-1 text-fg hover:bg-surface-2"
                      title={crumb.label}
                    >
                      {crumb.icon && <PageGlyph icon={crumb.icon} />}
                      <span dir="auto" className="max-w-40 truncate">{crumb.label}</span>
                    </Link>
                  ) : (
                    <Popover>
                      <PopoverTrigger asChild>
                        <button
                          type="button"
                          data-testid="breadcrumb-overflow"
                          aria-label={locale.startsWith("zh") ? "显示另 " + overflow.length + " 个页面" : `Show ${overflow.length} more ${
                            overflow.length === 1 ? "page" : "pages"
                          }`}
                          className="focus-ring u-colors flex shrink-0 items-center rounded-control px-1 text-muted hover:bg-surface-2 hover:text-fg"
                        >
                          …
                        </button>
                      </PopoverTrigger>
                      <PopoverContent align="start" className="w-auto min-w-40 max-w-64 p-0 py-1 text-sm text-fg">
                        <ul>
                          {overflow.map((hidden) => (
                            <li key={hidden.id}>
                              <Link
                                href={`/w/${workspaceSlug}/${hidden.id}`}
                                className="focus-ring u-colors flex items-center gap-1.5 px-3 py-1 hover:bg-surface-2"
                                title={hidden.label}
                              >
                                {hidden.icon && <PageGlyph icon={hidden.icon} />}
                                <span dir="auto" className="truncate">{hidden.label}</span>
                              </Link>
                            </li>
                          ))}
                        </ul>
                      </PopoverContent>
                    </Popover>
                  )}
                  <span aria-hidden className="shrink-0 font-normal text-[var(--border)]">/</span>
                </span>
              ))}
            </span>
            <button
              type="button"
              aria-current="page"
              className="focus-ring flex min-w-0 items-center gap-1.5 rounded-control px-1 py-1 text-fg hover:bg-surface-2"
              onClick={() => titleRef && typeof titleRef === "object" && titleRef.current?.focus()}
            >
              {icon.kind !== "none" && <PageGlyph icon={icon.value} />}
              <span dir={titleDirection.dir} className={cn("truncate", titleDirection.className)}>
                {displayTitle}
              </span>
            </button>
            {!localInfo && visibilityLabel && !locked && (
              <button type="button" onClick={onShare} aria-haspopup="dialog" aria-expanded={shareOpen} className="document-visibility focus-ring flex shrink-0 items-center gap-1 rounded-control px-1.5 py-1 hover:bg-surface-2">
                <AccessIcon className="size-3.5" aria-hidden />{visibilityLabel}<ChevronDown className="size-3" aria-hidden />
              </button>
            )}
            {locked && (
              <span
                className="flex shrink-0 items-center rounded-sm px-1 text-muted"
                role="img"
                aria-label={t(locale, "pageLocked")}
                title={t(locale, "pageLockedHint")}
              >
                <Lock className="h-3.5 w-3.5" aria-hidden />
              </span>
            )}
          </nav>
        </div>

        <div className="document-actions flex shrink-0 items-center gap-1">
          <div id={"review-mode-" + pageId} className="empty:hidden" />
          {syncStatus}
          {localInfo && editedInfo && onActivity && (
            <PageActivity key={pageId} pageId={pageId} locale={locale} info={localInfo} edited={editedInfo}
              expanded={Boolean(activityOpen)} openUpdates={onActivity} />
          )}
          <details className="document-tools relative" data-menu-only={localInfo ? "" : undefined} ref={tools}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.currentTarget.open = false;
                event.preventDefault();
                event.stopPropagation();
                const target = localInfo
                  ? event.currentTarget.closest(".document-actions")?.querySelector<HTMLElement>("[data-actions-trigger]")
                  : event.currentTarget.querySelector("summary");
                target?.focus();
              }
            }}
          >
            <summary hidden={Boolean(localInfo)} suppressHydrationWarning className="focus-ring flex cursor-pointer list-none items-center gap-1 rounded-control px-2 py-1 text-sm hover:bg-surface-2" aria-label={desktopLabel(locale, "Editing controls")} title={editedLabel ?? desktopLabel(locale,"Editing controls")}>
              {!localInfo && <span className="document-edited" suppressHydrationWarning>{editedLabel?.split(locale.startsWith("zh") ? " · " : " by ")[0] || desktopLabel(locale,"Editing")}</span>}
              <SlidersHorizontal className="document-tools-icon size-4" />
            </summary>
            <div className="document-tools-panel surface-raised absolute end-0 top-full mt-1 w-72 animate-rise p-1.5 text-sm">
              <p className="px-2 py-1.5 text-xs text-muted" suppressHydrationWarning>{editedLabel || workspaceName}</p>
              {avatars}
          <button
            type="button"
            aria-label={following ? t(locale, "unfollowPage") : t(locale, "followPage")}
            aria-pressed={following}
            aria-busy={followPending || undefined}
            title={following ? t(locale, "following") : t(locale, "follow")}
            disabled={followPending}
            onClick={onToggleFollow}
            className={cn(
              "focus-ring u-interactive flex h-8 w-8 items-center justify-center rounded-control text-muted sm:h-7 sm:w-7 hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50",
              following && "text-fg",
              followPending && "animate-pulse-soft",
            )}
          >
            {followPending ? (
              <Loader2 className="h-4 w-4" aria-hidden />
            ) : (
              <Bell className={cn("h-4 w-4", following && "fill-current")} aria-hidden />
            )}
            <span>{following ? t(locale, "unfollowPage") : t(locale, "followPage")}</span>
          </button>
          {onToggleAutocorrect ? (
            <button
              type="button"
              aria-label={autocorrect ? "Turn autocorrect off" : "Turn autocorrect on"}
              aria-pressed={autocorrect === true}
              title={autocorrect ? "Autocorrect is on" : "Autocorrect is off"}
              onClick={onToggleAutocorrect}
              className={cn(
                "focus-ring u-interactive flex h-8 w-8 items-center justify-center rounded-control text-muted hover:bg-surface-2 sm:h-7 sm:w-7",
                autocorrect && "bg-surface-2 text-fg",
              )}
            >
              <SpellCheck className="h-4 w-4" aria-hidden />{autocorrect ? "Turn autocorrect off" : "Turn autocorrect on"}
            </button>
          ) : null}
              {onOpenHistory && (
                <button type="button" onClick={() => { if (tools.current) tools.current.open = false; onOpenHistory(); }}>
                  <History className="size-4" />{t(locale, "history")}
                </button>
              )}
              {undoRedo}
              <div id={"editor-tools-" + pageId} className="document-editor-tools" />
            </div>
          </details>
          <button
            type="button"
            aria-label={shareLabel}
            onClick={onShare}
            aria-haspopup="dialog"
            aria-expanded={shareOpen}
            className="focus-ring u-interactive flex h-8 items-center gap-1 rounded-control px-2 sm:h-7 text-sm text-muted hover:bg-surface-2"
          >
            <ShareIcon className="h-3.5 w-3.5" aria-hidden />
            <span className="hidden sm:inline">{shareLabel}</span>
          </button>
          {!localInfo && <button
            type="button"
            aria-label={t(locale, "copyLink")}
            title={t(locale, "copyLink")}
            onClick={onCopyLink}
            className="focus-ring u-interactive hidden h-8 w-8 items-center justify-center rounded-control text-muted hover:bg-surface-2 sm:flex sm:h-7 sm:w-7"
          >
            <LinkIcon className="h-4 w-4" aria-hidden />
          </button>}
          <div id={"discussion-button-"+pageId} className="empty:hidden" />
          <TooltipProvider delayDuration={400}>
            <PageActionTip label={favorite ? t(locale, "removeFromFavorites") : t(locale, "addToFavorites")}>
              <button
                type="button"
                aria-label={favorite ? t(locale, "removeFromFavorites") : t(locale, "addToFavorites")}
                aria-pressed={favorite}
                onClick={onToggleFavorite}
                className={cn(
                  "focus-ring u-interactive flex h-8 w-8 items-center justify-center rounded-control text-muted sm:h-7 sm:w-7 hover:bg-surface-2",
                  favorite && "text-warning",
                )}
              >
                <Star
                  className={cn("h-4 w-4", favorite && "fill-current")}
                  style={
                    starPopped
                      ? { animation: "scale-in var(--dur-2) var(--ease-spring) both" }
                      : undefined
                  }
                  aria-hidden
                />
              </button>
            </PageActionTip>
            {actions}
          </TooltipProvider>
        </div>
      </div>

      <InstructionBanner pageId={pageId} locale={locale}/>
      <header className={cn("document-header", headerClassName)} data-cover={Boolean(cover)} data-icon={icon.kind}>
        {cover}

        <div className="document-heading group/title relative">
          <div className="document-decoration flex items-center gap-1">
            <span className="inline-flex items-center">
              {icon.kind !== "none" ? (
                <button
                  type="button"
                  disabled={!canEdit}
                  onClick={onToggleIcon}
                  aria-haspopup="dialog"
                  aria-expanded={!!iconPickerOpen}
                  aria-label={t(locale, "changeIcon")}
                  className={cn(
                    "focus-ring u-interactive rounded-control p-0.5 leading-none hover:bg-surface-2 disabled:cursor-not-allowed",
                    "document-icon",
                    icon.kind === "image" && "bg-cover bg-center bg-no-repeat",
                  )}
                  style={iconStyle}
                >
                  {icon.kind === "emoji" ? icon.value : icon.kind === "symbol" ? <PageSymbol value={icon.value} /> : null}
                </button>
              ) : canEdit ? (
                <button
                  type="button"
                  onClick={onToggleIcon}
                  aria-haspopup="dialog"
                  aria-expanded={!!iconPickerOpen}
                  aria-label={t(locale, "addIcon")}
                  className="focus-ring u-colors flex items-center gap-1 rounded-control px-1 py-0.5 text-sm text-muted opacity-0 hover:bg-surface-2 hover:text-fg focus-visible:opacity-100 group-hover/title:opacity-100"
                >
                  <Smile className="h-4 w-4" aria-hidden /> {desktopLabel(locale, "Add icon")}
                </button>
              ) : null}
            </span>
            {addCover}
            {canEdit && <span className="empty:hidden" data-description-toggle=""/>}
            {backlinks}
            {canComment && (
              <button className="focus-ring flex items-center gap-1 rounded-control px-1.5 py-1 text-sm text-muted hover:bg-surface-2 hover:text-fg"
                type="button" onClick={() => window.dispatchEvent(new CustomEvent(COMMENT_EVENT, { detail: {pageId} }))}>
                <MessageSquare className="size-4" />{desktopLabel(locale, "Add comment")}
              </button>
            )}
          </div>
          <h1 ref={h1Ref} data-print-title={title} dir={titleDirection.dir} className="scroll-mt-16">
            <textarea
              ref={titleRef}
              data-title-page={pageId}
              maxLength={500}
              aria-label={t(locale, "pageTitle")}
              aria-roledescription={t(locale, "pageTitleRoleDescription")}
              value={fieldValue}
              dir={contentDirProps(fieldValue).dir}
              readOnly={!canEdit}
              placeholder={t(locale, database ? "newDatabase" : "newPage")}
              rows={1}
              spellCheck
              onChange={(event) => onTitleChange(event.target.value)}
              onCompositionStart={() => onTitleComposition?.(true)}
              onCompositionEnd={(event) => {
                onTitleComposition?.(false);
                onTitleChange(event.currentTarget.value);
                if (document.activeElement !== event.currentTarget) onTitleBlur();
              }}
              onBlur={onTitleBlur}
              onKeyDown={onTitleKeyDown}
              className="latent-page-title w-full resize-none overflow-hidden bg-transparent text-page-title font-semibold tracking-title text-fg outline-none placeholder:text-muted/40"
            />
          </h1>
          <PageSkill pageId={pageId}/>
        </div>
      </header>
    </>
  );
}

export function PageTitle({
  locale = "en",
  database = false,
  localInfo,
  pageId,
  workspaceId,
  workspaceSlug,
  workspaceName,
  initialTitle,
  edited: serverEdit,
  initialIcon,
  initialCover,
  initialFavorite,
  initialFullWidth,
  initialSmallText,
  initialFont,
  initialLineSpacing = "normal",
  initialAppearance,
  initialSharedToken,
  canShare = false,
  initialFollowing,
  initialLocked,
  canComment = false,
  backlinks,
  visibilityLabel,
  breadcrumbTrail = EMPTY_BREADCRUMB_TRAIL,
  workspaces = [],
  teamspaces = [],
  members = NO_MEMBERS,
  editable,
}: {
  pageId: string;
  workspaceId: string;
  workspaceSlug: string;
  workspaceName: string;
  localInfo?: LocalPageInfo;
  initialTitle: string;
  database?: boolean;
  edited: PageEditedInfo;
  initialIcon: string | null;
  initialCover: string | null;
  initialFavorite: boolean;
  initialFullWidth: boolean;
  initialSmallText: boolean;
  initialFont: string;
  /** Persisted line-spacing preset (`Page.lineSpacing`); parseAppearance sanitizes the raw column value. */
  initialLineSpacing?: string;
  /** Forward-compatible seed for the full appearance JSON once persisted. */
  initialAppearance?: unknown;
  initialSharedToken: string | null;
  canShare?: boolean;
  initialFollowing: boolean;
  initialLocked: boolean;
  canComment?: boolean;
  backlinks?: ReactNode;
  visibilityLabel?: string;
  /**
   * Ancestor trail from the route (`getAncestorTrail`, root → … → parent).
   * Optional and additive: when omitted the header keeps the two static
   * workspace/title crumbs.
   */
  breadcrumbTrail?: BreadcrumbTrail;
  workspaces?: { id: string; name: string; slug: string }[];
  /** Workspace members; resolved into the topbar presence/avatar stack. */
  members?: readonly TopbarMember[];
  teamspaces?: { id: string; name: string; icon: string | null }[];
  editable: boolean;
  locale?: string;
}) {
  const router = useRouter();
  const workspacePages = useWorkspacePages();
  const confirmTitle = useContext(ConfirmedPageTitle);
  const deferredTitleRefresh = useRef(false);
  const [, startTransition] = useTransition();
  // A background document save skips route refresh. Keep the activity label
  // and block menu in step with the database, including on history return.
  const savedAt = useSyncExternalStore(subscribeLocalEdits, () => localEditTime(pageId), () => undefined);
  const edited = localInfo && savedAt && savedAt > serverEdit.updatedAt
    ? { updatedAt: savedAt, lastEditedBy: localInfo.name }
    : serverEdit;
  // Keep the stored name for search and conflict checks, but let the field
  // show an actual placeholder. Don't treat other languages as placeholders.
  const defaultTitle = t(locale, database ? "newDatabase" : "untitled");
  const serverTitle = initialTitle === defaultTitle || initialTitle === t(locale, "untitled") ? "" : initialTitle;
  const [title, setTitle] = useState(serverTitle);
  // Keep the last confirmed edit (even before its save finishes) in the
  // breadcrumb, find index and print output. Only size the field to marked text.
  const [markedTitle, setMarkedTitle] = useState<string | null>(null);
  const fieldValue = markedTitle ?? title;
  const [titleWriter] = useState(() => pageTitleSave(initialTitle));
  const [autocorrect, setAutocorrect] = useState(false);
  const [icon, setIcon] = useState(initialIcon);
  const [cover, setCover] = useState(initialCover);
  const [favorite, setFavorite] = useState(initialFavorite);
  const [fullWidth, setFullWidth] = useState(initialFullWidth);
  const [appearance, setAppearance] = useState<PageAppearance>(() =>
    initialAppearance !== undefined
      ? parseAppearance(initialAppearance)
      : parseAppearance({
          fontSize: initialSmallText ? "small" : "default",
          font: initialFont,
          lineSpacing: initialLineSpacing,
        }),
  );
  const [shareToken, setShareToken] = useState(initialSharedToken);
  const [following, setFollowing] = useState(initialFollowing);
  const [locked, setLocked] = useState(initialLocked);
  const storedCover = useMemo(() => decodeCover(cover), [cover]);
  // A server-side edit updates the document without remounting the title.
  // Preserve a draft being typed while the assistant works.
  const previousServerTitle = useRef(serverTitle);
  useEffect(() => {
    const previous = previousServerTitle.current;
    previousServerTitle.current = serverTitle;
    if (titleWriter.receive(initialTitle))
      setTitle(current => current === previous ? serverTitle : current);
  }, [serverTitle, initialTitle, titleWriter]);
  useEffect(() => setIcon(initialIcon), [initialIcon]);
  useEffect(() => setCover(initialCover), [initialCover]);
  useEffect(() => setFavorite(initialFavorite), [initialFavorite]);
  useEffect(() => setFollowing(initialFollowing), [initialFollowing]);
  useEffect(() => setFullWidth(initialFullWidth), [initialFullWidth]);
  // A locked page is read-only even for otherwise-editable members; the server
  // already folds `!page.locked` into `editable`, but the lock can also flip at
  // runtime through the actions menu before the route refreshes.
  const canEdit = editable && !locked;
  const decoration = usePageDecorations(canEdit);
  const { picker, pickerOpen, setPickerOpen, showPicker } = decoration;
  const titleRef = useRef<HTMLTextAreaElement | null>(null);
  const h1Ref = useRef<HTMLHeadingElement | null>(null);

  // Autocorrect is per page and off by default. localStorage is the right
  // scope here: it follows the page across reloads but never leaks into a
  // shared server preference.
  useEffect(() => {
    setAutocorrect(readAutocorrectPreference(pageId));
  }, [pageId]);

  const toggleAutocorrect = () => {
    const next = !autocorrect;
    setAutocorrect(next);
    writeAutocorrectPreference(pageId, next);
  };
  const [scrolled, setScrolled] = useState(false);
  const [starPopped, setStarPopped] = useState(false);
  const [followPending, setFollowPending] = useState(false);
  const [accessOpen, setAccessOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const shareAnchor = useRef<HTMLButtonElement | null>(null);
  const [shareLoaded, setShareLoaded] = useState(false);
  const [exportState, setExportState] = useState<"idle"|"open"|"closed">("idle");
  const [importOpen, setImportOpen] = useState(false);
  const [importLoaded, setImportLoaded] = useState(false);
  usePageVisit(pageId,localInfo?.userId);
  const [insights, setInsights] = useState<"updates" | "analytics" | null>(null);
  const focusInsights = useRef(false);
  const openInsights = (tab: "updates" | "analytics", keyboard = false) => {
    focusInsights.current = keyboard;
    window.dispatchEvent(new CustomEvent(FOCUS_DISCUSSIONS, { detail: { insights: pageId } }));
    setInsights(tab);
  };
  useEffect(() => {
    if(!insights)return;
    const switchPane=(event:Event)=>{
      if((event as CustomEvent).detail?.insights !== pageId)setInsights(null);
    };
    window.addEventListener(FOCUS_DISCUSSIONS, switchPane);
    return ()=>window.removeEventListener(FOCUS_DISCUSSIONS,switchPane);
  },[insights,pageId]);
  const [menuData, setMenuData] = useState<PageMenuData | null>(null);
  const [blocks, setBlocks] = useState<TextBlock[] | null>(null);

  // The two legacy booleans now read through the appearance engine.
  const smallText = appearance.fontSize === "small";
  const font = appearance.font;

  // Global undo/redo (mounted by the root layout) drives the topbar controls.
  const {
    history,
    undoTo: undoGlobalTo,
    redoTo: redoGlobalTo,
    push: pushGlobal,
  } = useUndoRedo();

  // Workspace members → the presence/avatar stack model (src/lib/avatars.ts).
  const avatarUsers = useMemo(() => toAvatarUsers(members), [members]);

  // A stored icon is either an emoji glyph or an http(s) image URL; classify it
  // so `PageTitleRow` shows text for the former and a CSS background for the
  // latter, instead of spilling a raw URL into the heading.
  const pageIcon = parsePageIcon(icon);

  // Ancestor header trail: only the route-supplied ancestors are chained; with
  // no trail the render falls back to the workspace/title crumbs. The engine
  // walk is cycle-safe and fail-closed; a deep chain is folded into an overflow
  // menu by `PageTitleRow` (width-budgeted), never truncated to an ellipsis.
  const crumbs = useMemo<HeaderCrumb[]>(() => {
    if (breadcrumbTrail.length === 0) return [];
    const pages: BreadcrumbPage[] = breadcrumbTrail.map((ancestor, index) => ({
      id: ancestor.id,
      parentId: index === 0 ? null : breadcrumbTrail[index - 1].id,
      title: ancestor.title,
    }));
    pages.push({
      id: pageId,
      parentId: breadcrumbTrail[breadcrumbTrail.length - 1].id,
      title,
    });
    return buildBreadcrumb(pages, pageId).map((crumb) => {
      // Use only icons already available to this viewer. The current page
      // can have an optimistic icon change that hasn't reached the tree yet.
      const value = crumb.id === pageId ? icon : workspacePages.get(crumb.id)?.icon;
      return { ...crumb, icon: parsePageIcon(value ?? null).value || null };
    });
  }, [breadcrumbTrail, pageId, title, icon, workspacePages]);

  const [showPageDiscussions] = usePageDiscussionDisplay(pageId);
  const [notifyLevel, setNotifyLevel] = useCommentNotifications(pageId);

  // The bar is always sticky, including when returning to a saved offset.
  // No heading measurements or title swaps are needed during scrolling.
  useEffect(() => {
    const container = h1Ref.current?.closest<HTMLElement>(".workspace-main") ?? document.getElementById("main");
    if (!container) return;
    let previous: boolean | undefined;
    const update = () => {
      const next = container.scrollTop > HEADER_SCROLL_HAIRLINE;
      if (previous === next) return;
      previous = next;
      setScrolled(next);
    };
    update();
    container.addEventListener("scroll", update, { passive: true });
    return () => container.removeEventListener("scroll", update);
  }, [pageId]);

  /**
   * The caret starts in the title of a page that has no name yet — the first
   * thing anybody writes on a new page. The placeholder title (`""` in state) is
   * the signal; `autofocusedPage` keeps it to one attempt per page, so leaving
   * the field is permanent and a re-render never steals focus back.
   */
  const autofocusedPage = useRef<string | null>(null);
  useEffect(() => {
    if (!canEdit || autofocusedPage.current === pageId) return;
    autofocusedPage.current = pageId;
    if (title !== "") return;
    const field = titleRef.current;
    if (!field) return;
    field.focus();
    // Caret at the end of the (empty) value, so typing appends.
    field.setSelectionRange(field.value.length, field.value.length);
  }, [canEdit, pageId, title]);

  // Let the browser size the title during column and chat transitions.
  // In older WebKit, avoid synchronously resizing the observed heading.
  useLayoutEffect(() => {
    const field = titleRef.current;
    if (!field) return;
    if (CSS.supports("field-sizing: content")) return;
    const size = () => {
      field.style.height = "auto";
      field.style.height = field.scrollHeight + "px";
    };
    size();
    let frame = 0;
    let width = field.clientWidth;
    const observer = new ResizeObserver(() => {
      if (width === field.clientWidth) return;
      width = field.clientWidth;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(size);
    });
    observer.observe(field);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [fieldValue, icon, cover]);

  // Undo, redo, and edits in another window arrive as new server props.
  useEffect(() => setCover(initialCover), [initialCover]);
  useEffect(() => setIcon(initialIcon), [initialIcon]);

  // Keep the full-width toggle truthful to the server after a refresh: the
  // local state flips optimistically for the menu, then reconciles with the
  // value the route re-rendered from `Page.fullWidth`.
  useEffect(() => {
    setFullWidth(initialFullWidth);
  }, [initialFullWidth]);

  // Line spacing is server-backed (`Page.lineSpacing`) and seeded through the
  // appearance state above; no localStorage layer remains. A server
  // `initialAppearance` still wins when present.

  const recordEffectUndo = (
    label: string,
    onUndo: () => void | Promise<void>,
    onRedo: () => void | Promise<void>,
  ) =>
    pushGlobal({
      id: crypto.randomUUID(),
      label,
      apply: (state) => state,
      invert: (state) => state,
      at: Date.now(),
      onUndo,
      onRedo,
    });

  // Save once: a transport failure can arrive after a write was committed.
  const persistPage = async (patch: Record<string, unknown>) => {
    try {
      const result = await updatePageAction(pageId, patch);
      if (!("error" in result)) return true;
      toast.error(result.error);
    } catch {
      toast.error(t(locale, "saveFailed"));
    }
    return false;
  };

  const recordPageUndo = (
    label: string,
    undoPatch: Record<string, unknown>,
    redoPatch: Record<string, unknown>,
  ) =>
    recordEffectUndo(
      label,
      async () => {
        if (await persistPage(undoPatch)) router.refresh();
      },
      async () => {
        if (await persistPage(redoPatch)) router.refresh();
      },
    );

  const save = (
    patch: Record<string, unknown>,
    revalidate = true,
    after?: () => void,
    rollback?: () => void,
  ) =>
    startTransition(async () => {
      if (!(await persistPage(patch))) {
        rollback?.();
        return;
      }
      after?.();
      if (revalidate) router.refresh();
    });

  const saveTitle = () => {
    if (titleWriter.composing()) return Promise.resolve(false);
    if (!canEdit) return Promise.resolve(!titleWriter.dirty());
    if (!database && !title.trim()) {
      const name = titleWriter.current();
      setTitle(name === t(locale, "untitled") ? "" : name);
    }
    const rename = async (previous: string, next: string) => {
      if (localInfo) {
        try {
          const result = await saveDesktopTitle(workspaceId, pageId, next, previous, locale);
          if ("error" in result) {
            toast.error(result.error);
            return false;
          }
        } catch {
          toast.error(t(locale, "saveFailed"));
          return false;
        }
      } else if (!(await persistPage({ title: next, ifTitleMatches: previous }))) {
        return false;
      }
      savedRow({ rowId: pageId });
      recordPageUndo("Rename page", { title: previous }, { title: next });
      if (localInfo && confirmTitle && titleRef.current === document.activeElement) {
        confirmTitle(pageId, next);
        deferredTitleRefresh.current = true;
      } else {
        deferredTitleRefresh.current = false;
        refreshIfStaying(() => router.refresh());
      }
      return true;
    };
    return titleWriter.save((previous, next) => localInfo
      ? saveInOrder(pageId, () => rename(previous, next))
      : rename(previous, next));
  };
  // The registration spans a mounted field. Re-rendering during input
  // must not be mistaken for a tab close or restart the idle timer.
  const latestSaveTitle = useRef(saveTitle);
  useLayoutEffect(() => { latestSaveTitle.current = saveTitle; });
  useLayoutEffect(() => registerTitle(titleWriter, () => latestSaveTitle.current()), [titleWriter]);
  usePublishFindTitle(titleRef,title);

  const pickIcon = (next: string | null) => {
    setPickerOpen(false);
    if (!canEdit || next === icon) return;
    const previous = icon;
    setIcon(next);
    save({ icon: next }, true,
      () => recordPageUndo("Change page icon", { icon: previous }, { icon: next }),
      () => setIcon(current => current === next ? previous : current),
    );
  };

  const pickCover = (next: string | null) => {
    setPickerOpen(false);
    if (!canEdit || next === cover) return;
    const previous = cover;
    setCover(next);
    save({ coverUrl: next }, true,
      () => recordPageUndo("Change page cover", { coverUrl: previous }, { coverUrl: next }),
      () => setCover(current => current === next ? previous : current),
    );
  };

  // Optimistic follow toggle: the bell flips immediately and shows a pending
  // (pulsing) state until the server confirms, then reconciles with its answer.
  const toggleFollow = () => {
    if (followPending) return;
    setFollowPending(true);
    const optimistic = !following;
    setFollowing(optimistic);
    startTransition(async () => {
      try {
        const result = await toggleFollowAction(workspaceId, pageId);
        if ("ok" in result) {
          setFollowing(result.following);
          toast.success(result.following ? "Following page" : "Unfollowed");
        } else {
          setFollowing(!optimistic);
          toast.error(result.error);
        }
        router.refresh();
      } finally {
        setFollowPending(false);
      }
    });
  };

  // Star toggle with a small spring "pop": the glyph re-animates on every flip.
  const toggleFavorite = () => {
    const optimistic = !favorite;
    setFavorite(optimistic);
    setStarPopped(true);
    window.setTimeout(() => setStarPopped(false), DUR.slow);
    startTransition(async () => {
      const result = await toggleFavoriteAction(workspaceId, pageId);
      if ("ok" in result) {
        setFavorite(result.favorite);
        recordEffectUndo(
          "Favorite page",
          async () => {
            await toggleFavoriteAction(workspaceId, pageId);
            router.refresh();
          },
          async () => {
            await toggleFavoriteAction(workspaceId, pageId);
            router.refresh();
          },
        );
      } else toast.error(result.error);
      router.refresh();
    });
  };

  // ---- Actions menu handlers ---------------------------------------------
  const copyLink = async () => {
    try {
      const current = new URL(window.location.href);
      if (current.pathname.includes("/peek/")) {
        const view = current.searchParams.get(h1Ref.current?.closest(".document-peek") ? "pv" : "v");
        current.pathname = "/w/" + encodeURIComponent(workspaceSlug) + "/" + encodeURIComponent(pageId);
        current.search = view ? "?v=" + encodeURIComponent(view) : "";
        current.hash = "";
      }
      await navigator.clipboard.writeText(current.href);
      toast.success("Link copied to clipboard");
    } catch {
      toast.error("Could not copy link");
    }
  };

  const copyPageContents = async () => {
    try {
      const result = await getPageContentAction(pageId);
      if ("error" in result) throw new Error(result.error);
      const markdown = pageToMarkdown(result.title || title, result.content);
      await navigator.clipboard.writeText(markdown);
      toast.success("Page contents copied");
    } catch {
      toast.error("Could not copy page contents");
    }
  };

  const countedDocument = useRef<unknown>(null);
  const fetchMenuData = () => {
    getPageMenuDataAction(pageId).then((result) => {
      if ("updatedAt" in result) setMenuData(result);
    });
    // Reuse the immutable document when it is mounted. Reopening the menu
    // should neither download the document nor count an unchanged page again.
    const editor = liveEditors.get(pageId)?.editor;
    if (editor && !editor.isDestroyed) {
      const doc = editor.state.doc;
      if (doc === countedDocument.current) return;
      countedDocument.current = doc;
      requestAnimationFrame(() => {
        if (countedDocument.current === doc) setBlocks(collectTextBlocks(doc.toJSON()));
      });
      return;
    }
    countedDocument.current = null;
    getPageContentAction(pageId).then((result) => {
      if (!("error" in result) && !countedDocument.current) setBlocks(collectTextBlocks(result.content));
    });
  };

  const duplicate = () =>
    startTransition(async () => {
      const result = await duplicatePageAction(pageId);
      if ("ok" in result) {
        toast.success("Duplicated");
        router.push(`/w/${workspaceSlug}/${result.id}`);
        router.refresh();
      } else {
        toast.error(result.error);
      }
    });

  const moveTo = (targetId: string | null) =>
    startTransition(async () => {
      const previousParent = breadcrumbTrail.at(-1)?.id ?? null;
      if (previousParent === targetId) return;
      const placement = previousPlacement(workspacePages.values(), pageId, previousParent);
      const result = await movePageAction(pageId, targetId);
      if ("ok" in result) {
        recordEffectUndo(
          "Move page",
          async () => {
            const undone = await movePageAction(pageId, previousParent, placement);
            if ("error" in undone) toast.error(undone.error);
            router.refresh();
          },
          async () => {
            await movePageAction(pageId, targetId);
            router.refresh();
          },
        );
        toast.success("Page moved");
        router.refresh();
      } else {
        toast.error(result.error);
      }
    });

  const trash = () =>
    startTransition(async () => {
      const result = await archivePageAction(pageId);
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      recordEffectUndo(
        "Move page to trash",
        async () => {
          await restorePageAction(pageId);
          router.refresh();
        },
        async () => {
          await archivePageAction(pageId);
          router.refresh();
        },
      );
      toast.success("Moved to trash");
      // The page being viewed is now gone. Leave its route before a refresh can
      // render the deleted page as a 404: go to the parent when there is one,
      // otherwise the workspace home.
      const parentId = breadcrumbTrail.at(-1)?.id ?? null;
      router.push(
        parentId ? `/w/${workspaceSlug}/${parentId}` : `/w/${workspaceSlug}`,
      );
    });

  const undoEditor = () => {
    const editor = h1Ref.current?.closest(".document-root")?.querySelector<HTMLElement>(".ProseMirror");
    if (!editor) {
      toast.error("Nothing to undo here");
      return;
    }
    editor.focus();
    editor.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "z",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
  };

  const scrollToHistory = () => {
    document.getElementById("history-" + pageId)?.click();
  };

  // Single funnel for the page-appearance engine. The sanitized patch is
  // applied locally first, then every field the page model understands
  // (smallText, font, lineSpacing) is persisted through the update action, so
  // a reload re-seeds from the server.
  const applyAppearance = (patch: Partial<PageAppearance>) => {
    const next = patchAppearance(appearance, patch);
    setAppearance(next);
    const persisted: Record<string, unknown> = {};
    if (patch.fontSize !== undefined || patch.font !== undefined) {
      persisted.smallText = next.fontSize === "small";
      persisted.font = next.font;
    }
    if (patch.lineSpacing !== undefined) {
      persisted.lineSpacing = next.lineSpacing;
    }
    if (Object.keys(persisted).length > 0) save(persisted);
  };

  const applyStyle = (value: string) => {
    if (value === "default" || value === "serif" || value === "mono") {
      applyAppearance({ font: value });
    }
  };

  const applyToggle = (key: ActionsMenuToggleKey) => {
    if (key === "smallText") {
      applyAppearance({
        fontSize: appearance.fontSize === "small" ? "default" : "small",
      });
    } else if (key === "fullWidth") {
      const next = !fullWidth;
      setFullWidth(next);
      save({ fullWidth: next }, true, () =>
        recordPageUndo("Page width", { fullWidth }, { fullWidth: next }),
      );
    } else {
      const next = !locked;
      setLocked(next);
      save({ locked: next }, true, () =>
        recordPageUndo("Page lock", { locked }, { locked: next }),
      );
    }
  };

  const transferToWorkspace = (targetWorkspaceId: string) =>
    startTransition(async () => {
      const target = workspaces.find(
        (candidate) => candidate.id === targetWorkspaceId,
      );
      const result = await transferPageAction(pageId, targetWorkspaceId);
      if ("ok" in result) {
        toast.success(`Moved to ${target?.name ?? "workspace"}`);
        if (target) router.push(`/w/${target.slug}`);
        router.refresh();
      } else {
        toast.error(result.error);
      }
    });

  const moveToTeamspace = (teamspaceId: string | null) =>
    startTransition(async () => {
      const result = await setPageTeamspaceAction(pageId, teamspaceId);
      if ("ok" in result) {
        if (teamspaceId) {
          const teamspace = teamspaces.find((item) => item.id === teamspaceId);
          toast.success(`Moved to ${teamspace?.name ?? "teamspace"}`);
        } else {
          toast.success("Removed from teamspace");
        }
        router.refresh();
      } else {
        toast.error(result.error);
      }
    });

  return (
    <>
      <PageTitleRow
        database={database}
        syncStatus={localInfo && <OneDriveBadge workspaceId={workspaceId} slug={workspaceSlug} locale={locale} />}
        headerClassName={cn(...appearanceClasses(appearance), fullWidth && "document-expanded")}
        canComment={canComment && showPageDiscussions}
        backlinks={backlinks}
        localInfo={localInfo}
        visibilityLabel={visibilityLabel}
        onActivity={(keyboard) => openInsights("updates", keyboard)}
        activityOpen={Boolean(insights)}
        onOpenHistory={scrollToHistory}
        workspaceSlug={workspaceSlug}
        workspaceName={workspaceName}
        pageId={pageId}
        title={title}
        fieldValue={fieldValue}
        icon={pageIcon}
        crumbs={crumbs}
        locked={locked}
        canEdit={canEdit}
        favorite={favorite}
        following={following}
        followPending={followPending}
        starPopped={starPopped}
        autocorrect={autocorrect}
        onToggleAutocorrect={toggleAutocorrect}
        scrolled={scrolled}
        locale={locale}
        editedInfo={edited}
        editedLabel={lastEditedLabel(edited, members, new Date(), locale)}
        h1Ref={h1Ref}
        titleRef={titleRef}
        onTitleChange={value => {
          if (titleWriter.composing()) {
            setMarkedTitle(value);
            return;
          }
          setMarkedTitle(null);
          titleWriter.edit(database && !value.trim() ? defaultTitle : value);
          setTitle(value);
        }}
        onTitleComposition={titleWriter.composition}
        onTitleBlur={() => {
          void saveTitle().then(ok => {
            if (ok && deferredTitleRefresh.current && titleRef.current !== document.activeElement) {
              deferredTitleRefresh.current = false;
              refreshIfStaying(() => router.refresh());
            }
          });
        }}
        onTitleKeyDown={(event) => {
          if (event.defaultPrevented || titleWriter.composing() || event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key === "ArrowDown" && canEdit && !event.altKey && !event.ctrlKey && !event.shiftKey) {
            const field = event.currentTarget;
            // Keep normal cursor movement in a wrapped or multiline title.
            if (field.selectionStart === field.selectionEnd &&
                (field.selectionEnd === field.value.length || field.clientHeight <= parseFloat(getComputedStyle(field).lineHeight) + 1) &&
                focusPageBody(pageId)) event.preventDefault();
            return;
          }
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            // A database has no document body. Commit without dropping the
            // caret or forwarding this Enter to the table's keyboard handler.
            if (database) {
              event.stopPropagation();
              void saveTitle();
              return;
            }
            titleRef.current?.blur();
            // Let the blur/save commit, then hand the caret to the body.
            window.setTimeout(() => focusPageBody(pageId), 0);
          }
        }}
        onToggleIcon={event => {
          if (!icon) pickIcon(randomEmoji());
          showPicker("icon", event);
        }}
        iconPickerOpen={picker === "icon" && pickerOpen}
        onToggleFavorite={toggleFavorite}
        onToggleFollow={toggleFollow}
        onCopyLink={() => void copyLink()}
        published={!!shareToken}
        shareOpen={localInfo ? exportState === "open" : shareOpen}
        onShare={event => {
          if (localInfo) {
            setExportState("open");
            return;
          }
          const same = shareAnchor.current === event.currentTarget;
          shareAnchor.current = event.currentTarget;
          setShareLoaded(true);
          setShareOpen(current => !same || !current);
        }}
        undoRedo={
          <div
            role="group"
            aria-label={t(locale, "undoAndRedo")}
            className="flex items-center gap-0.5"
          >
            <span className="ms-1.5 flex-1 text-sm">{t(locale, "undoHistory")}</span>
            <UndoHistoryControl
              entries={history}
              locale={locale}
              onUndoTo={undoGlobalTo}
              onRedoTo={redoGlobalTo}
            />
          </div>
        }
        actions={
          <ActionsMenu
            pageId={pageId}
            title={title || defaultTitle}
            editable={editable}
            locale={locale}
            font={font}
            fullWidth={fullWidth}
            smallText={smallText}
            locked={locked}
            cover={cover}
            data={menuData}
            notifyLevel={notifyLevel}
            workspaceId={workspaceId}
            appearance={appearance}
            content={blocks ?? undefined}
            workspaces={workspaces}
            teamspaces={teamspaces}
            onOpening={fetchMenuData}
            onToggle={applyToggle}
            onStyle={applyStyle}
            onAppearance={applyAppearance}
            onCopyLink={() => void copyLink()}
            onCopyContents={() => void copyPageContents()}
            onDuplicate={duplicate}
            onMoveTo={moveTo}
            onTrash={trash}
            onUndo={undoEditor}
            onImport={() => {
              setImportLoaded(true);
              setImportOpen(true);
            }}
            onVersionHistory={scrollToHistory}
            onExport={localInfo ? () => setExportState("open") : undefined}
            onInsights={localInfo ? () => openInsights("analytics") : undefined}
            onNotify={setNotifyLevel}
            onWorkspaceMove={transferToWorkspace}
            onMoveTeamspace={moveToTeamspace}
            onShareAccess={() => setAccessOpen(true)}
            onChatPrompt={sendChatPrompt}
            onPickIcon={pickIcon}
            onPickCover={pickCover}
          />
        }
        avatars={<AvatarStack users={avatarUsers} locale={locale} className="ms-1" />}
        cover={
          storedCover ? (
            <PageCoverBanner
              key={coverKey(storedCover.value)}
              cover={storedCover}
              editable={canEdit}
              locale={locale}
              onChange={event => showPicker("cover", event)}
              onSave={pickCover}
              open={picker === "cover" && pickerOpen}
            />
          ) : null
        }

        addCover={
          canEdit && !storedCover ? (
            <div>
              <button
                type="button"
                onClick={() => {
                  const artwork = COVER_ART[Math.floor(Math.random() * COVER_ART.length)];
                  pickCover(coverCss({ type: "image", url: artwork.url }));
                }}
                aria-haspopup="dialog"
                aria-expanded={picker === "cover" && pickerOpen}
                className="focus-ring u-colors rounded px-1 py-0.5 text-sm text-muted hover:bg-surface-2"
              >
                <ImagePlus className="mr-1 inline h-4 w-4" aria-hidden /> {desktopLabel(locale, "Add cover")}
              </button>
            </div>
          ) : null
        }
      />
      {picker && canEdit && (
        <PageDecorationPopover controls={decoration} workspaceId={workspaceId} locale={locale}
          icon={icon} storedCover={storedCover} pickIcon={pickIcon} pickCover={pickCover} />
      )}
      {accessOpen && (
        <WhoHasAccess
          pageId={pageId}
          locale={locale}
          onClose={() => setAccessOpen(false)}
        />
      )}
      {!localInfo && shareLoaded && (
        <ShareDialog
          key={"share-" + pageId}
          open={shareOpen}
          canShare={canShare}
          anchor={shareAnchor}
          workspaceSlug={workspaceSlug}
          pageId={pageId}
          token={shareToken}
          locale={locale}
          onTokenChange={setShareToken}
          onClose={() => setShareOpen(false)}
        />
      )}
      {exportState !== "idle" && localInfo && <PageExportDialog
        key={"export-" + pageId} pageId={pageId} locale={locale} open={exportState === "open"}
        show={open => setExportState(open ? "open" : "closed")} />}
      {insights && localInfo && <PageInsights
        key={"insights-" + pageId + insights} initialTab={insights} pageId={pageId} title={title} locale={locale} info={localInfo}
        path={breadcrumbTrail.map(ancestor => ancestor.title).filter(Boolean).join(" / ")}
        data={menuData} edited={edited} focusOnOpen={focusInsights.current} close={()=>setInsights(null)} />}
      {importLoaded && (
        <NotionImportDialog
          open={importOpen}
          onOpenChange={setImportOpen}
          workspaceId={workspaceId}
          slug={workspaceSlug}
          locale={locale}
        />
      )}
    </>
  );
}
