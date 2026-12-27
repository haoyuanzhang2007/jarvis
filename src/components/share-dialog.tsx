"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type { LocalPageInfo } from "./page-visits";
import { Avatar } from "./ui/avatar";
import { useRecentVisits } from "./workspace-pages";
import { AlertTriangle, Check, ChevronRight, CircleHelp, Copy, Download, Globe, Link2, Loader2, Lock, Settings, X } from "lucide-react";
import { toast } from "sonner";
import {
  createShareLinkAction,
  getShareLinkStateAction,
  revokeShareLinkAction,
  type ShareOptions,
  type ShareLinkState,
} from "@/server/actions/share";
import { useAction } from "@/lib/actions-client";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { AccessList } from "@/components/who-has-access";

type PublishOptions = ShareOptions;

/* ------------------------------------------------------------------------- *
 * Pure publish-settings model
 *
 * The panel renders its switches; each one's state has to become exactly one
 * patch key on the wire. That mapping is the only logic here, so it lives as a
 * pure function the node test can pin.
 * ------------------------------------------------------------------------- */

/** The publish settings the switches own, in render order. */
export type PublishToggleId = "indexing";

/** The live switch state (what the switches show). */
export type PublishSettingsState = Record<PublishToggleId, boolean>;

/** Label + explanatory hint per switch. Plain English until i18n catches up. */
export const PUBLISH_TOGGLES: readonly {
  id: PublishToggleId;
  label: string;
  hint: string;
}[] = [
  {
    id: "indexing",
    label: "Search-engine indexing",
    hint: "Let crawlers index this public page in search results.",
  },
];

/**
 * One toggle's state as a single-key `ShareOptions` patch — never touching the
 * link's password, expiry or edit mode. Unknown ids yield `{}` so a bad caller
 * cannot smuggle an unrelated field onto the wire.
 *
 * Only the settings the public share page can actually honour are offered: the
 * page has no export and no "copy into my workspace", so the switches that
 * promised them were removed instead of lying (B36).
 */
export function publishTogglePatch(id: PublishToggleId, value: boolean): PublishOptions {
  switch (id) {
    case "indexing":
      return { indexing: value };
    default:
      return {};
  }
}

/** How long the copy button shows its success (checkmark) state, in ms. */
export const COPY_FEEDBACK_MS = 1500;

/* ------------------------------------------------------------------------- *
 * Public share-page model
 *
 * The pure decisions the public page makes — whether a link is available,
 * whether the document embeds a database, how a stored cover becomes a banner —
 * live in `@/lib/share-page` and are re-used here. They are *not* defined in this
 * file: it is a client module, so a non-component export would become a client
 * reference and the server component could not call it. See that module's header.
 * ------------------------------------------------------------------------- */

/* ------------------------------------------------------------------------- *
 * Presentational pieces (exported so the share sections can be rendered and
 * asserted without a live dialog — Radix's portal renders nothing on the
 * server, so the sections must be reachable on their own).
 * ------------------------------------------------------------------------- */

/** A titled card section — the Card/Section rhythm inside the share panel. */
export function ShareSection({
  title,
  hint,
  children,
  className,
}: {
  title: string;
  hint?: string;
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("rounded-card border border-border bg-surface p-3", className)}>
      <h3 className="text-xs font-medium uppercase tracking-wide text-muted">{title}</h3>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
      <div className="mt-2">{children}</div>
    </section>
  );
}

/** A token-styled switch (`role="switch"`), keyboard reachable and disabled-aware. */
export function Switch({
  checked,
  onCheckedChange,
  disabled = false,
  label,
}: {
  checked: boolean;
  onCheckedChange: (value: boolean) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        "focus-ring u-colors relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border",
        checked ? "border-action bg-action" : "border-border-strong bg-surface-3",
        disabled && "cursor-not-allowed opacity-50",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "u-transform pointer-events-none block h-3.5 w-3.5 rounded-full bg-bg",
          checked ? "translate-x-4" : "translate-x-0.5",
        )}
      />
    </button>
  );
}

/**
 * The publish switches with their explanatory hints. A single-field patch
 * per switch is produced by {@link publishTogglePatch}.
 */
export function PublishSettingsSection({
  settings,
  pending = false,
  onToggle,
}: {
  settings: PublishSettingsState;
  pending?: boolean;
  onToggle: (id: PublishToggleId, value: boolean) => void;
}) {
  return (
    <div className="space-y-3">
      {PUBLISH_TOGGLES.map((toggle) => (
        <div key={toggle.id} className="flex items-start justify-between gap-3">
          <span className="min-w-0">
            <span className="block text-sm">{toggle.label}</span>
            <span className="block text-xs text-muted">{toggle.hint}</span>
          </span>
          <Switch
            checked={settings[toggle.id]}
            disabled={pending}
            label={toggle.label}
            onCheckedChange={(value) => onToggle(toggle.id, value)}
          />
        </div>
      ))}
    </div>
  );
}

/**
 * A read-only link field with a copy button. Copying swaps the icon to a
 * checkmark for {@link COPY_FEEDBACK_MS} and never changes the control's size
 * (the label text stays constant, so there is no layout shift).
 */
export function CopyLinkButton({
  value,
  label,
  locale = "en",
  iconOnly = false,
  linkIcon = false,
  className,
}: {
  value: string;
  label?: string;
  locale?: string;
  iconOnly?: boolean;
  linkIcon?: boolean;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const copy = async () => {
    const absolute =
      value.startsWith("/") && typeof window !== "undefined"
        ? `${window.location.origin}${value}`
        : value;
    try {
      await navigator.clipboard.writeText(absolute);
    } catch {
      toast.error("Could not copy link");
      return;
    }
    setCopied(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), COPY_FEEDBACK_MS);
    toast.success(t(locale, "copied"));
  };

  const announced = copied ? t(locale, "copied") : (label ?? t(locale, "copy"));
  return (
    <button
      type="button"
      onClick={copy}
      aria-label={announced}
      title={announced}
      className={cn(
        "focus-ring u-interactive u-colors inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-control border px-3 text-sm",
        copied ? "border-success text-success" : "border-border hover:bg-surface-2",
        iconOnly && "w-9 px-0",
        className,
      )}
    >
      {copied ? (
        <Check className="h-3.5 w-3.5" aria-hidden />
      ) : linkIcon ? (
        <Link2 aria-hidden />
      ) : (
        <Copy className="h-3.5 w-3.5" aria-hidden />
      )}
      {!iconOnly && <span>{label ?? t(locale, "copy")}</span>}
      <span className="sr-only" aria-live="polite">
        {copied ? t(locale, "copied") : ""}
      </span>
    </button>
  );
}

/** One labelled read-only link row (public link / short link). */
function LinkField({
  label,
  value,
  locale,
}: {
  label: string;
  value: string;
  locale: string;
}) {
  return (
    <label className="block">
      <span className="text-xs font-medium uppercase tracking-wide text-muted">{label}</span>
      <span className="mt-1 flex gap-2">
        <input
          readOnly
          value={value}
          aria-label={label}
          onFocus={(event) => event.currentTarget.select()}
          className="focus-ring h-9 w-full rounded-control border-control bg-bg px-2 text-sm"
        />
        <CopyLinkButton value={value} locale={locale} />
      </span>
    </label>
  );
}

/** Only show a short link when a caller supplies a resolved URL. */
export function LinkSection({
  url,
  shortUrl: shortHref,
  shortCode,
  locale = "en",
}: {
  url: string;
  shortUrl?: string | null;
  shortCode?: string | null;
  locale?: string;
}) {
  return (
    <div className="space-y-3">
      <LinkField label={t(locale, "publicLink")} value={url} locale={locale} />
      {shortHref ? (
        <div>
          <LinkField label={t(locale, "link")} value={shortHref} locale={locale} />
          {shortCode ? (
            <span className="mt-1 block font-mono text-2xs text-muted">{shortCode}</span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Internal access and publication are separate. Reading this surface never
 * generates a link or changes a permission. */
export function ShareDialog({
  open, pageId, token, locale = "en", onTokenChange, onClose, anchor, workspaceSlug, canShare,
  personal, onExport,
}: {
  open: boolean;
  pageId: string;
  token: string | null;
  onTokenChange: (token: string | null) => void;
  onClose: () => void;
  locale?: string;
  anchor: React.RefObject<HTMLButtonElement | null>;
  workspaceSlug: string;
  canShare: boolean;
  personal?: LocalPageInfo;
  onExport?: () => void;
}) {
  const router = useRouter();
  const { run, pending, error, clearError } = useAction(locale);
  const [section, setSection] = useState<"share" | "publish">("share");
  const [help, setHelp] = useState(false);
  const zh = locale.startsWith("zh");
  const {viewId} = useRecentVisits();
  const pagePath = "/w/" + encodeURIComponent(workspaceSlug) + "/" + encodeURIComponent(pageId);
  const localPath = pagePath + (viewId ? "?v=" + encodeURIComponent(viewId) : "");
  const [password, setPassword] = useState("");
  const [days, setDays] = useState("");
  const [state, setState] = useState<ShareLinkState | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [confirmUnpublish, setConfirmUnpublish] = useState(false);
  const keyboardDismiss = useRef(false);
  const panelId = useId();
  const local = Boolean(personal) || typeof window !== "undefined" && ["127.0.0.1", "localhost", "[::1]"].includes(window.location.hostname);
  const active = canShare ? state ? state.token : token : null;
  const expired = !!state?.expiresAt && +new Date(state.expiresAt) <= Date.now();

  useEffect(() => {
    if (!open || !canShare) return;
    let live = true;
    setLoadError(false);
    getShareLinkStateAction(pageId).then(link => {
      if (!live) return;
      setState(link);
      onTokenChange(link.token);
    }, () => { if (live) setLoadError(true); });
    return () => { live = false; };
  }, [open, pageId, canShare, onTokenChange, attempt]);

  const publish = () => {
    const options: PublishOptions = {
      password: password.trim() || undefined,
      expiresInDays: days.trim() ? Number(days) : undefined,
      allowEditing: false,
      indexing: false,
    };
    return run(() => createShareLinkAction(pageId, options), {
      onSuccess: result => {
        if (!("url" in result)) return;
        const value = result.url.replace("/s/", "");
        setState({ token: value, published: true, allowEditing: false,
          indexing: false, expiresAt: null, hasPassword: !!options.password });
        setPassword("");
        setDays("");
        onTokenChange(value);
        setAttempt(count => count + 1);
        router.refresh();
      },
    });
  };

  const toggleSetting = (id: PublishToggleId, value: boolean) => {
    run(() => createShareLinkAction(pageId, publishTogglePatch(id, value)), {
      onSuccess: () => setState(current => current && { ...current, [id]: value }),
    });
  };
  const unpublish = () => {
    setConfirmUnpublish(false);
    run(() => revokeShareLinkAction(pageId), {
      success: "Unpublished",
      onSuccess: () => {
        setState(null);
        onTokenChange(null);
        setAttempt(count => count + 1);
        router.refresh();
      },
    });
  };
  const changeSection = (value: "share" | "publish") => {
    setSection(value);
    setConfirmUnpublish(false);
    clearError();
  };
  const dismiss = () => { keyboardDismiss.current = true; onClose(); };
  const tabs = canShare ? ["share", "publish"] as const : ["share"] as const;
  return (
    <Popover open={open} onOpenChange={next => { if (!next) onClose(); }}>
      <PopoverAnchor virtualRef={anchor} />
      <PopoverContent className={cn("page-share-card", personal && "local-share")} align="end" sideOffset={7}
        aria-label={t(locale, "share")} collisionPadding={10}
        onInteractOutside={event => {
          if (event.target instanceof Node && anchor.current?.contains(event.target)) event.preventDefault();
        }}
        onEscapeKeyDown={() => { keyboardDismiss.current = true; }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          if (keyboardDismiss.current) anchor.current?.focus({ preventScroll: true });
          keyboardDismiss.current = false;
          setPassword(""); setDays(""); setState(null); setHelp(false);
          changeSection("share");
        }}>
        <div className="share-tabs">
          <div role="tablist" aria-label={zh?"访问与发布":"Access and publishing"} className="flex flex-1 gap-4">
            {tabs.map(tab => <button key={tab} type="button" role="tab"
              id={panelId + tab} aria-controls={panelId} aria-selected={section === tab}
              tabIndex={section === tab ? 0 : -1} onClick={() => changeSection(tab)}
              onKeyDown={event => {
                if (!canShare || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
                const next = event.key === "Home" ? "share" : event.key === "End" ? "publish" :
                  section === "share" ? "publish" : "share";
                event.preventDefault();
                changeSection(next);
                document.getElementById(panelId + next)?.focus();
              }}>
                {t(locale, tab)}
                {tab === "publish" && active && !expired && <span className="size-1.5 rounded-full bg-success" />}
            </button>)}
          </div>
          {personal ? <button type="button" className="share-about focus-ring" aria-expanded={help}
            onClick={() => setHelp(v=>!v)}><CircleHelp aria-hidden/>{zh?"了解分享方式":"About sharing"}</button> :
            <button type="button" className="shell-icon" aria-label={t(locale, "close")} onClick={dismiss}><X /></button>}
        </div>
        <div key={section} role="tabpanel" id={panelId} aria-labelledby={panelId + section} className="share-content scrollbar-thin">
          {personal && help && <p className="share-info">{zh?
            "工作区链接用于在本机打开原页面。发布后，持有只读链接的人可以在这台设备上查看页面。需要在其他设备上阅读时，可以导出文件。":
            "A workspace link opens the original page here. Publishing creates a read-only link on this device. To read a page elsewhere, export a file."}</p>}
          {personal && section === "share" ? (
            <>
              <div className="local-share-body">
                <div className="local-owner">
                  <Avatar size={30} alt="" user={{id:personal.userId,name:personal.name,avatarUrl:personal.avatarUrl}} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate">{personal.name} <span>{zh?"（你）":"(You)"}</span></p>
                    <small>{zh?"本机工作区":"Local workspace"}</small>
                  </div>
                  <span>{zh?"完全访问":"Full access"}</span>
                </div>
                <h3>{t(locale,"generalAccess")}</h3>
                <div className="local-scope"><span><Lock aria-hidden /></span>{zh?"仅自己":"Only you"}</div>
                {!!active && !expired && <button className="local-scope focus-ring" onClick={()=>changeSection("publish")}>
                  <span><Globe aria-hidden/></span>{zh?"本机上的只读链接":"Read-only link on this device"}<ChevronRight className="ml-auto"/>
                </button>}
              </div>
              <div className="share-footer">
                <Link href={"/w/"+encodeURIComponent(workspaceSlug)+"/settings?section=ai"} prefetch={false} onClick={onClose} className="share-local-tool focus-ring">
                  <Settings aria-hidden/>{zh?"AI 设置":"AI settings"}
                </Link>
                {onExport && <button className="share-local-tool focus-ring" onClick={()=>{onClose();onExport()}}>
                  <Download aria-hidden/>{zh?"导出":"Export"}
                </button>}
                <CopyLinkButton value={localPath} linkIcon label={t(locale,"copyLink")} locale={locale} className="local-copy" />
              </div>
            </>
          ) : section === "share" ? (
            <>
              {canShare && <div className="share-part">
                <AccessList pageId={pageId} locale={locale} searchable />
              </div>}
              <div className="share-part">
                <h3>{t(locale, "generalAccess")}</h3>
                <div className="flex items-center gap-2.5 py-1">
                  <span className="share-scope-icon"><Lock /></span>
                  <span className="text-sm">{t(locale, "linkRestricted")}</span>
                </div>
                {!!active && !expired && <button type="button" className="share-published-row" onClick={() => changeSection("publish")}>
                  <span className="share-scope-icon"><Globe /></span>
                  <span className="flex-1 text-left">Published copy</span>
                  <span className="text-muted">{t(locale, "canView")}</span><ChevronRight className="size-4" />
                </button>}
              </div>
              <div className="share-footer">
                <span className="mr-auto flex items-center gap-1.5 text-xs text-muted"><Link2 className="size-3.5" /> Workspace link</span>
                <CopyLinkButton value={"/w/" + workspaceSlug + "/" + pageId} label={t(locale, "copyLink")}
                  locale={locale} className="h-8 border-transparent bg-action text-action-fg hover:bg-action" />
              </div>
            </>
          ) : loadError ? (
            <div className="share-part flex items-center justify-between">
              <span role="alert">{zh?"无法加载发布设置":"Could not load publishing settings."}</span>
              <button type="button" className="share-plain" onClick={() => setAttempt(n => n + 1)}>{zh?"重试":"Retry"}</button>
            </div>
          ) : !state ? (
            <div aria-busy="true" className="grid h-32 place-items-center"><Loader2 className="size-4 animate-spin text-muted" /></div>
          ) : active ? (
            <>
              <div className="share-part space-y-3">
                <div className="flex gap-2.5">
                  <span className="share-scope-icon"><Globe /></span>
                  <div>
                    <p className="font-medium">{expired ? (zh?"链接已过期":"This link has expired") : local ? (zh?"已在本机发布":"Published on this device") : t(locale, "anyoneWithLink")}</p>
                    <p className="text-xs text-muted">{t(locale, "canView")}{state.hasPassword ? (zh?" · 密码保护":" · Password protected") : ""}
                      {state.expiresAt && " · " + new Date(state.expiresAt).toLocaleDateString(locale)}</p>
                  </div>
                </div>
                {!expired && <LinkSection url={window.location.origin + "/s/" + active} locale={locale} />}
              </div>
              {!expired && !personal && <div className="share-part">
                <PublishSettingsSection settings={{ indexing: state.indexing }} pending={pending} onToggle={toggleSetting} />
              </div>}
              <div className="share-footer">
                {confirmUnpublish ? <>
                  <span className="mr-auto inline-flex items-center gap-1.5 text-xs"><AlertTriangle className="size-4" />{zh?"要取消发布此页面吗？":"Unpublish this page?"}</span>
                  <button type="button" className="share-plain" onClick={() => setConfirmUnpublish(false)}>{t(locale, "cancel")}</button>
                  <button type="button" className="share-plain text-danger" disabled={pending} onClick={unpublish}>{t(locale, "unpublish")}</button>
                </> : <button type="button" className="share-plain text-danger" disabled={pending}
                  onClick={() => setConfirmUnpublish(true)}>{t(locale, "unpublish")}</button>}
              </div>
            </>
          ) : (
            <form onSubmit={event => { event.preventDefault(); if (!pending) void publish(); }}>
              <div className="share-part space-y-3">
                <div className="flex items-start gap-2.5">
                  <span className="share-scope-icon"><Globe /></span>
                  <div>
                    <p className="font-medium">{local ? (zh?"在本机发布只读链接":"Publish a read-only link") : t(locale, "shareTitle")}</p>
                    <p className="mt-1 text-[13px] leading-[1.45] text-muted">{local ?
                      (zh?"链接只在本机服务运行时有效。在这台设备上，持有链接的人可以阅读页面。":"Anyone with the link can read this page on this device while the local server is running.") : t(locale, "shareIntro")}</p>
                  </div>
                </div>
                <label className="block">
                  <span>{t(locale, "passwordLabel")} <span className="text-xs text-muted">{t(locale, "optional")}</span></span>
                  <input type="password" autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)}
                    placeholder={t(locale, "passwordHint")} className="share-field" />
                </label>
                <label className="block">
                  {t(locale, "expiresLabel")} <span className="text-xs text-muted">{t(locale, "optional")}</span>
                  <input type="number" min="1" max="36500" value={days} onChange={event => setDays(event.target.value)}
                    placeholder={t(locale, "never")} className="share-field" />
                </label>
              </div>
              <div className="share-footer">
                <button type="button" className="share-plain" onClick={() => changeSection("share")}>{t(locale, "cancel")}</button>
                <button type="submit" disabled={pending} className="flex h-8 items-center gap-1.5 rounded-control bg-action px-3 text-action-fg disabled:opacity-50">
                  {pending && <Loader2 className="size-3.5 animate-spin" />}
                  {pending ? t(locale, "publishing") : t(locale, "publish")}
                </button>
              </div>
            </form>
          )}
          {error && <p role="alert" className="px-4 pb-3 text-sm text-danger">{error}</p>}
        </div>
      </PopoverContent>
    </Popover>
  );
}
