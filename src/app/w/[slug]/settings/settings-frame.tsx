"use client";

import { JarvisMark } from "@/components/brand/jarvis-mark";
import { EASE } from "@/lib/design-tokens";
import { desktopLabel } from "@/lib/desktop-locale";
import {
  createContext,
  useContext,
  useCallback,
  useEffect,
  useRef,
  useState,
  useId,
  useTransition,
  type ReactNode,
} from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Title } from "@radix-ui/react-dialog";
import {
  ArrowRightLeft,
  Bell,
  BookOpenText,
  ChartNoAxesColumn,
  ChevronLeft,
  CreditCard,
  Cloud,
  FileClock,
  Globe,
  ArrowDownToLine,
  Settings,
  KeyRound,
  LoaderCircle,
  LockKeyhole,
  Mail,
  Plug,
  PanelLeft,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Smile,
  Sparkles,
  Tags,
  Users,
  UsersRound,
  UserRound,
  NotebookPen,
  Search,
  CircleX,
  X,
  type LucideIcon,
} from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { useRouteDialog } from "@/components/ui/route-dialog";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { useRecentVisits } from "@/components/workspace-pages";
import { t } from "@/lib/i18n";
import { nativeSearchAvailable } from "@/lib/command-search";
import { findSettings } from "./settings-search";
import {
  settingsReturnPath,
  sharesSettingsIndex,
  type SettingsEntry,
  activeSettingsEntry,
  settingsGroups,
  settingsPath,
  type SettingsAccess,
} from "./settings-nav";

const icons: Record<string, LucideIcon | typeof JarvisMark> = {
  profile: UserRound,
  meetings: NotebookPen,
  emoji: Smile,
  preferences: SlidersHorizontal,
  notifications: Bell,
  security: ShieldCheck,
  data: LockKeyhole,
  general: Settings,
  sidebar: PanelLeft,
  onedrive: Cloud,
  members: Users,
  teamspaces: UsersRound,
  labels: Tags,
  ai: JarvisMark,
  prompts: BookOpenText,
  import: ArrowDownToLine,
  move: ArrowRightLeft,
  billing: CreditCard,
  connections: Plug,
  tokens: KeyRound,
  email: Mail,
  sso: Globe,
  activity: ChartNoAxesColumn,
  audit: FileClock,
};
const SelectedBlock = createContext("general");
const LocalSettingsLocale = createContext<string | null>(null);
export function useLocalSettingsLocale() {
  return useContext(LocalSettingsLocale);
}
const NavigateTo = createContext<
  ((section: string, target: string) => void) | null
>(null);

export function SettingsShortcut({
  slug,
  section,
  target,
  children,
}: {
  slug: string;
  section: string;
  target: string;
  children: ReactNode;
}) {
  const jump = useContext(NavigateTo);
  return (
    <Link
      className="settings-internal-link focus-ring"
      href={
        settingsPath(slug) +
        "?" +
        new URLSearchParams({ section, focus: target })
      }
      replace
      scroll={false}
      onClick={(event) => {
        if (
          !jump ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        )
          return;
        event.preventDefault();
        jump(section, target);
      }}
    >
      {children}
    </Link>
  );
}

export function SettingsBlock({
  name,
  children,
}: {
  name: string;
  children: ReactNode;
}) {
  const current = useContext(SelectedBlock);
  return name === current ? children : null;
}

type Props = SettingsAccess & {
  slug: string;
  name: string;
  userName: string | null;
  userPhoto?:string|null;
  locale: string;
  children: ReactNode;
};

export function SettingsFrame({
  slug,
  name,
  userName,
  userPhoto,
  locale,
  children,
  ...access
}: Props) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const { returnTo, contentPath } = useRecentVisits();
  const base = settingsPath(slug);
  const underneath =
    contentPath && contentPath !== base && !contentPath.startsWith(base + "/");
  const dialog = useRouteDialog(() => {
    if (underneath) router.back();
    else
      router.replace(
        settingsReturnPath(
          slug,
          returnTo || window.history.state?.settingsFrom,
        ),
        { scroll: false },
      );
  });
  // A reload removes the intercepted page underneath this modal. Remember the
  // original page in this one history entry, without changing other tabs.
  useEffect(() => {
    if (
      returnTo &&
      settingsReturnPath(slug, returnTo) === returnTo &&
      window.history.state?.settingsFrom !== returnTo
    ) {
      window.history.replaceState(
        { ...window.history.state, settingsFrom: returnTo },
        "",
        window.location.href,
      );
    }
  }, [slug, returnTo, path]);
  const zh = locale.startsWith("zh");
  const [showNav, setShowNav] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(-1);
  const [loading, startNavigation] = useTransition();
  const [focus, setFocus] = useState<{ id: string; target?: string }>();
  const body = useRef<HTMLDivElement>(null);
  // A Radix portal can attach after the route effect has already run.
  // Retry deep links once the actual scroll container is connected.
  const [container, setContainer] = useState<HTMLDivElement|null>(null);
  const attachBody = useCallback((node:HTMLDivElement|null)=>{
    body.current=node;
    setContainer(node);
  },[]);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  const groups = settingsGroups(slug, locale, access);
  const current = activeSettingsEntry(groups, path, params.get("section"));
  const hits = findSettings(groups, locale, query, !!access.codex, access.local, nativeSearchAvailable());
  const searching = !!query.trim();
  const here = path === base;
  const ai = groups.flatMap((g) => g.items).find((e) => e.id === "ai");
  const placeholder = zh ? "搜索设置" : "Search settings";
  const clear = () => {
    setQuery("");
    setActive(-1);
  };
  function navigate(entry: SettingsEntry, target?: string) {
    if (loading && entry.id === focus?.id && !target) return;
    clear();
    setShowNav(false);
    setFocus({ id: entry.id, target });
    if (
      !loading &&
      here &&
      (access.local || entry.href === base || entry.href.startsWith(base + "?")) &&
      sharesSettingsIndex(access.local, current.id, entry.id)
    ) {
      window.history.replaceState(
        { settingsFrom: returnTo || window.history.state?.settingsFrom },
        "",
        // Keep the index route mounted. The links retain their original
        // standalone URLs for new windows and direct navigation.
        access.local ? base + "?section=" + entry.id : entry.href,
      );
    } else if (loading || entry.id !== current.id) {
      startNavigation(() => router.replace(entry.href, { scroll: false }));
    }
  }
  useEffect(() => {
    if (!here || params.has("section")) return;
    // Bookmarks from the old tabs and SSO callbacks can carry fragments.
    const legacy = () => {
      const dest =
        window.location.hash === "#sso-heading"
          ? "sso"
          : window.location.hash === "#ai"
            ? "ai"
            : null;
      if (dest)
        window.history.replaceState(null, "", base + "?section=" + dest);
    };
    legacy();
    window.addEventListener("hashchange", legacy);
    return () => window.removeEventListener("hashchange", legacy);
  }, [here, params, base]);

  useEffect(() => {
    if (active >= 0)
      list.current
        ?.querySelector<HTMLElement>('[aria-selected="true"]')
        ?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const deepTarget = params.get("focus");
  useEffect(() => {
    if (!container || !dialog.open) return;
    setShowNav(false);
    const dest = focus?.id === current.id ? focus.target : deepTarget;
    if (!dest) {
      container.scrollTop = 0;
      return;
    }
    // Search results can jump to individual controls or task models. A panel
    // may still be streaming, so wait for its real content, not a fixed delay.
    let animation: Animation | undefined;
    const observer = new MutationObserver(locate);
    function locate() {
      const el = Array.from(
        container!.querySelectorAll<HTMLElement>("[data-setting]"),
      ).find((n) => n.dataset.setting === dest && !n.closest("[hidden]"));
      if (!el) {
        if(current.id==="meetings") {
          const pane=["speech","format","summarize"].includes(dest!)?"preferences":
            ["filing","rules"].includes(dest!)?"filing":"workspace";
          container!.querySelector<HTMLButtonElement>(
            '[data-meeting-pane="'+pane+'"][aria-pressed="false"]',
          )?.click();
          return;
        }
        const personal=["memories","personalize","instructions"].includes(dest!);
        const tab=container!.querySelector<HTMLButtonElement>(
          personal?'[data-settings-personal][aria-pressed="false"]':'[data-settings-models][aria-pressed="false"]',
        );
        if(tab && current.id==="ai") tab.click();
        return;
      }
      observer.disconnect();
      const motion = !window.matchMedia("(prefers-reduced-motion: reduce)")
        .matches;
      const rect = el.getBoundingClientRect();
      const bounds = container!.getBoundingClientRect();
      if (rect.top < bounds.top + 25 || rect.bottom > bounds.bottom - 25)
        el.scrollIntoView({
          block: "center",
          behavior: motion ? "smooth" : "instant",
        });
      const controls="button:enabled,select:enabled,input:enabled:not([type=hidden]),textarea:enabled";
      const control=el.matches(controls)?el:el.querySelector<HTMLElement>(controls);
      control?.focus({ preventScroll: true });
      if (motion)
        animation = el.animate(
          [
            { backgroundColor: "transparent" },
            { backgroundColor: "var(--selection-soft)", offset: 0.2 },
            { backgroundColor: "transparent" },
          ],
          { duration: 1200, easing: EASE.smooth },
        );
    }
    observer.observe(container, { childList: true, subtree: true });
    locate();
    const stop = window.setTimeout(() => observer.disconnect(), 5000);
    return () => {
      observer.disconnect();
      animation?.cancel();
      clearTimeout(stop);
    };
  }, [focus, deepTarget, current.id, path, dialog.open,container]);

  return (
    <Dialog open={dialog.open} onOpenChange={dialog.onOpenChange}>
      <DialogContent
        className="settings-window"
        data-settings-panel={current.id}
        overlayClassName="settings-scrim"
        fixedWorkspace={access.local}
        aria-describedby={undefined}
        onCloseAutoFocus={dialog.onCloseAutoFocus}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          // Match the navigation rail's media query without forcing layout
          // of the entire document just to determine initial focus.
          const focusSearch = !window.matchMedia("(max-width: 740px)").matches &&
            !["profile", "sidebar", "import", "meetings", "notifications"].includes(current.id);
          const initial = focusSearch && input.current ? input.current : body.current;
          initial?.focus({ preventScroll: true });
        }}
        onEscapeKeyDown={(event) => {
          if (
            document.querySelector("[data-select-listbox],.settings-shortcut-input[data-recording]") ||
            event.isComposing
          ) {
            event.preventDefault();
            return;
          }
          if (query) {
            event.preventDefault();
            clear();
            input.current?.focus();
            return;
          }
          const preview = body.current?.querySelector<HTMLButtonElement>(
            '.preset-preview-button[aria-pressed="true"]',
          );
          if (preview) {
            event.preventDefault();
            preview.click();
            preview.focus({ preventScroll: true });
            return;
          }
          if (!showNav) return;
          event.preventDefault();
          setShowNav(false);
        }}
        data-navigating={showNav || undefined}
      >
        <Title className="sr-only">
          {t(locale, "settings")} · {name}
        </Title>
        <DialogClose
          className="settings-close shell-icon focus-ring"
          aria-label={t(locale, "close")}
        >
          <X />
        </DialogClose>
        <nav
          aria-label={t(locale, "settings")}
          data-testid="settings-nav"
          className="settings-rail"
        >
          <div className="settings-search">
            <Search aria-hidden />
            <input
              ref={input}
              value={query}
              placeholder={placeholder}
              autoComplete="off"
              spellCheck={false}
              role="combobox"
              aria-label={placeholder}
              aria-autocomplete="list"
              aria-expanded={searching}
              aria-controls={searching ? id : undefined}
              aria-activedescendant={
                active >= 0 && hits[active] ? id + "-" + active : undefined
              }
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(-1);
                if (list.current) list.current.scrollTop = 0;
              }}
              onKeyDown={(event) => {
                if (
                  event.nativeEvent.isComposing ||
                  event.keyCode === 229 ||
                  !hits.length
                )
                  return;
                if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                  event.preventDefault();
                  setActive((index) =>
                    event.key === "ArrowDown"
                      ? (index + 1) % hits.length
                      : index <= 0
                        ? hits.length - 1
                        : index - 1,
                  );
                } else if (event.key === "Enter") {
                  event.preventDefault();
                  const hit =
                    hits[active] ?? hits.find((h) => h.key) ?? hits[0];
                  navigate(hit.entry, hit.key);
                }
              }}
            />
            {query && (
              <button
                type="button"
                aria-label={zh ? "清除搜索" : "Clear search"}
                onClick={() => {
                  clear();
                  input.current?.focus();
                }}
              >
                <CircleX />
              </button>
            )}
          </div>
          <div
            className="settings-list scrollbar-thin"
            ref={list}
            id={id}
            role={searching ? "listbox" : undefined}
            aria-label={
              searching ? (zh ? "搜索结果" : "Search results") : undefined
            }
          >
            {searching ? (
              hits.length ? (
                hits.map((hit, index) => {
                  const Icon = icons[hit.entry.id] ?? Settings2;
                  return (
                    <button
                      className={
                        hit.key ? "settings-result" : "settings-category"
                      }
                      type="button"
                      key={hit.entry.id + "-" + hit.key}
                      role="option"
                      id={id + "-" + index}
                      aria-selected={active === index}
                      onMouseMove={() => setActive(index)}
                      onClick={() => navigate(hit.entry, hit.key)}
                    >
                      {hit.key ? (
                        <>
                          <span className="truncate">{hit.title}</span>
                          <small className="truncate">{hit.description}</small>
                        </>
                      ) : (
                        <>
                          <Icon aria-hidden />
                          <span className="truncate">{hit.path}</span>
                        </>
                      )}
                    </button>
                  );
                })
              ) : (
                <p className="settings-empty" role="status">
                  {zh ? "找不到相关设置" : "No results found"}
                </p>
              )
            ) : (
              groups.map((group) => (
                <div key={group.label} className="settings-group">
                  <div className="settings-caption">
                    {desktopLabel(locale, group.label)}
                  </div>
                  {group.items.map((entry) => {
                    const Icon = icons[entry.id] ?? Settings2;
                    const profile = entry.id === "profile";
                    const title = profile
                      ? userName || name
                      : desktopLabel(locale, entry.label);
                    return (
                      <Link
                        key={entry.id}
                        className="focus-ring"
                        href={entry.href}
                        aria-current={
                          current.id === entry.id ? "page" : undefined
                        }
                        aria-busy={loading && entry.id === focus?.id || undefined}
                        prefetch={false}
                        replace
                        scroll={false}
                        onClick={(event) => {
                          if (
                            event.button !== 0 ||
                            event.metaKey ||
                            event.ctrlKey ||
                            event.shiftKey ||
                            event.altKey
                          )
                            return;
                          event.preventDefault();
                          navigate(entry);
                        }}
                      >
                        {profile ? (
                          <span className="settings-avatar" aria-hidden>
                            {userPhoto?<Avatar size={22} alt="" user={{id:"local",name:title,avatarUrl:userPhoto}}/>:Array.from(title)[0]?.toUpperCase()}
                          </span>
                        ) : (
                          <Icon aria-hidden />
                        )}
                        <span className="truncate">{title}</span>
                        {loading && entry.id === focus?.id && (
                          <LoaderCircle className="settings-spinner ml-auto motion-safe:animate-spin" aria-hidden />
                        )}
                      </Link>
                    );
                  })}
                </div>
              ))
            )}
          </div>
          {access.codex && ai && !searching && (
            <div className="settings-footer">
              <button
                className="focus-ring"
                type="button"
                onClick={() => navigate(ai, "codex")}
              >
                <Sparkles />
                {zh ? "Codex 额度" : "Codex limits"}
              </button>
            </div>
          )}
        </nav>
        <div className="settings-body scrollbar-thin" ref={attachBody} tabIndex={-1}>
          <div className="settings-mobile">
            <button
              type="button"
              className="focus-ring"
              onClick={() => setShowNav(true)}
            >
              <ChevronLeft />
              {t(locale, "settings")}
            </button>
          </div>
          <div key={current.id} className="settings-content" data-pane={current.id}>
            <NavigateTo.Provider
              value={(section, target) => {
                const entry = groups
                  .flatMap((g) => g.items)
                  .find((item) => item.id === section);
                if (entry) navigate(entry, target);
              }}
            >
              <SelectedBlock.Provider value={current.id}>
                <LocalSettingsLocale.Provider value={access.local ? locale : null}>
                  {children}
                </LocalSettingsLocale.Provider>
              </SelectedBlock.Provider>
            </NavigateTo.Provider>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
