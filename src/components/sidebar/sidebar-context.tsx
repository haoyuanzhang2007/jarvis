"use client";
import {
  createContext,
  useMemo,
  useEffect,
  useRef,
  useState,
  useContext,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import { saveSidebarAction, loadSidebarAction } from "@/server/actions/sidebar";
import { desktopLabel } from "@/lib/desktop-locale";
import { safeAction } from "@/lib/actions-client";
import { SIDEBAR_SECTIONS_STORAGE_KEY } from "@/lib/sidebar-sections";
import type { PageTreeNode } from "@/server/queries";
import {
  alignPresetTabs,
  BUILT_IN_TABS,
  parseSidebarLayout,
  parseSidebarPresets,
  replaceSidebarTab,
  resolveSidebar,
  visibleItems,
  setShortcut,
  type PersonalSidebar,
  type SidebarPreset,
  type SidebarTab,
  type SidebarSnapshot,
} from "@/lib/sidebar-tabs";

type Source = {
  initial?: SidebarSnapshot;
  workspace: { id: string; slug: string; role: string };
  userId?: string;
  locale: string;
  tree: PageTreeNode[];
  threads?: { id: string; title: string }[];
  hasTeamspaces?: boolean;
  local?: boolean;
};
const empty: SidebarSnapshot = {
  layout: null,
  revision: null,
  presets: BUILT_IN_TABS,
  presetsRevision: null,
};

function useSidebarModel({
  initial = empty,
  workspace,
  userId,
  locale,
  tree,
  threads = [],
  hasTeamspaces = false,
  local = false,
}: Source) {
  const guest = workspace.role === "GUEST";
  const hasInitialLayout = !!initial.layout;
  const admin = ["ADMIN", "OWNER"].includes(workspace.role);
  const path = "latent:sidebar:" + workspace.id + ":" + userId;
  const [snapshot, setSnapshot] = useState(initial);
  const [legacy, setLegacy] = useState<string | null>(null);
  const [draft, setDraft] = useState<PersonalSidebar>();
  const [selected, select] = useState("");
  const [sample, setSample]=useState<{host: HTMLElement; tab: SidebarTab}>();
  const original = useRef("");
  const editing = !!draft;
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const channel = useRef<BroadcastChannel | null>(null);
  const label = (text: string) => desktopLabel(locale, text);
  const saved = useMemo(
    () => resolveSidebar(snapshot.layout, snapshot.presets, legacy),
    [snapshot, legacy],
  );
  const layout = draft ?? saved;
  const tab = layout.tabs.find((t) => t.id === selected) ?? layout.tabs[0];
  const pages = useMemo(
    () => new Map(tree.map((page) => [page.id, page])),
    [tree],
  );

  useEffect(() => {
    try {
      select(sessionStorage.getItem(path + ":active") ?? "");
      if (!hasInitialLayout) {
        const stored = parseSidebarLayout(
          JSON.parse(
            localStorage.getItem(path + (guest ? ":guest" : ":device")) ??
              "null",
          ),
        );
        if (stored) setSnapshot((current) => ({ ...current, layout: stored }));
        else setLegacy(localStorage.getItem(SIDEBAR_SECTIONS_STORAGE_KEY));
      }
    } catch {
      /* Storage is optional. */
    }
  }, [path, guest, hasInitialLayout]);
  // A layout payload may have been refreshed by another session. Never replace
  // our unsaved draft or treat an unrelated route transition as a new version.
  const prevVersions = useRef([initial.revision, initial.presetsRevision]);
  useEffect(() => {
    if (editing || busyRef.current) return;
    const [personal, shared] = prevVersions.current;
    if (personal === initial.revision && shared === initial.presetsRevision)
      return;
    prevVersions.current = [initial.revision, initial.presetsRevision];
    setSnapshot((current) => ({
      ...current,
      ...(personal !== initial.revision
        ? { revision: initial.revision, layout: initial.layout }
        : {}),
      ...(shared !== initial.presetsRevision
        ? { presetsRevision: initial.presetsRevision, presets: initial.presets }
        : {}),
    }));
  }, [initial, editing]);
  useEffect(() => {
    if (guest || typeof BroadcastChannel === "undefined") return;
    const updates = new BroadcastChannel(path);
    channel.current = updates;
    let live = true;
    updates.onmessage = async () => {
      if (busyRef.current || editing) return;
      const response = await safeAction(() => loadSidebarAction(workspace.id));
      if (
        live &&
        !busyRef.current &&
        response.ok &&
        !("error" in response.value)
      )
        setSnapshot(response.value);
    };
    return () => {
      live = false;
      channel.current = null;
      updates.close();
    };
  }, [path, guest, workspace.id, editing]);
  function activate(id: string) {
    select(id);
    if (!editing) remember(id);
  }
  function remember(id: string) {
    try {
      sessionStorage.setItem(path + ":active", id);
    } catch {
      /* Session storage disabled. */
    }
  }

  async function commit(
    change:
      | { layout: PersonalSidebar }
      | { presets: SidebarPreset[]; base: string | null },
  ) {
    if (busyRef.current) return false;
    const isPersonal = "layout" in change;
    const personal = isPersonal ? parseSidebarLayout(change.layout) : null;
    const presets = isPersonal ? null : parseSidebarPresets(change.presets);
    const aligned = presets && snapshot.layout && alignPresetTabs(snapshot.layout,snapshot.presets,presets);
    if (!personal && !presets) {
      toast.error(label("Check your sidebar layout"));
      return false;
    }
    busyRef.current = true;
    setBusy(true);
    try {
      const response =
        guest && personal
          ? { ok: true as const, value: { device: true as const } }
          : await safeAction(
              () =>
                saveSidebarAction(
                  !isPersonal && presets
                    ? {
                        type: "presets",
                        workspaceId: workspace.id,
                        revision: change.base,
                        presets,
                        ...(aligned && aligned!==snapshot.layout && snapshot.revision ?
                          {personal:{revision:snapshot.revision,layout:aligned}} : {}),
                      }
                    : {
                        type: "personal",
                        workspaceId: workspace.id,
                        revision: snapshot.revision,
                        layout: personal!,
                      },
                ),
              { locale, retries: 0 },
            );
      if (!response.ok) {
        toast.error(response.error);
        return false;
      }
      const value = response.value;
      if ("error" in value) {
        toast.error(label(value.error));
        return false;
      }
      if ("current" in value) {
        setSnapshot(value.current);
        setDraft(undefined);
        toast.error(
          label(
            "The sidebar changed in another window. We loaded the latest version.",
          ),
        );
        return false;
      }
      if ("device" in value) {
        try {
          localStorage.setItem(
            path + (guest ? ":guest" : ":device"),
            JSON.stringify(personal),
          );
        } catch {
          toast.warning(label("Changes will last for this session only"));
        }
      }
      if (personal) {
        setSnapshot((current) => ({
          ...current,
          layout: personal,
          revision: "revision" in value ? value.revision : null,
        }));
        if (editing) remember(tab.id);
        setDraft(undefined);
      } else if (presets && "revision" in value) {
        setSnapshot((current) => ({
          ...current,
          presets,
          presetsRevision: value.revision,
          ...value.personal,
        }));
      }
      channel.current?.postMessage("changed");
      return true;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  function edit(next: PersonalSidebar) {
    if (busyRef.current) return;
    if (draft) setDraft(next);
    else void commit({ layout: next });
  }
  function pin(key: string) {
    const wasVisible = visibleItems(tab).includes(key);
    const next = setShortcut(tab, key, !wasVisible);
    if (next === tab) {
      toast.error(
        label(
          tab.items.filter((item) => item.startsWith("view/")).length >= 3
            ? "You can pin up to 3 views per tab"
            : "You can add up to 25 shortcuts per tab",
        ),
      );
      return;
    }
    const layoutNext = replaceSidebarTab(layout, next);
    if (draft) setDraft(layoutNext);
    else
      void commit({ layout: layoutNext }).then((ok) => {
        if (ok)
          toast.success(
            label(wasVisible ? "Removed from sidebar" : "Added to sidebar"),
          );
      });
  }
  return {
    tab,
    sample,
    setSample,
    layout,
    pages,
    storageKey: path,
    threads,
    hasTeamspaces,
    local,
    activate,
    admin,
    guest,
    locale,
    workspace,
    edit,
    busy,
    pin,
    presets: snapshot.presets,
    presetsRevision: snapshot.presetsRevision,
    savePresets: (presets: SidebarPreset[], base: string | null) =>
      commit({ presets, base }),
    customizing: !!draft,
    customize: () => {
      if (!busyRef.current && !editing) {
        original.current = tab.id;
        setDraft(layout);
      }
    },
    cancel: () => {
      if (!busyRef.current) {
        setDraft(undefined);
        select(original.current);
      }
    },
    done: () => commit({ layout }),
  };
}
type SidebarContext = ReturnType<typeof useSidebarModel>;
const SidebarState = createContext<SidebarContext | null>(null);
export function useSidebar() {
  return useContext(SidebarState);
}
export function useSidebarEditor() {
  const value = useSidebar();
  if (!value) throw new Error("Sidebar is outside the workspace");
  return value;
}
/** Display a draft using the real section renderers. Only this subtree
 * sees the preview tab. No activation, history or layout writes. */
export function SidebarSample({tab,children}:{tab: SidebarTab;children:ReactNode}){
  const current=useSidebarEditor();
  return <SidebarState.Provider value={{...current,tab,customizing:false}}>
    <div className="preset-sample-content sidebar-view" inert>
     <div className="sidebar-panel">{children}</div>
     <p className="preset-sample-empty">{desktopLabel(current.locale,"Nothing to show in these sections yet")}</p>
    </div>
  </SidebarState.Provider>;
}
// Keep unsaved preset edits when an owner switches settings panels or
// dismisses the dialog. The keyed workspace provider drops drafts on sign-out,
// workspace switch or reload. Keystrokes should not rerender the main sidebar.
type PresetEdits = {
  base: string | null;
  list: SidebarPreset[];
  removed: SidebarPreset[];
};
function usePresetEditsState() {
  const [changes, setChanges] = useState<PresetEdits>();
  const [selected, select] = useState<string>();
  return { changes, setChanges, selected, select };
}
const PresetEditsContext = createContext<ReturnType<typeof usePresetEditsState> | null>(null);
export function usePresetEdits() {
  const state = useContext(PresetEditsContext);
  if (!state) throw new Error("Presets are outside the workspace");
  return state;
}
function PresetDrafts({ children }: { children: ReactNode }) {
  return <PresetEditsContext.Provider value={usePresetEditsState()}>{children}</PresetEditsContext.Provider>;
}

export function SidebarProvider({
  children,
  ...source
}: Source & { children: ReactNode }) {
  return (
    <SidebarState.Provider value={useSidebarModel(source)}>
      <PresetDrafts>{children}</PresetDrafts>
    </SidebarState.Provider>
  );
}
