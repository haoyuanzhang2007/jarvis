"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Title } from "@radix-ui/react-dialog";
import { useRouter } from "next/navigation";
import { Maximize2, X } from "lucide-react";
import { useRouteDialog } from "@/components/ui/route-dialog";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";

/** A soft navigation keeps the current document live under the native-style
 * panel. Opening the URL directly remains a normal, full workspace page. */
export function WorkspaceOverlay({ kind, title, children }: {
  kind: "inbox" | "trash";
  title: string;
  children: ReactNode;
}) {
  const [wide, setWide] = useState(false);
  const [left, setLeft] = useState(12);
  const close = useRef<HTMLButtonElement>(null);
  const router = useRouter();
  const dialog = useRouteDialog(() => router.back());
  useLayoutEffect(() => {
    const sidebar = document.querySelector<HTMLElement>('[data-testid="workspace-sidebar"]');
    if (!sidebar) return;
    const measure = () => {
      const right = sidebar.getBoundingClientRect().right;
      setLeft(Math.max(12, Math.min(right + 6, window.innerWidth - 430)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(sidebar);
    window.addEventListener("resize", measure);
    return () => {
      window.removeEventListener("resize", measure);
      observer.disconnect();
    };
  }, []);
  return (
    <Dialog open={dialog.open} onOpenChange={dialog.onOpenChange}>
      <DialogContent className="workspace-overlay" data-panel={kind} data-wide={wide || undefined}
        overlayClassName="workspace-backdrop"
        style={{ insetInlineStart: wide ? "max(16px, calc((100vw - 830px) / 2))" : left }}
        onCloseAutoFocus={dialog.onCloseAutoFocus}
        aria-describedby={undefined}
        onOpenAutoFocus={event => {
          event.preventDefault();
          close.current?.focus({ preventScroll: true });
        }}>
        <Title className="sr-only">{title}</Title>
        <div className="workspace-overlay-bar">
          <button type="button" aria-pressed={wide} title={wide ? "Restore size" : "Expand"}
            aria-label={wide ? "Restore size" : "Expand"} className="shell-icon focus-ring"
            onClick={() => setWide(value => !value)}>
            <Maximize2 />
          </button>
          <DialogClose ref={close} className="shell-icon focus-ring" aria-label="Close"><X /></DialogClose>
        </div>
        <div className="workspace-overlay-scroll scrollbar-thin">{children}</div>
      </DialogContent>
    </Dialog>
  );
}
