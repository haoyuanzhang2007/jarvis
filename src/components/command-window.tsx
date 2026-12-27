"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { QuickFind } from "@/components/quick-find";
import {
  COMMAND_SETTINGS,
  requestCommand,
  type CommandChoice,
} from "@/lib/command-search";
import { desktopLabel } from "@/lib/desktop-locale";
import { listenShell } from "@/lib/runtime-mode";
import {
  unpackWorkspaceIndex,
  type WorkspaceIndex,
} from "@/lib/workspace-index";

type Props = {
  workspaceId: string;
  workspaceSlug: string;
  workspaceName: string;
  tree: WorkspaceIndex;
  teamspaces: { id: string; name: string }[];
  canCreate: boolean;
  locale: string;
};

export function CommandWindow({ tree, ...info }: Props) {
  const router = useRouter();
  const pages = useMemo(() => unpackWorkspaceIndex(tree), [tree]);
  const [active, setActive] = useState(true);
  const pending = useRef(false);
  const epoch = useRef(0);

  useEffect(() => {
    const open = listenShell("shell://command-open", () => {
      pending.current = false;
      setActive(true);
      router.refresh();
    });
    const dismiss = listenShell("shell://command-dismiss", () => {
      epoch.current++;
      setActive(false);
    });
    return () => {
      open?.();
      dismiss?.();
    };
  }, [router]);

  const close = useCallback((open: boolean) => {
    if (!open) void requestCommand({ action: "close" });
  }, []);
  const session = epoch.current;
  const choose = async (choice: CommandChoice) => {
    if (session !== epoch.current || pending.current) return;
    pending.current = true;
    const ok = await requestCommand({ action: "choose", choice });
    if (session !== epoch.current) return;
    pending.current = false;
    if (!ok)
      toast.error(
        desktopLabel(
          info.locale,
          "Reopen Command Search to use the current workspace.",
        ),
      );
  };
  if (!active) return null;
  return (
    <QuickFind
      {...info}
      open
      pages={pages}
      onOpenChange={close}
      onLaunch={choose}
      onCommands={() => void choose({ kind: "route", path: COMMAND_SETTINGS })}
    />
  );
}
